import {favouritePlaylists, type LibraryItem} from '../home-assistant/music-library.mjs'
import {logger as componentLogger, type Logger} from '../log.mjs'
import type {HomeAssistantService} from '../types.mjs'

/** A fixed number of slots filled from Music Assistant's favourite playlists, re-read whenever the first watcher arrives. */
export class FavouritePlaylists {
    readonly slots: number
    readonly #ha: HomeAssistantService
    readonly #logger: Logger
    readonly #listeners = new Set<() => void>()
    #items: LibraryItem[] | undefined
    #loading = false

    constructor(ha: HomeAssistantService, slots: number, {logger = componentLogger('playlists')}: {logger?: Logger} = {}) {
        this.#ha = ha
        this.slots = slots
        this.#logger = logger
    }

    /** undefined while the favourites are unknown; null for a slot with no playlist in it. */
    at(slot: number): LibraryItem | null | undefined {
        if (this.#items === undefined) return undefined
        return this.#items[slot] ?? null
    }

    watch(listener: () => void): () => void {
        if (this.#listeners.size === 0) this.#refresh()
        this.#listeners.add(listener)
        return () => {
            this.#listeners.delete(listener)
        }
    }

    #refresh(): void {
        if (this.#loading) return
        this.#loading = true
        favouritePlaylists(this.#ha, this.slots).then(
            (items) => {
                this.#items = items
            },
            (error: unknown) => {
                this.#logger.warn('could not read the favourite playlists', error)
            },
        ).finally(() => {
            this.#loading = false
            for (const listener of [...this.#listeners]) listener()
        })
    }
}
