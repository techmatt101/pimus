import type {StreamDeck} from '@elgato-stream-deck/node'

import {SLEEP} from './panel-policy.mjs'
import {logger as componentLogger, type Logger} from '../log.mjs'
import type {ControlState, PanelState} from '../types.mjs'

const MIN_FRAME_MILLISECONDS = 20
const MAX_FRAME_MILLISECONDS = 200

interface Fade {
    from: number
    to: number
    startedAt: number
    milliseconds: number
}

export interface PanelBrightnessOptions {
    state: ControlState
    dimPercent?: number
    dimFadeMilliseconds?: number
    wakeFadeMilliseconds?: number
    clock?: () => number
    logger?: Pick<Logger, 'error'>
}

export class PanelBrightness {
    readonly #dimFraction: number
    readonly #dimFadeMilliseconds: number
    readonly #wakeFadeMilliseconds: number
    readonly #now: () => number
    readonly #logger: Pick<Logger, 'error'>
    #deck: StreamDeck | null = null
    #panel: PanelState
    #fade: Fade
    #frame: NodeJS.Timeout | null = null
    #written: number | null = null
    #writing: Promise<void> | null = null

    constructor({
        state,
        dimPercent = SLEEP.dimPercent,
        dimFadeMilliseconds = SLEEP.dimFadeMilliseconds,
        wakeFadeMilliseconds = SLEEP.wakeFadeMilliseconds,
        clock = Date.now,
        logger = componentLogger('deck'),
    }: PanelBrightnessOptions) {
        this.#dimFraction = Math.min(100, Math.max(0, dimPercent)) / 100
        this.#dimFadeMilliseconds = dimFadeMilliseconds
        this.#wakeFadeMilliseconds = wakeFadeMilliseconds
        this.#now = clock
        this.#logger = logger
        this.#panel = state.panel
        const level = this.#settled(state)
        this.#fade = {from: level, to: level, startedAt: 0, milliseconds: 0}
    }

    attach(deck: StreamDeck | null): void {
        this.#deck = deck
        this.#written = null
    }

    follow(state: ControlState): void {
        const was = this.#panel
        this.#panel = state.panel
        const to = this.#settled(state)
        if (to === this.#fade.to) return
        const milliseconds = was === state.panel ? state.brightnessFadeMilliseconds : this.#panelFade(was, state.panel)
        this.#fade = {from: this.#level(), to, startedAt: this.#now(), milliseconds}
        this.#scheduleFrame()
    }

    #level(): number {
        const {from, to} = this.#fade
        const progress = this.#progress()
        if (progress >= 1) return to
        const eased = progress * progress * (3 - 2 * progress)
        // Perceived brightness follows roughly the cube root of light output, so an even fade moves in that space.
        const [low, high] = [Math.cbrt(from), Math.cbrt(to)]
        return Math.round((low + (high - low) * eased) ** 3)
    }

    write(): Promise<void> {
        this.#writing ??= this.#flush().finally(() => {
            this.#writing = null
        })
        return this.#writing
    }

    // One write at a time, always of the newest level, so a slow USB link drops steps rather than queueing them.
    async #flush(): Promise<void> {
        for (;;) {
            const deck = this.#deck
            const level = this.#level()
            if (!deck || level === this.#written) return
            try {
                await deck.setBrightness(level)
                if (this.#deck === deck) this.#written = level
            } catch (error) {
                this.#written = null
                this.#logger.error('brightness failed', error)
                return
            }
        }
    }

    #settled({panel, brightness}: ControlState): number {
        if (panel === 'off') return 0
        return panel === 'dim' ? Math.max(1, Math.round(brightness * this.#dimFraction)) : brightness
    }

    // Dimming fades slowly and waking from dim quickly; sleep and waking from it land at once.
    #panelFade(was: PanelState, panel: PanelState): number {
        if (was === 'lit' && panel === 'dim') return this.#dimFadeMilliseconds
        if (was === 'dim' && panel === 'lit') return this.#wakeFadeMilliseconds
        return 0
    }

    #progress(): number {
        const {startedAt, milliseconds} = this.#fade
        return milliseconds <= 0 ? 1 : Math.min(1, (this.#now() - startedAt) / milliseconds)
    }

    #scheduleFrame(): void {
        if (this.#frame) clearTimeout(this.#frame)
        this.#frame = null
        if (this.#progress() >= 1) return
        const {from, to, milliseconds} = this.#fade
        const steps = Math.max(1, Math.abs(to - from))
        const wait = Math.min(MAX_FRAME_MILLISECONDS, Math.max(MIN_FRAME_MILLISECONDS, milliseconds / (2 * steps)))
        this.#frame = setTimeout(() => {
            this.#frame = null
            void this.write()
            this.#scheduleFrame()
        }, wait)
        this.#frame.unref()
    }
}
