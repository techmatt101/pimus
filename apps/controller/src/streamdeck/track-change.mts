import type {HomeAssistantEntity, HomeAssistantService} from '../types.mjs'

const GIVE_UP_MILLISECONDS = 10_000

/** A skip or a playlist the deck asked for, loading until the player reports a different track. */
export class TrackChange {
    readonly #ha: HomeAssistantService
    readonly #clock: () => number
    readonly #onChange: () => void
    #entity: string | null = null
    #from = ''
    #until = 0

    constructor(ha: HomeAssistantService, clock: () => number, onChange: () => void) {
        this.#ha = ha
        this.#clock = clock
        this.#onChange = onChange
    }

    begin(entity: string): void {
        this.#entity = entity
        this.#from = track(this.#ha.entity(entity))
        this.#until = this.#clock() + GIVE_UP_MILLISECONDS
        this.#onChange()
    }

    // Music Assistant may blank the title between tracks, so an empty one is still loading.
    loading(entity: string): boolean {
        if (entity !== this.#entity) return false
        const now = track(this.#ha.entity(entity))
        if (this.#clock() < this.#until && (now === '' || now === this.#from)) return true
        this.#entity = null
        return false
    }
}

function track(player: HomeAssistantEntity | undefined): string {
    const title = text(player?.attributes.media_title)
    return title ? `${title}\n${text(player?.attributes.media_artist)}` : ''
}

function text(value: unknown): string {
    return typeof value === 'string' ? value.trim() : ''
}
