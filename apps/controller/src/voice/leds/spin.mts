import type {LedAnimation} from './animation.mjs'
import type {ColorInput} from './color.mjs'
import {rgb, scaleColor} from './color.mjs'
import {LED_COUNT} from '../../types.mjs'

const PERIOD_MILLISECONDS = 1400

const OPPOSITE = LED_COUNT / 2

const TAIL = 4

const ghost = (behind: number) => behind < TAIL ? (1 - behind / TAIL) ** 2 : 0

export type SpinDirection = 'clockwise' | 'counter-clockwise'

export interface SpinOptions {
    direction?: SpinDirection
    periodMs?: number
}

export type SpinColors = ColorInput | readonly [ColorInput, ColorInput]

export class Spin implements LedAnimation {
    readonly colors: readonly [number, number]
    readonly direction: SpinDirection
    readonly periodMs: number

    constructor(colors: SpinColors, options: SpinOptions = {}) {
        const [leading, opposite] = Array.isArray(colors) ? colors : [colors, colors] as const
        this.colors = [rgb(leading), rgb(opposite)]
        this.direction = options.direction ?? 'clockwise'
        this.periodMs = options.periodMs ?? PERIOD_MILLISECONDS
    }

    get framePeriodMs(): number {
        return this.periodMs / LED_COUNT
    }

    ring(nowMs: number): readonly number[] {
        const head = this.#head(nowMs)
        return Array.from({length: LED_COUNT}, (_, index) => {
            const behind = this.direction === 'clockwise'
                ? (head - index + LED_COUNT) % LED_COUNT
                : (index - head + LED_COUNT) % LED_COUNT
            return scaleColor(this.colors[behind < OPPOSITE ? 0 : 1], ghost(behind % OPPOSITE))
        })
    }

    #head(nowMs: number): number {
        const step = Math.floor(nowMs / this.framePeriodMs)
        return (((this.direction === 'clockwise' ? step : -step) % LED_COUNT) + LED_COUNT) % LED_COUNT
    }
}
