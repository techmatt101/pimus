import type {RemoteChange} from '../types.mjs'

type Listener = (change: RemoteChange) => void

export class RemoteChanges {
    readonly #listeners = new Set<Listener>()

    watch(listener: Listener): () => void {
        this.#listeners.add(listener)
        return () => this.#listeners.delete(listener)
    }

    emit(change: RemoteChange): void {
        for (const listener of [...this.#listeners]) listener(change)
    }
}

export function affectsSlot(change: RemoteChange, slot: number): boolean {
    return change === slot || change === 'page'
}

export function affectsStage(change: RemoteChange): boolean {
    return change === 'stage' || change === 'page'
}
