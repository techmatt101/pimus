import type {HomeAssistantEntity} from '../types.mjs'

export const PREDICTION_TIMEOUT_MILLISECONDS = 10_000

interface Prediction {
    confirmed: HomeAssistantEntity
    expiry: NodeJS.Timeout
}

export class Predictions {
    readonly #held = new Map<string, Prediction>()
    readonly #timeoutMilliseconds: number

    constructor(timeoutMilliseconds = PREDICTION_TIMEOUT_MILLISECONDS) {
        this.#timeoutMilliseconds = timeoutMilliseconds
    }

    has(entityId: string): boolean {
        return this.#held.has(entityId)
    }

    // A second prediction keeps the state Home Assistant last reported, which a rollback returns to.
    hold(confirmed: HomeAssistantEntity, onExpire: () => void): void {
        const previous = this.#held.get(confirmed.entity_id)
        if (previous) clearTimeout(previous.expiry)
        const expiry = setTimeout(onExpire, this.#timeoutMilliseconds)
        expiry.unref()
        this.#held.set(confirmed.entity_id, {confirmed: previous?.confirmed ?? confirmed, expiry})
    }

    confirmed(entityId: string): HomeAssistantEntity | undefined {
        return this.#held.get(entityId)?.confirmed
    }

    settle(entityId: string): HomeAssistantEntity | undefined {
        const prediction = this.#held.get(entityId)
        if (!prediction) return undefined
        clearTimeout(prediction.expiry)
        this.#held.delete(entityId)
        return prediction.confirmed
    }

    clear(): void {
        for (const {expiry} of this.#held.values()) clearTimeout(expiry)
        this.#held.clear()
    }
}
