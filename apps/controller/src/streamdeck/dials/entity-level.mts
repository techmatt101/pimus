import type {HomeAssistantEntity, HomeAssistantService} from '../../types.mjs'

// A turn reaches the device at once and then at most this often, ending on where the knob stopped.
const SEND_INTERVAL_MILLISECONDS = 250

interface Unsent {
    level: number
    entity: HomeAssistantEntity
}

export interface LevelDomain {
    /** 0..1, or undefined when off or unknown. */
    read(entity: HomeAssistantEntity | undefined): number | undefined
    /** One detent, as a fraction of the range. */
    step(entity: HomeAssistantEntity | undefined): number
    optimistic(level: number, entity: HomeAssistantEntity): { state: string; attributes: Record<string, unknown> }
    apply(ha: HomeAssistantService, entityId: string, level: number, entity: HomeAssistantEntity): void
}

export class EntityLevel {
    readonly #ha: HomeAssistantService
    readonly #entity: string
    readonly #domain: LevelDomain
    #unsent: Unsent | null = null
    #sending: NodeJS.Timeout | null = null

    constructor(ha: HomeAssistantService, entity: string, domain: LevelDomain) {
        this.#ha = ha
        this.#entity = entity
        this.#domain = domain
    }

    level(): number | undefined {
        return this.#domain.read(this.#ha.entity(this.#entity))
    }

    step(direction: number): void {
        const entity = this.#ha.entity(this.#entity)
        if (!entity) return
        const current = this.#domain.read(entity) ?? 0
        const next = clamp(current + direction * this.#domain.step(entity))
        if (next === current) return
        const {state, attributes} = this.#domain.optimistic(next, entity)
        this.#ha.patch(this.#entity, state, attributes)
        this.#unsent = {level: next, entity}
        // One turn of the knob arrives as several detents in a row; the send waits for the last of them.
        this.#sending ??= this.#sendAfter(0)
    }

    #send(): void {
        const unsent = this.#unsent
        this.#unsent = null
        this.#sending = unsent ? this.#sendAfter(SEND_INTERVAL_MILLISECONDS) : null
        if (unsent) this.#domain.apply(this.#ha, this.#entity, unsent.level, unsent.entity)
    }

    #sendAfter(milliseconds: number): NodeJS.Timeout {
        const timer = setTimeout(() => this.#send(), milliseconds)
        timer.unref()
        return timer
    }
}

function clamp(level: number): number {
    return Math.max(0, Math.min(1, level))
}
