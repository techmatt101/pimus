export const FRAMES = {
    motionMilliseconds: 33, // faces that travel: a scroll, a spinner, the fan, a tap's flash
    pulseMilliseconds: 66, // faces that fade in place: the voice pulse, an alert, a flashing fault
} as const

export interface Framed {
    /** Asked after each draw: the repaint interval while the face moves, held still on a dimmed panel. */
    animationMilliseconds?(): number | undefined

    /** Asked after each draw: how long until what the face says is out of date, dimmed or not. */
    tickMilliseconds?(): number | undefined
}

export function soonest(waits: readonly (number | undefined)[]): number | undefined {
    const known = waits.filter((wait) => wait !== undefined)
    return known.length ? Math.min(...known) : undefined
}

// Node may run a timer a millisecond before its time.
const EARLY_MILLISECONDS = 1

/** One timer for every face's next frame. */
export class FrameSchedule<Face> {
    readonly #expire: (faces: Face[]) => void
    readonly #now: () => number
    readonly #due = new Map<Face, number>()
    #timer: NodeJS.Timeout | null = null
    #timerAt = 0

    constructor(expire: (faces: Face[]) => void, now: () => number = Date.now) {
        this.#expire = expire
        this.#now = now
    }

    // Animation lands on multiples of its period on the wall clock, so faces
    // moving at the same rate are painted in the same pass, a late timer or a
    // slow write never stretches the period, and a face that falls behind drops
    // frames instead of queueing them. A tick is an instant and is kept exact.
    plan(face: Face, {animation, tick}: { animation: number | undefined; tick: number | undefined }): void {
        const now = this.#now()
        const due = soonest([
            animation === undefined ? undefined : (Math.floor(now / animation) + 1) * animation,
            tick === undefined ? undefined : now + tick + EARLY_MILLISECONDS,
        ])
        if (due === undefined) this.#due.delete(face)
        else this.#due.set(face, due)
        this.#arm()
    }

    forget(faces: Iterable<Face>): void {
        for (const face of faces) this.#due.delete(face)
        this.#arm()
    }

    clear(): void {
        this.#due.clear()
        this.#arm()
    }

    #arm(): void {
        const earliest = soonest([...this.#due.values()])
        if (earliest === undefined) return this.#disarm()
        if (this.#timer && this.#timerAt === earliest) return
        this.#disarm()
        this.#timerAt = earliest
        this.#timer = setTimeout(() => this.#fire(), Math.max(0, earliest - this.#now()))
        this.#timer.unref()
    }

    #disarm(): void {
        if (this.#timer) clearTimeout(this.#timer)
        this.#timer = null
    }

    #fire(): void {
        this.#timer = null
        const horizon = this.#now() + EARLY_MILLISECONDS
        const faces = [...this.#due].filter(([, at]) => at <= horizon).map(([face]) => face)
        for (const face of faces) this.#due.delete(face)
        this.#arm()
        if (faces.length > 0) this.#expire(faces)
    }
}
