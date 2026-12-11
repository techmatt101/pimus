import type {StreamDeck} from '@elgato-stream-deck/node'

import {changedRegion, cropRegion} from './frame.mjs'
import {type Framed, FrameSchedule} from './frames.mjs'
import {type StreamDeckLayout, type StreamDeckPage, tileAt,} from './grid.mjs'
import {PanelBrightness} from './panel-brightness.mjs'
import {STRIP_HEIGHT, STRIP_WIDTH} from './screens/screen.mjs'
import {Surface} from './surface.mjs'
import {KEY_SIZE, roundCorners, type Tile, type TileHost,} from './tile.mjs'
import {logger as componentLogger, type Logger} from '../log.mjs'
import type {ControlModel} from '../state.mjs'

const FORMAT = {format: 'rgba'} as const

const KEYS = [0, 1, 2, 3, 4, 5, 6, 7] as const
const STRIP = 'strip'
type Face = number | typeof STRIP

const REPAINT_THROTTLE_MILLISECONDS = 50
const TALLY_MILLISECONDS = 10_000

// The deck can drop what it is sent in the seconds after it opens (seen at boot,
// as the USB ports are powered), and only changed regions follow, so a face that
// holds still, like the clock panel, would stay missing until it next changed.
const SETTLE_REPAINT_MILLISECONDS = 5_000

export interface DeckRendererOptions {
    layout: StreamDeckLayout
    model: ControlModel
    initialPage?: string
    onPageChange?: (name: string) => void
    dimPercent?: number
    dimFadeMilliseconds?: number
    wakeFadeMilliseconds?: number
    logger?: Pick<Logger, 'debug' | 'error'>
}

export class DeckRenderer {
    readonly layout: StreamDeckLayout
    readonly #model: ControlModel
    readonly #brightness: PanelBrightness
    readonly #logger: Pick<Logger, 'debug' | 'error'>
    readonly #onPageChange?: (name: string) => void
    #deck: StreamDeck | null = null
    #asleep = false
    #repaintThrottled = false
    #repaintQueued = false
    readonly #dirtyKeys = new Set<number>()
    #stripDirty = false
    #allDirty = false
    #drainQueued = false
    #pump: Promise<void> | null = null
    readonly #frames = new FrameSchedule<Face>((faces) => this.#expire(faces))
    #tally = {since: 0, painted: 0, written: 0, slowestWrite: 0}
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
        initialPage,
        onPageChange,
        dimPercent,
        dimFadeMilliseconds,
        wakeFadeMilliseconds,
        logger = componentLogger('deck'),
    }: DeckRendererOptions) {
        this.layout = layout
        this.#model = model
        this.#pageIndex = Math.max(0, layout.pages.findIndex((page) => page.name === initialPage))
        this.#onPageChange = onPageChange
        this.#brightness = new PanelBrightness({state: model.state, dimPercent, dimFadeMilliseconds, wakeFadeMilliseconds, logger})
        this.#logger = logger
        this.#asleep = model.state.panel === 'off'
        this.#model.subscribe(() => {
            this.#brightness.follow(model.state)
            const wasAsleep = this.#asleep
            void this.#applyAwake()
            if (!this.#asleep && this.#asleep === wasAsleep) void this.#brightness.write()
            if (model.state.panel === 'dim' && !this.#currentPage()?.retainOnStandby) this.#openHome()
            this.schedule()
        })
    }

    async setDeck(deck: StreamDeck): Promise<void> {
        this.#deck = deck
        this.#brightness.attach(deck)
        this.#forgetFrames()
        this.#asleep = this.#model.state.panel === 'off'
        if (!this.#asleep) this.#mountVisible()
        await this.render()
        await this.#brightness.write()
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
        this.#brightness.attach(null)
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
        this.#brightness.attach(null)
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
            await this.#brightness.write()
            if (!this.#asleep) return
            this.#unmountVisible()
            if (!this.#currentPage()?.retainOnStandby) this.#pageIndex = 0
        } else {
            this.#mountVisible()
            await this.render()
            await this.#brightness.write()
        }
    }

    #mountVisible(): void {
        this.#mountPage()
        this.layout.strip.mount({invalidate: () => this.#invalidateStrip()})
    }

    #unmountVisible(): void {
        this.#unmountPage()
        this.layout.strip.unmount()
        this.#frames.clear()
    }

    #animating(): boolean {
        return this.#model.state.panel === 'lit'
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
        this.#onPageChange?.(name)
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
        this.layout.strip.showPage(this.#pageIndex === 0 ? null : controls, page.stage)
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
        this.#frames.forget(KEYS)
    }

    #invalidateKey(index: number): void {
        this.#dirtyKeys.add(index)
        this.#drainSoon()
    }

    #invalidateStrip(): void {
        this.#stripDirty = true
        this.#drainSoon()
    }

    // Deferred, so a face is never painted from inside the change that invalidated
    // it, and the model's own repaint behind that change lands in the same pass.
    #drainSoon(): void {
        if (this.#drainQueued) return
        this.#drainQueued = true
        setImmediate(() => {
            this.#drainQueued = false
            void this.#drain()
        })
    }

    #expire(faces: Face[]): void {
        for (const face of faces) {
            if (face === STRIP) this.#stripDirty = true
            else this.#dirtyKeys.add(face)
        }
        void this.#drain()
    }

    #planFrame(face: Face, drawn: Framed | undefined): void {
        this.#frames.plan(face, {
            animation: this.#animating() ? drawn?.animationMilliseconds?.() : undefined,
            tick: drawn?.tickMilliseconds?.(),
        })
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

    // One pass paints everything dirty when it began against one instant, so
    // faces that move together stay in step and the strip cannot starve the keys.
    async #step(): Promise<void> {
        const at = this.#now()
        const page = this.#pageIndex
        // The deck retains its last image, so a full pass paints blank slots too.
        const keys = this.#allDirty ? KEYS : [...this.#dirtyKeys]
        const strip = this.#allDirty || this.#stripDirty
        this.#allDirty = false
        this.#stripDirty = false
        this.#dirtyKeys.clear()
        if (strip) await this.#writeStrip(at)
        for (const index of keys) {
            if (this.#pageIndex !== page) break
            await this.#writeKey(index, at)
        }
        this.#reportTally(at)
    }

    async #writeKey(index: number, at: number): Promise<void> {
        const deck = this.#deck
        if (!deck || this.#asleep) return
        const page = this.#currentPage()
        const tile = page ? tileAt(page.grid, index) : undefined
        const frame = this.#paintTile(tile, this.#keyDelta(index, at))
        this.#planFrame(index, tile)
        if (this.#lastKeyFrame.get(index)?.equals(frame)) return
        try {
            await this.#timed(deck.fillKeyBuffer(index, frame, FORMAT))
            this.#lastKeyFrame.set(index, frame)
        } catch (error) {
            this.#lastKeyFrame.delete(index)
            this.#logger.error('render failed', error)
        }
    }

    async #writeStrip(at: number): Promise<void> {
        const deck = this.#deck
        if (!deck || this.#asleep) return
        const frame = this.#paintStrip(this.#stripDelta(at))
        this.#planFrame(STRIP, this.layout.strip)
        const previous = this.#lastStripFrame
        if (previous?.equals(frame)) return
        const region = previous ? changedRegion(previous, frame, STRIP_WIDTH, STRIP_HEIGHT) : null
        try {
            if (region) {
                await this.#timed(deck.fillLcdRegion(0, region.x, region.y, cropRegion(frame, STRIP_WIDTH, region), {
                    ...FORMAT,
                    width: region.width,
                    height: region.height,
                }))
            } else {
                await this.#timed(deck.fillLcd(0, frame, FORMAT))
            }
            this.#lastStripFrame = frame
        } catch (error) {
            this.#lastStripFrame = null
            this.#logger.error('render failed', error)
        }
    }

    async #timed(write: Promise<void>): Promise<void> {
        const began = this.#now()
        await write
        this.#tally.written += 1
        this.#tally.slowestWrite = Math.max(this.#tally.slowestWrite, this.#now() - began)
    }

    #reportTally(at: number): void {
        const {since, painted, written, slowestWrite} = this.#tally
        if (since === 0) this.#tally.since = at
        if (since === 0 || at - since < TALLY_MILLISECONDS) return
        const seconds = ((at - since) / 1000).toFixed(1)
        this.#logger.debug(`${this.#model.state.panel}: ${painted} faces painted and ${written} written in ${seconds}s, slowest write ${slowestWrite}ms`)
        this.#tally = {since: at, painted: 0, written: 0, slowestWrite: 0}
    }

    #paintTile(tile: Tile | undefined, deltaTime: number): Buffer {
        this.#keySurface.reset()
        tile?.draw(this.#keySurface, deltaTime)
        roundCorners(this.#keySurface)
        this.#tally.painted += 1
        return this.#keySurface.snapshot()
    }

    #paintStrip(deltaTime: number): Buffer {
        this.#stripSurface.reset()
        this.layout.strip.draw(this.#stripSurface, deltaTime)
        this.#tally.painted += 1
        return this.#stripSurface.snapshot()
    }
}
