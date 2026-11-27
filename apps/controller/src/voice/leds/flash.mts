import {type LedAnimation, uniformRing} from './animation.mjs'
import type {ColorInput} from './color.mjs'
import {rgb, scaleColor} from './color.mjs'

const DURATION_MILLISECONDS = 500
const FRAME_MILLISECONDS = 40
const PEAK = 0.2

export class Flash implements LedAnimation {
    readonly color: number
    readonly startedAt: number
    readonly durationMs = DURATION_MILLISECONDS
    readonly framePeriodMs = FRAME_MILLISECONDS

    constructor(color: ColorInput, startedAt: number) {
        this.color = rgb(color)
        this.startedAt = startedAt
    }

    ring(nowMs: number): readonly number[] {
        const progress = (nowMs - this.startedAt) / this.durationMs
        if (progress < 0 || progress >= 1) return uniformRing(0)
        const level = progress < PEAK
            ? progress / PEAK
            : (1 - (progress - PEAK) / (1 - PEAK)) ** 2
        return uniformRing(scaleColor(this.color, level))
    }
}
