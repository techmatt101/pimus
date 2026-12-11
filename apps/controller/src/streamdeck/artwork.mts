import {type Image, loadImage} from '@napi-rs/canvas'

import {logger as componentLogger, type Logger} from '../log.mjs'

const TIMEOUT_MILLISECONDS = 10_000
const KEPT = 16

type Entry = Image | 'loading' | 'missing'

export interface ArtworkOptions {
    logger?: Logger
    fetchImpl?: typeof fetch
}

/** Cover art by URL, fetched once and kept for the few most recently asked for. */
export class Artwork {
    readonly #logger: Logger
    readonly #fetch: typeof fetch
    readonly #entries = new Map<string, Entry>()
    readonly #waiting = new Map<string, Set<() => void>>()

    constructor({logger = componentLogger('artwork'), fetchImpl = fetch}: ArtworkOptions = {}) {
        this.#logger = logger
        this.#fetch = fetchImpl
    }

    /** The picture if it has arrived; otherwise starts fetching it and calls `loaded` once it does. */
    get(url: string | undefined, loaded: () => void): Image | undefined {
        if (url === undefined || !/^https?:\/\//.test(url)) return undefined
        const entry = this.#entries.get(url)
        if (entry !== undefined) {
            this.#entries.delete(url)
            this.#entries.set(url, entry)
        }
        if (typeof entry === 'object') return entry
        if (entry === 'missing') return undefined
        const waiting = this.#waiting.get(url) ?? new Set()
        waiting.add(loaded)
        this.#waiting.set(url, waiting)
        if (entry === undefined) this.#download(url)
        return undefined
    }

    #download(url: string): void {
        this.#entries.set(url, 'loading')
        for (const old of this.#entries.keys()) {
            if (this.#entries.size <= KEPT) break
            if (this.#entries.get(old) !== 'loading') this.#entries.delete(old)
        }
        void this.#fetch(url, {signal: AbortSignal.timeout(TIMEOUT_MILLISECONDS)})
            .then(async (response) => {
                if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
                return loadImage(Buffer.from(await response.arrayBuffer()))
            })
            .catch((error: unknown): Entry => {
                this.#logger.warn('no artwork from', url, error)
                return 'missing'
            })
            .then((entry) => {
                this.#entries.set(url, entry)
                const waiting = this.#waiting.get(url)
                this.#waiting.delete(url)
                if (entry !== 'missing') for (const loaded of waiting ?? []) loaded()
            })
    }
}
