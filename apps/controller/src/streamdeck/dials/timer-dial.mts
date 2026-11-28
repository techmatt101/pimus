import {formatDuration} from '../../home-assistant/entity.mjs'
import type {Dial} from '../dial.mjs'
import {type ControlModel, timerRemainingSeconds, timerTickMilliseconds} from '../../state.mjs'
import type {TimerState} from '../../types.mjs'

const COLORS = {running: '#ff9100', held: '#ffd54f', ringing: '#ff8a80'} as const

export class TimerDial implements Dial {
    readonly #model: ControlModel
    readonly #clock: () => number

    constructor(model: ControlModel, clock: () => number) {
        this.#model = model
        this.#clock = clock
    }

    get label(): string {
        const timer = this.#timer()
        if (timer?.ringing) return 'DONE'
        return timer && !timer.active ? 'PAUSED' : 'REMAINING'
    }

    available(): boolean {
        return this.#timer() !== null
    }

    detail(): string {
        const timer = this.#timer()
        return timer ? formatDuration(this.#remaining(timer)) : '—'
    }

    level(): number | undefined {
        const timer = this.#timer()
        if (!timer || timer.totalSeconds <= 0) return undefined
        return Math.min(1, this.#remaining(timer) / timer.totalSeconds)
    }

    levelColor(): string | undefined {
        const timer = this.#timer()
        if (!timer) return undefined
        return COLORS[timer.ringing ? 'ringing' : timer.active ? 'running' : 'held']
    }

    tickMilliseconds(): number | undefined {
        return timerTickMilliseconds(this.#timer(), this.#clock())
    }

    #timer(): TimerState | null {
        return this.#model.state.timer
    }

    #remaining(timer: TimerState): number {
        return timerRemainingSeconds(timer, this.#clock())
    }
}
