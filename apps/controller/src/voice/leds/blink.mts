import {type LedAnimation, uniformRing} from './animation.mjs'
import type {ColorInput} from './color.mjs'
import {rgb} from './color.mjs'

const PERIOD_MILLISECONDS = 800

export class Blink implements LedAnimation {
    readonly color: number
    readonly periodMs: number

    constructor(color: ColorInput, periodMs = PERIOD_MILLISECONDS) {
        this.color = rgb(color)
        this.periodMs = periodMs
    }

    get framePeriodMs(): number {
        return this.periodMs / 2
    }

    ring(nowMs: number): readonly number[] {
        const lit = Math.floor(nowMs / (this.periodMs / 2)) % 2 === 0
        return uniformRing(lit ? this.color : 0)
    }
}
