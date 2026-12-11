import {affectsStage} from '../../remote/changes.mjs'
import type {RemoteTileFeed} from '../../types.mjs'
import type {Dial} from '../dial.mjs'

export class RemoteDial implements Dial {
    readonly restWhenUnavailable = true

    constructor(private remote: RemoteTileFeed, private index: number) {}

    attach(changed: () => void): () => void {
        return this.remote.watch((change) => {
            if (affectsStage(change)) changed()
        })
    }

    available(): boolean {
        return this.remote.dial?.(this.index) !== undefined
    }

    get label(): string {
        return this.remote.dial?.(this.index)?.label ?? ''
    }

    detail(): string {
        return this.remote.dial?.(this.index)?.detail ?? ''
    }

    level(): number | undefined {
        return this.remote.dial?.(this.index)?.level
    }

    levelColor(): string | undefined {
        return this.remote.dial?.(this.index)?.color
    }

    get turn(): ((steps: number) => void) | undefined {
        if (this.remote.dial?.(this.index)?.canTurn) return this.#turn
        return undefined
    }

    get press(): (() => void) | undefined {
        if (this.remote.dial?.(this.index)?.canPress) return this.#press
        return undefined
    }

    readonly #turn = (steps: number): void => this.remote.dialInput?.(this.index, steps)
    readonly #press = (): void => this.remote.dialInput?.(this.index, 'press')
}
