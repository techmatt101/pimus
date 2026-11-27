import type {Dial} from '../dial.mjs'

export interface LevelDialHandlers {
    read(): number | undefined

    apply(percent: number): void

    onConfirm?(): void

    unknown?(): string

    available?(): boolean
}

export class LevelDial implements Dial {
    readonly left = (): void => this.#turn(-1)
    readonly right = (): void => this.#turn(1)
    readonly press = (): void => this.#handlers.onConfirm?.()
    readonly #label: string | (() => string)
    readonly #step: number
    readonly #handlers: LevelDialHandlers

    readonly #floor: number

    constructor(
        label: string | (() => string),
        handlers: LevelDialHandlers,
        {step = 5, floor = 0}: {step?: number, floor?: number} = {},
    ) {
        this.#label = label
        this.#handlers = handlers
        this.#step = step
        this.#floor = floor
    }

    available(): boolean {
        return this.#handlers.available?.() ?? true
    }

    get label(): string {
        return typeof this.#label === 'string' ? this.#label : this.#label()
    }

    #turn(direction: number): void {
        const current = this.#handlers.read()
        if (current === undefined) return
        this.#handlers.apply(Math.max(this.#floor, Math.min(100, current + direction * this.#step)))
    }

    detail(): string {
        const value = this.#handlers.read()
        return value === undefined ? this.#handlers.unknown?.() ?? '?' : `${value}%`
    }

    level(): number | undefined {
        const value = this.#handlers.read()
        return value === undefined ? undefined : value / 100
    }
}
