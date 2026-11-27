import type {HomeAssistantEntity, HomeAssistantService} from '../../types.mjs'

// The device gets one absolute set once the dial settles, not a burst of steps a fast spin would send.
const DEBOUNCE_MILLISECONDS = 250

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
    #timer: NodeJS.Timeout | null = null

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
        this.#schedule(next, entity)
    }

    #schedule(level: number, entity: HomeAssistantEntity): void {
        if (this.#timer) clearTimeout(this.#timer)
        this.#timer = setTimeout(() => {
            this.#timer = null
            this.#domain.apply(this.#ha, this.#entity, level, entity)
        }, DEBOUNCE_MILLISECONDS)
        this.#timer.unref()
    }
}

function clamp(level: number): number {
    return Math.max(0, Math.min(1, level))
}
