import {type LedAnimation, uniformRing} from './animation.mjs'
import type {ColorInput} from './color.mjs'
import {rgb} from './color.mjs'

export class Solid implements LedAnimation {
    readonly color: number

    constructor(color: ColorInput) {
        this.color = rgb(color)
    }

    ring(): readonly number[] {
        return uniformRing(this.color)
    }
}
