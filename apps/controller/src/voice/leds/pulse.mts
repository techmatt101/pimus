import {type LedAnimation, TAU, uniformRing} from './animation.mjs'
import type {ColorInput} from './color.mjs'
import {rgb, scaleColor} from './color.mjs'

const PERIOD_MILLISECONDS = 2600
const FRAME_MILLISECONDS = 50
const FLOOR = 0.08
const EASE = 2

export class Pulse implements LedAnimation {
    readonly color: number
    readonly framePeriodMs = FRAME_MILLISECONDS

    constructor(color: ColorInput) {
        this.color = rgb(color)
    }

    ring(nowMs: number): readonly number[] {
        const swell = ((1 - Math.cos((nowMs / PERIOD_MILLISECONDS) * TAU)) / 2) ** EASE
        return uniformRing(scaleColor(this.color, FLOOR + (1 - FLOOR) * swell))
    }
}
