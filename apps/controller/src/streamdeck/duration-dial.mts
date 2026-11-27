import {formatDuration} from '../home-assistant/entity.mjs'
import type {Binding} from './bindings.mjs'
import type {Dial} from './dial.mjs'

export interface DurationHandlers {
    onConfirm(seconds: number): void
    onChange(): void
}

const MIN_SECONDS = 1
// Below an hour, so "1:30" can never be mistaken for hours and minutes.
const MAX_SECONDS = 59 * 60

export function durationStep(seconds: number): number {
    if (seconds < 10) return 1
    if (seconds < 60) return 5
    if (seconds < 300) return 15
    if (seconds < 600) return 30
    return 60
}

export class DurationDial implements Dial {
    readonly label: string
    readonly left: Binding
    readonly right: Binding
    readonly press: Binding
    readonly #handlers: DurationHandlers
    #seconds: number

    constructor(label: string, seconds: number, handlers: DurationHandlers) {
        this.label = label
        this.#seconds = clamp(seconds)
        this.#handlers = handlers
        this.left = {action: {type: 'noop'}, run: () => this.#step(-1)}
        this.right = {action: {type: 'noop'}, run: () => this.#step(1)}
        this.press = {action: {type: 'noop'}, run: () => handlers.onConfirm(this.#seconds)}
    }

    get seconds(): number {
        return this.#seconds
    }

    reset(seconds: number): void {
        this.#seconds = clamp(seconds)
    }

    detail(): string {
        return formatDuration(this.#seconds)
    }

    #step(direction: number): void {
        // Down uses the tier below, so a boundary is left by the detent that reached it (60 -> 55, not 45).
        const step = direction > 0 ? durationStep(this.#seconds) : durationStep(this.#seconds - 1)
        this.#seconds = clamp(this.#seconds + direction * step)
        this.#handlers.onChange()
    }
}

function clamp(seconds: number): number {
    return Math.max(MIN_SECONDS, Math.min(MAX_SECONDS, Math.round(seconds)))
}
