import type {StreamDeck} from '@elgato-stream-deck/node'

import {changedRegion, cropRegion} from './frame.mjs'
import {type StreamDeckLayout, type StreamDeckPage, tileAt,} from './grid.mjs'
import {SLEEP} from './panel-policy.mjs'
import {STRIP_HEIGHT, STRIP_WIDTH} from './screens/screen.mjs'
import {Surface} from './surface.mjs'
import {KEY_SIZE, type Tile, type TileHost,} from './tile.mjs'
import type {ControlModel} from '../state.mjs'
import type {PanelState} from '../types.mjs'

const FORMAT = {format: 'rgba'} as const

const REPAINT_THROTTLE_MILLISECONDS = 50
const DIM_FRAME_MILLISECONDS = 100
const WAKE_FRAME_MILLISECONDS = 30

// The deck can drop what it is sent in the seconds after it opens (seen at boot,
// as the USB ports are powered), and only changed regions follow, so a face that
// holds still, like the clock panel, would stay missing until it next changed.
const SETTLE_REPAINT_MILLISECONDS = 5_000

export interface DeckRendererOptions {
    layout: StreamDeckLayout
    model: ControlModel
    dimPercent?: number
    dimFadeMilliseconds?: number
    wakeFadeMilliseconds?: number
    logger?: Pick<Console, 'error'>
}

export class DeckRenderer {
    readonly layout: StreamDeckLayout
    readonly #model: ControlModel
    readonly #dimFraction: number
    readonly #dimFadeMilliseconds: number
    readonly #wakeFadeMilliseconds: number
    readonly #logger: Pick<Console, 'error'>
    #deck: StreamDeck | null = null
    #asleep = false
    #repaintThrottled = false
    #repaintQueued = false
    readonly #dirtyKeys = new Set<number>()
    #stripDirty = false
    #allDirty = false
    #pump: Promise<void> | null = null
    #lastBrightness: number | null = null
    #panel: PanelState
    #fade: { from: number; startedAt: number; milliseconds: number; timer: NodeJS.Timeout } | null = null
    #pageIndex = 0
    readonly #mounted = new Map<number, Tile>()
    #detachControls: Array<() => void> = []
    readonly #keySurface = new Surface(KEY_SIZE, KEY_SIZE)
    readonly #stripSurface = new Surface(STRIP_WIDTH, STRIP_HEIGHT)
    readonly #now: () => number = Date.now
    readonly #lastKeyDrawAt = new Map<number, number>()
    #lastStripDrawAt = 0
    readonly #lastKeyFrame = new Map<number, Buffer>()
    #lastStripFrame: Buffer | null = null
    #settleRepaint: NodeJS.Timeout | null = null

    constructor({
        layout,
        model,
        dimPercent = SLEEP.dimPercent,
        dimFadeMilliseconds = SLEEP.dimFadeMilliseconds,
        wakeFadeMilliseconds = SLEEP.wakeFadeMilliseconds,
        logger = console,
    }: DeckRendererOptions) {
        this.layout = layout
        this.#model = model
        this.#dimFraction = Math.min(100, Math.max(0, dimPercent)) / 100
        this.#dimFadeMilliseconds = dimFadeMilliseconds
        this.#wakeFadeMilliseconds = wakeFadeMilliseconds
        this.#logger = logger
        this.#asleep = model.state.panel === 'off'
        this.#panel = model.state.panel
        this.#model.subscribe(() => {
            this.#followPanel()
            const wasAsleep = this.#asleep
            void this.#applyAwake()
            if (!this.#asleep && this.#asleep === wasAsleep) void this.#applyBrightness()
            if (model.state.panel === 'dim') this.#openHome()
            this.schedule()
        })
    }

    async setDeck(deck: StreamDeck): Promise<void> {
        this.#deck = deck
        this.#forgetFrames()
        this.#asleep = this.#model.state.panel === 'off'
        if (!this.#asleep) this.#mountVisible()
        await this.render()
        await this.#applyBrightness()
        this.#repaintOnceSettled(deck)
    }

    #repaintOnceSettled(deck: StreamDeck): void {
        if (this.#settleRepaint) clearTimeout(this.#settleRepaint)
        this.#settleRepaint = setTimeout(() => {
            this.#settleRepaint = null
            if (this.#deck !== deck) return
            this.#forgetFrames()
            void this.render()
        }, SETTLE_REPAINT_MILLISECONDS)
        this.#settleRepaint.unref()
    }

    clearDeck(deck: StreamDeck | null): void {
        if (this.#deck !== deck) return
        this.#deck = null
        // A write abandoned by an unplug may never settle; awaiting it would stall the next connection.
        this.#pump = null
        this.#forgetFrames()
        this.#unmountVisible()
    }

    // Drop the deck first, or a queued repaint can race the reset and re-light the panel.
    async releasePanel(): Promise<void> {
        const deck = this.#deck
        if (!deck) return
        this.#deck = null
        this.#forgetFrames()
        try {
            await deck.resetToLogo()
        } catch (error) {
            this.#logger.error('panel release failed', error)
        }
    }

    #forgetFrames(): void {
        this.#lastKeyFrame.clear()
        this.#lastStripFrame = null
    }

    // The deck retains its last image, so waking must paint before raising the
    // brightness, and going dark must cut the brightness before dropping tiles.
    async #applyAwake(): Promise<void> {
        const asleep = this.#model.state.panel === 'off'
        if (asleep === this.#asleep) return
        this.#asleep = asleep
        if (!this.#deck) return
        if (asleep) {
            await this.#applyBrightness()
            this.#unmountVisible()
            this.#pageIndex = 0
        } else {
            this.#mountVisible()
            await this.render()
            await this.#applyBrightness()
        }
    }

    #mountVisible(): void {
        this.#mountPage()
        this.layout.strip.mount({
            invalidate: () => this.#invalidateStrip(),
            animating: () => this.#animating(),
        })
    }

    #unmountVisible(): void {
        this.#unmountPage()
        this.layout.strip.unmount()
    }

    #animating(): boolean {
        return this.#model.state.panel === 'lit'
    }

    async #applyBrightness(): Promise<void> {
        const deck = this.#deck
        if (!deck) return
        const target = this.#brightnessTarget()
        if (target === this.#lastBrightness) return
        this.#lastBrightness = target
        try {
            await deck.setBrightness(target)
        } catch (error) {
            this.#lastBrightness = null
            this.#logger.error('brightness failed', error)
        }
    }

    #brightnessTarget(): number {
        const {panel, brightness} = this.#model.state
        if (panel === 'off') return 0
        const settled = panel === 'dim' ? Math.max(1, Math.round(brightness * this.#dimFraction)) : brightness
        const fade = this.#fade
        if (!fade) return settled
        return Math.round(fade.from + (settled - fade.from) * this.#fadeProgress(fade))
    }

    // Dimming fades slowly and waking from dim quickly; sleep and waking from it land at once.
    #followPanel(): void {
        const panel = this.#model.state.panel
        if (panel === this.#panel) return
        const was = this.#panel
        this.#panel = panel
        this.#stopFade()
        if (was === 'lit' && panel === 'dim') this.#startFade(this.#dimFadeMilliseconds, DIM_FRAME_MILLISECONDS)
        if (was === 'dim' && panel === 'lit') this.#startFade(this.#wakeFadeMilliseconds, WAKE_FRAME_MILLISECONDS)
    }

    #startFade(milliseconds: number, frameMilliseconds: number): void {
        if (milliseconds <= 0) return
        const timer = setInterval(() => this.#fadeFrame(), frameMilliseconds)
        timer.unref()
        this.#fade = {from: this.#lastBrightness ?? this.#model.state.brightness, startedAt: this.#now(), milliseconds, timer}
    }

    #fadeFrame(): void {
        const fade = this.#fade
        if (fade && this.#fadeProgress(fade) >= 1) this.#stopFade()
        void this.#applyBrightness()
    }

    #fadeProgress({startedAt, milliseconds}: { startedAt: number; milliseconds: number }): number {
        return Math.min(1, (this.#now() - startedAt) / milliseconds)
    }

    #stopFade(): void {
        if (!this.#fade) return
        clearInterval(this.#fade.timer)
        this.#fade = null
    }

    #currentPage(): StreamDeckPage | undefined {
        return this.layout.pages[this.#pageIndex]
    }

    currentName(): string {
        return this.#currentPage()?.name ?? ''
    }

    // Recorded even while paused, so waking resumes an animation instead of jumping it forward.
    #keyDelta(index: number, at: number): number {
        const last = this.#lastKeyDrawAt.get(index)
        this.#lastKeyDrawAt.set(index, at)
        if (!this.#animating()) return 0
        return last === undefined ? 0 : at - last
    }

    #stripDelta(at: number): number {
        const last = this.#lastStripDrawAt
        this.#lastStripDrawAt = at
        if (!this.#animating()) return 0
        return last === 0 ? 0 : at - last
    }

    // A thunk, so the deck's dispatch queue keeps presses in physical order.
    pressAt(index: number): (() => unknown) | undefined {
        const page = this.#currentPage()
        const tile = page ? tileAt(page.grid, index) : undefined
        return tile ? () => tile.press() : undefined
    }

    openPage(name: string): void {
        const index = this.layout.pages.findIndex((page) => page.name === name)
        if (index < 0) {
            this.#logger.error(`no page named ${name}`)
            return
        }
        if (index === this.#pageIndex) return
        this.#pageIndex = index
        this.#mountPage()
        void this.render()
    }

    #openHome(): void {
        const home = this.layout.pages[0]
        if (home) this.openPage(home.name)
    }

    #mountPage(): void {
        this.#unmountPage()
        if (!this.#deck) return
        const page = this.#currentPage()
        if (!page) return
        const controls = page.controls ?? []
        this.#detachControls = controls.flatMap((control) => control?.attach?.(() => this.#invalidateStrip()) ?? [])
        this.layout.strip.showPage(this.#pageIndex === 0 ? null : controls)
        for (let index = 0; index < 8; index += 1) {
            const tile = tileAt(page.grid, index)
            if (!tile) continue
            this.#mounted.set(index, tile)
            tile.mount?.(this.#hostFor(index))
        }
    }

    #hostFor(index: number): TileHost {
        return {invalidate: () => this.#invalidateKey(index), openPage: (name) => this.openPage(name)}
    }

    #unmountPage(): void {
        for (const detach of this.#detachControls) detach()
        this.#detachControls = []
        for (const tile of this.#mounted.values()) tile.unmount?.()
        this.#mounted.clear()
        this.#lastKeyDrawAt.clear()
    }

    #invalidateKey(index: number): void {
        this.#dirtyKeys.add(index)
        void this.#drain()
    }

    #invalidateStrip(): void {
        this.#stripDirty = true
        void this.#drain()
    }

    // setImmediate, not a direct call, so every detent of one encoder report lands before the pass reads state.
    schedule(): void {
        if (this.#asleep) return
        if (this.#repaintThrottled) {
            this.#repaintQueued = true
            return
        }
        this.#repaintThrottled = true
        setImmediate(() => void this.render())
        setTimeout(() => {
            this.#repaintThrottled = false
            if (!this.#repaintQueued) return
            this.#repaintQueued = false
            this.schedule()
        }, REPAINT_THROTTLE_MILLISECONDS)
    }

    async render(): Promise<void> {
        this.#allDirty = true
        await this.#drain()
    }

    // The idle check must precede creating the pump: a loop that never awaits
    // runs its cleanup before the assignment, and the field would then hold a
    // settled promise forever, so nothing would paint again. Cleanup must still
    // not clobber a successor pump.
    #drain(): Promise<void> {
        if (!this.#deck || this.#asleep || !this.#hasWork()) return this.#pump ?? Promise.resolve()
        if (this.#pump) return this.#pump
        const pump: Promise<void> = (async () => {
            while (this.#deck && !this.#asleep && this.#hasWork()) await this.#step()
        })().finally(() => {
            if (this.#pump === pump) this.#pump = null
        })
        this.#pump = pump
        return pump
    }

    #hasWork(): boolean {
        return this.#allDirty || this.#dirtyKeys.size > 0 || this.#stripDirty
    }

    async #step(): Promise<void> {
        if (this.#allDirty) {
            this.#allDirty = false
            this.#dirtyKeys.clear()
            this.#stripDirty = false
            await this.#writeAll()
            return
        }
        if (this.#stripDirty) {
            this.#stripDirty = false
            await this.#writeStrip()
            return
        }
        const next = this.#dirtyKeys.values().next()
        if (!next.done) {
            this.#dirtyKeys.delete(next.value)
            await this.#writeKey(next.value)
        }
    }

    async #writeAll(): Promise<void> {
        const at = this.#now()
        const page = this.#pageIndex
        await this.#writeStrip(at)
        // The deck retains its last image, so blank slots must be painted too.
        for (let index = 0; index < 8; index += 1) {
            if (this.#pageIndex !== page) return
            await this.#writeKey(index, at)
        }
    }

    async #writeKey(index: number, at = this.#now()): Promise<void> {
        const deck = this.#deck
        if (!deck || this.#asleep) return
        const page = this.#currentPage()
        const tile = page ? tileAt(page.grid, index) : undefined
        const frame = this.#paintTile(tile, this.#keyDelta(index, at))
        if (this.#lastKeyFrame.get(index)?.equals(frame)) return
        try {
            await deck.fillKeyBuffer(index, frame, FORMAT)
            this.#lastKeyFrame.set(index, frame)
        } catch (error) {
            this.#lastKeyFrame.delete(index)
            this.#logger.error('render failed', error)
        }
    }

    async #writeStrip(at = this.#now()): Promise<void> {
        const deck = this.#deck
        if (!deck || this.#asleep) return
        const frame = this.#paintStrip(this.#stripDelta(at))
        const previous = this.#lastStripFrame
        if (previous?.equals(frame)) return
        const region = previous ? changedRegion(previous, frame, STRIP_WIDTH, STRIP_HEIGHT) : null
        try {
            if (region) {
                await deck.fillLcdRegion(0, region.x, region.y, cropRegion(frame, STRIP_WIDTH, region), {
                    ...FORMAT,
                    width: region.width,
                    height: region.height,
                })
            } else {
                await deck.fillLcd(0, frame, FORMAT)
            }
            this.#lastStripFrame = frame
        } catch (error) {
            this.#lastStripFrame = null
            this.#logger.error('render failed', error)
        }
    }

    #paintTile(tile: Tile | undefined, deltaTime: number): Buffer {
        this.#keySurface.reset()
        tile?.draw(this.#keySurface, deltaTime)
        return this.#keySurface.snapshot()
    }

    #paintStrip(deltaTime: number): Buffer {
        this.#stripSurface.reset()
        this.layout.strip.draw(this.#stripSurface, deltaTime)
        return this.#stripSurface.snapshot()
    }
}
