import {
    type AssistState,
    type AudioState,
    type ControlState,
    type LvaEventData,
    type LvaMessage,
    PIPELINE_PHASES,
    type TimerState,
} from './types.mjs'

const upper = <T extends string>(event: T): Uppercase<T> => event.toUpperCase() as Uppercase<T>

// The LVA socket also carries non-pipeline traffic (light_command, zeroconf,
// media and volume updates) that must not clobber the assist state.
const ASSIST_EVENTS = [...PIPELINE_PHASES, 'timer_ringing', 'pipeline_error'] as const

type AssistEvent = (typeof ASSIST_EVENTS)[number]

const isAssistEvent = (event: string): event is AssistEvent => (ASSIST_EVENTS as readonly string[]).includes(event)

export const PIPELINE_STATES: ReadonlySet<AssistState> = new Set(PIPELINE_PHASES.map(upper))

export const LIVE_ASSIST_STATES: ReadonlySet<AssistState> = new Set(ASSIST_EVENTS.map(upper))

const PIPELINE_EVENTS: ReadonlySet<string> = new Set([
    ...ASSIST_EVENTS,
    'snapshot',
    'disconnected',
    'idle',
    'tts_finished',
    'timer_ticking',
    'timer_updated',
])

export function changesPipeline(event: string | undefined): boolean {
    return event !== undefined && PIPELINE_EVENTS.has(event)
}

export const DEFAULT_BRIGHTNESS = 40

// The voice socket reports a timer's reading rather than ticking, so a running
// countdown is derived against the clock.
export function timerRemainingSeconds(timer: TimerState, now: number): number {
    if (!timer.active) return timer.secondsLeft
    return Math.max(0, (timer.endsAt - now) / 1000)
}

export function timerTickMilliseconds(timer: TimerState | null, now: number): number | undefined {
    if (!timer || !timer.active || timer.ringing) return undefined
    const left = timer.endsAt - now
    return left > 0 ? ((left - 1) % 1000) + 1 : undefined
}

export function createState(overrides: Partial<ControlState> = {}): ControlState {
    return {
        assist: 'DISCONNECTED',
        timer: null,
        micMuted: false,
        media: false,
        panel: 'lit',
        brightness: DEFAULT_BRIGHTNESS,
        brightnessFadeMilliseconds: 0,
        // Optimistic until the first health sample, so boot does not open with every icon red.
        health: {network: true, ha: true, audio: true, usbPlayback: false},
        ...overrides,
    }
}

export type Unsubscribe = () => void

export class ControlModel {
    readonly #listeners = new Set<() => void>()
    readonly state: ControlState
    readonly #readAudio: () => AudioState

    constructor(
        state: ControlState,
        readAudio: () => AudioState = () => ({sources: {}, routesKnown: false, connected: false}),
    ) {
        this.state = state
        this.#readAudio = readAudio
    }

    get audio(): AudioState {
        return this.#readAudio()
    }

    subscribe(listener: () => void): Unsubscribe {
        this.#listeners.add(listener)
        return () => {
            this.#listeners.delete(listener)
        }
    }

    notify(): void {
        // Copied so a listener may unsubscribe mid-notification.
        for (const listener of [...this.#listeners]) listener()
    }
}

const TIMER_EVENTS = new Set(['timer_ticking', 'timer_updated', 'timer_ringing'])

function readTimer(data: LvaEventData, now: number, ringing: boolean): TimerState {
    const secondsLeft = Math.max(0, Number(data.seconds_left ?? 0))
    // LVA replays a reconnecting controller the reading it cached mid-timer.
    const takenAt = data.emitted_at === undefined ? now : data.emitted_at * 1000
    return {
        id: String(data.id ?? ''),
        name: String(data.name ?? ''),
        totalSeconds: Math.max(0, Number(data.total_seconds ?? 0)),
        secondsLeft,
        endsAt: takenAt + secondsLeft * 1000,
        active: data.is_active ?? true,
        ringing,
    }
}

export function applyLvaEvent(state: ControlState, message: LvaMessage, now = Date.now()): ControlState {
    const data = message.data || {}
    if (message.event && TIMER_EVENTS.has(message.event)) {
        state.timer = readTimer(data, now, message.event === 'timer_ringing')
    } else if (
        message.event === 'timer_cancelled'
        || message.event === 'disconnected'
        // LVA replays a live timer straight after the snapshot.
        || message.event === 'snapshot'
        // A ticking timer outlives the idle that ends an unrelated pipeline.
        || (message.event === 'idle' && state.timer?.ringing)
    ) {
        state.timer = null
    }

    if (message.event === 'snapshot') {
        state.micMuted = Boolean(data.muted)
        state.assist = data.ha_connected ? 'IDLE' : 'DISCONNECTED'
    } else if (message.event === 'muted') {
        state.micMuted = Boolean(data.muted)
    } else if (message.event === 'media_player_playing') {
        state.media = true
    } else if (message.event === 'media_player_paused' || message.event === 'media_player_idle') {
        state.media = false
    } else if (message.event === 'idle' || message.event === 'tts_finished') {
        state.assist = 'IDLE'
    } else if (message.event === 'disconnected') {
        state.assist = 'DISCONNECTED'
    } else if (message.event === 'timer_ticking' || message.event === 'timer_updated') {
        state.assist = 'TIMER_TICKING'
    } else if (message.event && isAssistEvent(message.event)) {
        state.assist = upper(message.event)
    }
    return state
}
