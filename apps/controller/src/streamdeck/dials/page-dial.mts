import type {Binding} from '../bindings.mjs'
import type {Dial} from '../dial.mjs'

export interface PageNavigator {
    /** Wraps around at either end. */
    changePage(delta: number): void

    showFirstPage(): void

    currentName(): string

    pageNumber(): number

    pageCount(): number
}

const IDLE_DETAIL = 'PAGE'

// A quick flick of the knob often lands two or three detents; only the first
// within this window pages, while a sustained turn keeps paging once per window.
const FLICK_ABSORB_MS = 300

export class PageDial implements Dial {
    readonly left: Binding
    readonly right: Binding
    readonly press: Binding
    readonly #clock: () => number
    #nav: PageNavigator | null = null
    #lastTurnAt = Number.NEGATIVE_INFINITY

    constructor(clock: () => number) {
        this.#clock = clock
        this.left = {action: {type: 'noop'}, run: () => this.#turn(-1)}
        this.right = {action: {type: 'noop'}, run: () => this.#turn(1)}
        this.press = {action: {type: 'noop'}, run: () => this.#nav?.showFirstPage()}
    }

    #turn(delta: number): void {
        const now = this.#clock()
        if (now - this.#lastTurnAt < FLICK_ABSORB_MS) return
        this.#lastTurnAt = now
        this.#nav?.changePage(delta)
    }

    connect(nav: PageNavigator): void {
        this.#nav = nav
    }

    get label(): string {
        return this.#nav ? `PAGE ${this.#nav.pageNumber()} OF ${this.#nav.pageCount()}` : IDLE_DETAIL
    }

    detail(): string {
        return this.#nav?.currentName() || IDLE_DETAIL
    }
}
