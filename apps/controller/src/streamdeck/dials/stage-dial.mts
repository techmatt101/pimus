import type {Dial} from '../dial.mjs'

/** One of the knobs under the stage: it is whatever control the stage shows above it, and does nothing otherwise. */
export class StageDial implements Dial {
    readonly #index: number
    readonly #controlAt: (index: number) => Dial | null

    constructor(index: number, controlAt: (index: number) => Dial | null) {
        this.#index = index
        this.#controlAt = controlAt
    }

    get control(): Dial | null {
        const control = this.#controlAt(this.#index)
        return control?.available?.() === false ? null : control
    }

    get label(): string {
        return this.control?.label ?? ''
    }

    get left(): (() => unknown) | undefined {
        return this.control?.left
    }

    get right(): (() => unknown) | undefined {
        return this.control?.right
    }

    get turn(): ((steps: number) => unknown) | undefined {
        return this.control?.turn
    }

    get press(): (() => unknown) | undefined {
        return this.control?.press
    }

    levelColor(): string | undefined {
        return this.control?.levelColor?.()
    }

    detail(): string {
        return this.control?.detail() ?? ''
    }

    level(): number | undefined {
        return this.control?.level?.()
    }
}
