import type {HomeAssistantEntity} from '../types.mjs'

export const PREDICTION_TIMEOUT_MILLISECONDS = 10_000
// Long enough for a group's lamps to all arrive, which a Hue bridge reports a second apart.
export const DISAGREED_MILLISECONDS = 2_000

// A light sent a colour temperature in kelvin reports it back through mireds, up to 0.7% away.
const ROUNDING_TOLERANCE = 0.01

interface Prediction {
    confirmed: HomeAssistantEntity
    state: string
    attributes: Record<string, unknown>
    disagreed: boolean
    expiry: NodeJS.Timeout
    onExpire: () => void
}

export class Predictions {
    readonly #held = new Map<string, Prediction>()
    readonly #timeoutMilliseconds: number
    readonly #disagreedMilliseconds: number

    constructor(timeoutMilliseconds = PREDICTION_TIMEOUT_MILLISECONDS, disagreedMilliseconds = DISAGREED_MILLISECONDS) {
        this.#timeoutMilliseconds = timeoutMilliseconds
        this.#disagreedMilliseconds = disagreedMilliseconds
    }

    has(entityId: string): boolean {
        return this.#held.has(entityId)
    }

    // A second prediction adds to what the first is waiting for, and keeps the
    // state Home Assistant last reported, which a rollback returns to.
    hold(confirmed: HomeAssistantEntity, state: string, attributes: Record<string, unknown>, onExpire: () => void): void {
        const previous = this.#held.get(confirmed.entity_id)
        if (previous) clearTimeout(previous.expiry)
        this.#held.set(confirmed.entity_id, {
            confirmed: previous?.confirmed ?? confirmed,
            state,
            attributes: {...previous?.attributes, ...attributes},
            disagreed: false,
            expiry: expireAfter(this.#timeoutMilliseconds, onExpire),
            onExpire,
        })
    }

    confirmed(entityId: string): HomeAssistantEntity | undefined {
        return this.#held.get(entityId)?.confirmed
    }

    /** True while the prediction stands over what was just reported, which is shown soon after unless one that agrees arrives. */
    outlasts(reported: HomeAssistantEntity): boolean {
        const prediction = this.#held.get(reported.entity_id)
        if (!prediction) return false
        if (agrees(reported, prediction)) {
            this.settle(reported.entity_id)
            return false
        }
        prediction.confirmed = reported
        if (!prediction.disagreed) {
            prediction.disagreed = true
            clearTimeout(prediction.expiry)
            prediction.expiry = expireAfter(this.#disagreedMilliseconds, prediction.onExpire)
        }
        return true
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

function expireAfter(milliseconds: number, onExpire: () => void): NodeJS.Timeout {
    const expiry = setTimeout(onExpire, milliseconds)
    expiry.unref()
    return expiry
}

function agrees(reported: HomeAssistantEntity, predicted: Pick<Prediction, 'state' | 'attributes'>): boolean {
    if (reported.state !== predicted.state) return false
    return Object.entries(predicted.attributes).every(([name, value]) =>
        // Undefined predicts that the attribute changes without saying to what.
        value === undefined || sameValue(reported.attributes[name], value))
}

function sameValue(reported: unknown, predicted: unknown): boolean {
    if (typeof reported === 'number' && typeof predicted === 'number') {
        return Math.abs(reported - predicted) <= ROUNDING_TOLERANCE * Math.max(Math.abs(reported), Math.abs(predicted))
    }
    return JSON.stringify(reported ?? null) === JSON.stringify(predicted ?? null)
}
