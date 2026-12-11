import {numericState} from '../home-assistant/entity.mjs'
import type {ControlModel, Unsubscribe} from '../state.mjs'
import type {BrightnessControls, HomeAssistantService, PanelState} from '../types.mjs'
import {BRIGHTNESS} from './panel-policy.mjs'

// The panel's own levels are coarse.
const LEVEL_STEP = 5

const MIN_MANUAL_PERCENT = 5

export interface AutoBrightnessOptions {
    model: ControlModel
    ha: HomeAssistantService
    /** Empty leaves the panel on the brightness it starts with. */
    illuminanceEntity: string
    minPercent?: number
    maxPercent?: number
    brightLux?: number
    jumpPercent?: number
    settleMilliseconds?: number
    fadeMilliseconds?: number
    clock?: () => number
}

export class AutoBrightness implements BrightnessControls {
    readonly #model: ControlModel
    readonly #ha: HomeAssistantService
    readonly #entity: string
    readonly #minPercent: number
    readonly #maxPercent: number
    readonly #jumpPercent: number
    readonly #settleMilliseconds: number
    readonly #fadeMilliseconds: number
    readonly #now: () => number
    readonly #subscriptions: Unsubscribe[] = []
    #brightLux: number
    #auto: boolean
    #target: number | null = null
    #appliedAt = 0
    #panel: PanelState = 'lit'
    #timer: NodeJS.Timeout | null = null

    constructor({
        model,
        ha,
        illuminanceEntity,
        minPercent = BRIGHTNESS.minPercent,
        maxPercent = BRIGHTNESS.maxPercent,
        brightLux = BRIGHTNESS.brightLux,
        jumpPercent = BRIGHTNESS.jumpPercent,
        settleMilliseconds = BRIGHTNESS.settleMilliseconds,
        fadeMilliseconds = BRIGHTNESS.fadeMilliseconds,
        clock = Date.now,
    }: AutoBrightnessOptions) {
        this.#model = model
        this.#ha = ha
        this.#entity = illuminanceEntity
        this.#minPercent = minPercent
        this.#maxPercent = maxPercent
        this.#brightLux = brightLux
        this.#jumpPercent = jumpPercent
        this.#settleMilliseconds = settleMilliseconds
        this.#fadeMilliseconds = fadeMilliseconds
        this.#now = clock
        this.#auto = Boolean(illuminanceEntity)
    }

    get autoAvailable(): boolean {
        return this.#entity !== ''
    }

    get auto(): boolean {
        return this.#auto
    }

    get brightLux(): number {
        return this.#brightLux
    }

    setAuto(auto: boolean): void {
        const next = auto && this.autoAvailable
        if (next === this.#auto) return
        this.#auto = next
        if (next) this.#read(true)
        else this.#clearTimer()
        this.#model.notify()
    }

    setBrightLux(lux: number): void {
        const next = Math.max(1, Math.round(lux))
        if (next === this.#brightLux) return
        this.#brightLux = next
        this.#read(true)
        this.#model.notify()
    }

    setBrightness(percent: number): void {
        if (!Number.isFinite(percent)) return
        const target = Math.max(MIN_MANUAL_PERCENT, Math.min(100, Math.round(percent)))
        const wasAuto = this.#auto
        this.#auto = false
        this.#clearTimer()
        if (target !== this.#model.state.brightness) this.#apply(target, 0)
        else if (wasAuto) this.#model.notify()
    }

    start(): void {
        if (!this.#entity) return
        this.#panel = this.#model.state.panel
        this.#subscriptions.push(this.#ha.watch([this.#entity], () => this.#read()))
        this.#subscriptions.push(this.#model.subscribe(() => this.#panelChanged()))
        this.#read(true)
    }

    stop(): void {
        for (const unsubscribe of this.#subscriptions.splice(0)) unsubscribe()
        this.#clearTimer()
    }

    #read(immediate = false): void {
        const lux = numericState(this.#ha.entity(this.#entity))
        if (lux === undefined) return
        this.#target = this.#levelFor(lux)
        this.#settle(immediate)
    }

    #panelChanged(): void {
        const panel = this.#model.state.panel
        if (panel === this.#panel) return
        const woke = this.#panel === 'off'
        this.#panel = panel
        if (woke) this.#read(true)
    }

    // The eye reads light logarithmically.
    #levelFor(lux: number): number {
        const scale = Math.log10(Math.max(0, lux) + 1) / Math.log10(this.#brightLux + 1)
        const percent = this.#minPercent
            + (this.#maxPercent - this.#minPercent) * Math.min(1, Math.max(0, scale))
        return Math.round(percent / LEVEL_STEP) * LEVEL_STEP
    }

    #settle(immediate: boolean): void {
        this.#clearTimer()
        const target = this.#target
        if (target === null || !this.#auto || this.#panel === 'off') return
        const delta = Math.abs(target - this.#model.state.brightness)
        if (delta === 0) return
        if (immediate) return this.#apply(target, 0)
        const wait = this.#settleMilliseconds - (this.#now() - this.#appliedAt)
        if (delta >= this.#jumpPercent || wait <= 0) return this.#apply(target, this.#fadeMilliseconds)
        // Re-settle rather than write this level later, so a burst of readings collapses into one write.
        this.#timer = setTimeout(() => {
            this.#timer = null
            this.#settle(false)
        }, wait)
        this.#timer.unref()
    }

    // The renderer does the fading, so the model, and everything that reports it, sees each change once.
    #apply(target: number, fadeMilliseconds: number): void {
        this.#appliedAt = this.#now()
        this.#model.state.brightness = target
        this.#model.state.brightnessFadeMilliseconds = fadeMilliseconds
        this.#model.notify()
    }

    #clearTimer(): void {
        if (!this.#timer) return
        clearTimeout(this.#timer)
        this.#timer = null
    }
}
