import type {Dial} from './dial.mjs'
import {DynamicDial} from './dials/dynamic-dial.mjs'

export class ArmedControl {
    readonly #dial: DynamicDial
    readonly #control: Dial
    readonly #confirm: () => void

    constructor(dial: DynamicDial, control: Dial, confirm: () => void) {
        this.#dial = dial
        this.#control = control
        this.#confirm = confirm
    }

    get armed(): boolean {
        return this.#dial.holds(this.#control)
    }

    press(): void {
        if (this.armed) return this.#confirm()
        this.#dial.claim(this.#control, true)
    }

    release(): void {
        if (this.armed) this.#dial.release()
    }
}
