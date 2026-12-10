export interface Dial {
    readonly label: string
    /** Run on a counter-clockwise turn, once per detent. */
    readonly left?: (() => unknown) | undefined
    readonly right?: (() => unknown) | undefined
    readonly turn?: ((steps: number) => unknown) | undefined
    readonly press?: (() => unknown) | undefined

    /** False when the thing it controls is not there right now; the stage leaves its zone blank. */
    available?(): boolean
    /** Keep the resting stage when this dial is the only control and has no face. */
    readonly restWhenUnavailable?: boolean

    // Must read as unknown, never a confident zero, when nothing is connected.
    detail(): string

    // A 0-1 fraction; omit when the value is not a level.
    level?(): number | undefined

    /** The bar's colour, for a reading that has one of its own. */
    levelColor?(): string | undefined

    /** How long until the reading is out of date on its own, for one that follows the clock. */
    tickMilliseconds?(): number | undefined

    /** Keep what the knob reads subscribed while it is in use, calling `changed` when it moves; returns the release. */
    attach?(changed: () => void): () => void
}

export const AUDIO_WAITING = 'WAITING FOR AUDIO'
export const AUDIO_WAITING_CAPTION = 'WAITING'

export function fraction(value: number | undefined, full: number): number | undefined {
    return value === undefined ? undefined : Math.max(0, Math.min(1, value / full))
}

export function percent(level: number): string {
    return `${Math.round(level * 100)}%`
}
