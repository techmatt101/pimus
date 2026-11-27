import type {LedAnimation, SignalDemand} from './animation.mjs'
import {TAU} from './animation.mjs'
import type {ColorInput} from './color.mjs'
import {mixColor, rgb} from './color.mjs'
import type {LedSignals} from '../../types.mjs'
import {LED_COUNT} from '../../types.mjs'

const FRAME_MILLISECONDS = 40

const FLOOR = 0.06
const WAVE_LENGTH_RADIANS = 2.2
const WAVE_PERIOD_MILLISECONDS = 900
const TRAVEL_FADE = 0.5
const CREST_SHARPNESS = 1.5
const FOCUS = 1.8
const FOCUS_WEIGHT = 0.25

const MARKER_FLOOR = 0.3

const UNPLACED_SWELL = 0.35

const ledAngle = (index: number) => (index / LED_COUNT) * TAU

function angleBetween(from: number, to: number): number {
    const difference = Math.abs((from - to) % TAU)
    return Math.min(difference, TAU - difference)
}

function nearestLed(direction: number): number {
    let nearest = 0
    for (let index = 1; index < LED_COUNT; index++) {
        if (angleBetween(ledAngle(index), direction) < angleBetween(ledAngle(nearest), direction)) {
            nearest = index
        }
    }
    return nearest
}

export class ListenWave implements LedAnimation {
    readonly base: number
    readonly ripple: number
    readonly marker: number
    readonly framePeriodMs = FRAME_MILLISECONDS
    readonly demand: SignalDemand = {mic: true, speech: false}

    constructor(base: ColorInput, ripple: ColorInput, marker: ColorInput) {
        this.base = rgb(base)
        this.ripple = rgb(ripple)
        this.marker = rgb(marker)
    }

    ring(nowMs: number, signals: LedSignals): readonly number[] {
        const level = Math.max(0, Math.min(1, signals.micLevel()))
        const direction = signals.micDirection()
        if (direction === null) {
            const swell = mixColor(this.base, this.ripple, FLOOR + level * UNPLACED_SWELL)
            return Array<number>(LED_COUNT).fill(swell)
        }
        const facing = nearestLed(direction)
        return Array.from({length: LED_COUNT}, (_, index) => index === facing
            ? mixColor(this.base, this.marker, MARKER_FLOOR + (1 - MARKER_FLOOR) * level)
            : mixColor(this.base, this.ripple, this.#ripple(index, direction, nowMs, level)))
    }

    #ripple(index: number, direction: number, nowMs: number, level: number): number {
        const distance = angleBetween(ledAngle(index), direction)
        const phase = distance / WAVE_LENGTH_RADIANS - nowMs / WAVE_PERIOD_MILLISECONDS
        const crest = Math.max(0, Math.cos(phase * TAU)) ** CREST_SHARPNESS
        const travelled = (1 - distance / Math.PI) ** TRAVEL_FADE
        const focus = (1 - distance / Math.PI) ** FOCUS
        return FLOOR + level * Math.max(crest * travelled, focus * FOCUS_WEIGHT)
    }
}
