import {type ControlModel, LIVE_ASSIST_STATES, type Unsubscribe} from '../state.mjs'
import type {HomeAssistantService, PanelState} from '../types.mjs'

export const DEFAULT_STANDBY_MILLISECONDS = 3 * 60_000
export const DEFAULT_SLEEP_MILLISECONDS = 5 * 60_000

export interface SleepControllerOptions {
    model: ControlModel
    ha: HomeAssistantService
    /** Empty turns standby and sleep off entirely and the panel stays lit. */
    presenceEntity: string
    standbyMilliseconds?: number
    sleepMilliseconds?: number
}

export class SleepController {
    readonly #model: ControlModel
    readonly #ha: HomeAssistantService
    readonly #presenceEntity: string
    readonly #standbyMilliseconds: number
    readonly #sleepMilliseconds: number
    #interactedAt = 0
    #absentSince: number | null = null
    #present: boolean | null = null
    #forced = false
    #running = false
    #timer: NodeJS.Timeout | null = null
    readonly #subscriptions: Unsubscribe[] = []

    constructor({
        model,
        ha,
        presenceEntity,
        standbyMilliseconds = DEFAULT_STANDBY_MILLISECONDS,
        sleepMilliseconds = DEFAULT_SLEEP_MILLISECONDS,
    }: SleepControllerOptions) {
        this.#model = model
        this.#ha = ha
        this.#presenceEntity = presenceEntity
        this.#standbyMilliseconds = standbyMilliseconds
        this.#sleepMilliseconds = sleepMilliseconds
    }

    start(): void {
        if (!this.#presenceEntity) return
        this.#running = true
        this.#interactedAt = Date.now()
        this.#subscriptions.push(this.#ha.watch([this.#presenceEntity], () => this.#evaluate()))
        // Re-entrant: terminates only because `evaluate` notifies on an actual change.
        this.#subscriptions.push(this.#model.subscribe(() => this.#evaluate()))
        this.#evaluate()
    }

    stop(): void {
        this.#running = false
        for (const unsubscribe of this.#subscriptions.splice(0)) unsubscribe()
        this.#clearTimer()
    }

    /** True when the input was spent waking the panel and must not also run. */
    touch(now = Date.now()): boolean {
        const woke = this.#model.state.panel !== 'lit'
        this.#forced = false
        this.#interactedAt = now
        this.#absentSince = null
        this.#evaluate(now)
        return woke
    }

    forceSleep(): void {
        if (!this.#running) return
        this.#forced = true
        this.#evaluate()
    }

    pressPowerButton(now = Date.now()): void {
        if (!this.#running) return
        if (this.#model.state.panel === 'off') this.touch(now)
        else this.forceSleep()
    }

    #evaluate(now = Date.now()): void {
        const live = LIVE_ASSIST_STATES.has(this.#model.state.assist)
        if (live) this.#interactedAt = now
        this.#readPresence(now)
        const emptied =
            this.#absentSince !== null && now - this.#absentSince >= this.#sleepMilliseconds
        const sleeping = this.#forced || (emptied && !live)
        const panel: PanelState = sleeping
            ? 'off'
            : now - this.#interactedAt >= this.#standbyMilliseconds
                ? 'dim'
                : 'lit'
        this.#arm(now, sleeping)
        if (panel === this.#model.state.panel) return
        this.#model.state.panel = panel
        this.#model.notify()
    }

    #readPresence(now: number): void {
        const reading = this.#presenceReading()
        if (reading === null) {
            this.#absentSince = null
            this.#present = null
            return
        }
        if (reading) {
            if (this.#present === false) {
                this.#forced = false
                this.#interactedAt = now
            }
            this.#absentSince = null
        } else {
            this.#absentSince ??= now
        }
        this.#present = reading
    }

    #presenceReading(): boolean | null {
        if (!this.#ha.connected) return null
        const presence = this.#ha.entity(this.#presenceEntity)?.state
        if (presence === 'on') return true
        if (presence === 'off') return false
        return null
    }

    #arm(now: number, sleeping: boolean): void {
        this.#clearTimer()
        if (sleeping) return
        const deadlines: number[] = []
        const dimAt = this.#interactedAt + this.#standbyMilliseconds
        if (dimAt > now) deadlines.push(dimAt)
        if (this.#absentSince !== null) {
            const sleepAt = this.#absentSince + this.#sleepMilliseconds
            if (sleepAt > now) deadlines.push(sleepAt)
        }
        if (deadlines.length === 0) return
        this.#timer = setTimeout(() => {
            this.#timer = null
            this.#evaluate()
        }, Math.min(...deadlines) - now)
        this.#timer.unref()
    }

    #clearTimer(): void {
        if (!this.#timer) return
        clearTimeout(this.#timer)
        this.#timer = null
    }
}
