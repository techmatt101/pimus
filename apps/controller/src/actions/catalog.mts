import {type PredictedState, toggled} from '../home-assistant/entity.mjs'
import {PIPELINE_STATES} from '../state.mjs'
import type {AudioState, CameraConfig, CameraView, ControlState, HomeAssistantService, LvaSender, PowerControls, WifiControls} from '../types.mjs'

export interface IndicatorContext {
    state: ControlState
    audio: AudioState
    source?: string | undefined
}

export interface KeyIndicator {
    isActive(context: IndicatorContext): boolean

    activeColor: string

    label?(configuredLabel: string, active: boolean): string

    /** False draws the key unavailable and stops it running; unset means always available. */
    isAvailable?(context: IndicatorContext): boolean
}

export interface VoiceContext {
    state: ControlState
    lva: LvaSender
}

interface VoiceActionSpec {
    indicator?: KeyIndicator

    run(context: VoiceContext): void
}

export const isAssistRunning = (state: ControlState): boolean => PIPELINE_STATES.has(state.assist)

export const isVoiceActive = (state: ControlState): boolean =>
    isAssistRunning(state) || state.assist === 'TIMER_RINGING'

const voiceActions = {
    listen_toggle: {
        indicator: {
            isActive: ({state}) => isAssistRunning(state),
            activeColor: '#00b8d4',
            label: (configured, active) => (active ? 'Cancel' : configured),
        },
        run: ({state, lva}) => {
            lva.send(isAssistRunning(state) ? 'stop_pipeline' : 'start_listening')
        },
    },
    mic_mute: {
        indicator: {
            isActive: ({state}) => state.micMuted,
            activeColor: '#d50000',
            label: (configured, active) => (active ? 'Mic off' : configured),
        },
        run: ({state, lva}) => {
            // LVA has no toggle command; its `muted` event is what updates the state.
            lva.send(state.micMuted ? 'unmute_mic' : 'mute_mic')
        },
    },
} satisfies Record<string, VoiceActionSpec>

export type VoiceActionName = keyof typeof voiceActions

export const VOICE_ACTIONS: Readonly<Record<VoiceActionName, VoiceActionSpec>> = voiceActions

export type VolumeActionName = 'up' | 'down' | 'vol_mute'

export const routeIndicator: KeyIndicator = {
    isActive: ({audio, source}) => Boolean(source && audio.sources[source]?.enabled),
    activeColor: '#1b5e20',
    label: (configured, active) => `${configured} ${active ? 'on' : 'off'}`,
    // A known source list holds only the routes this hardware has, and a source
    // with no toggle is not a route.
    isAvailable: ({audio, source}) => audio.connected
        && (!audio.routesKnown || !source || audio.sources[source]?.enabled !== undefined),
}

export interface PanelContext {
    power: PowerControls
}

export const PANEL_ACTIONS = {
    sleep: ({power}) => power.forceSleep(),
    shutdown: ({power}) => power.shutdown(),
    reboot: ({power}) => power.reboot(),
} satisfies Record<string, (context: PanelContext) => void>

export type PanelActionName = keyof typeof PANEL_ACTIONS

export const WIFI_ACTION = {
    run: (wifi: WifiControls) => wifi.toggle(),
    indicator: (wifi: WifiControls): KeyIndicator => ({
        isActive: () => wifi.enabled === true,
        isAvailable: () => wifi.enabled !== undefined,
        activeColor: '#1b5e20',
        label: (configured, active) => `${configured} ${active ? 'on' : 'off'}`,
    }),
}

export interface StripContext {
    view: CameraView
    camera: CameraConfig
}

export const STRIP_ACTIONS = {
    toggle_camera: ({view, camera}) => view.toggle(camera),
} satisfies Record<string, (context: StripContext) => void>

export const cameraIndicator = (view: CameraView, camera: CameraConfig): KeyIndicator => ({
    isActive: () => view.isOpen(camera.entity),
    activeColor: '#8d6e63',
})

export type StripActionName = keyof typeof STRIP_ACTIONS

export interface HaContext {
    ha: HomeAssistantService
    entity: string
    data?: Record<string, unknown> | undefined
}

// An entity's domain is also its services': `fan.office_ceiling` is turned off by `fan.turn_off`.
export const entityDomain = (entityId: string): string => entityId.split('.')[0] ?? ''

export const ENTITY_ID = /^[a-z][a-z0-9_]*\.[a-z0-9_]+$/

export function requireEntity(entityId: string, where: string): string {
    if (!ENTITY_ID.test(entityId)) {
        throw new Error(`${where}: "${entityId}" is not a Home Assistant entity id such as "fan.office_ceiling"`)
    }
    return entityId
}

export const HA_ACTIONS = {
    toggle: ({ha, entity}) => {
        const current = ha.entity(entity)
        ha.call(entityDomain(entity), 'toggle', entity)
        predict(ha, entity, current && toggled(current))
    },
    activate: ({ha, entity, data}) => ha.call(entityDomain(entity), 'turn_on', entity, data),
    press: ({ha, entity}) => ha.call(entityDomain(entity), 'press', entity),
    fan_speed: ({ha, entity, data}) => {
        const percentage = Number(data?.percentage ?? 0)
        if (percentage > 0) ha.call('fan', 'set_percentage', entity, {percentage})
        else ha.call('fan', 'turn_off', entity)
        predict(ha, entity, percentage > 0 ? {state: 'on', attributes: {percentage}} : {state: 'off', attributes: {percentage: 0}})
    },
    // The blinds take a while to travel, so the key waits for where they report rather than predicting it.
    cover_position: ({ha, entity, data}) => ha.call('cover', 'set_cover_position', entity, {position: Number(data?.position ?? 0)}),
    climate_mode: ({ha, entity}) => {
        const mode = nextClimateMode(ha, entity)
        if (mode === undefined) return
        ha.call('climate', 'set_hvac_mode', entity, {hvac_mode: mode})
        predict(ha, entity, {state: mode})
    },
    play_media: ({ha, entity, data}) => ha.call('media_player', 'play_media', entity, data),
    media_play_pause: ({ha, entity}) => {
        const state = ha.entity(entity)?.state
        ha.call('media_player', 'media_play_pause', entity)
        if (state === 'playing' || state === 'paused') predict(ha, entity, {state: state === 'playing' ? 'paused' : 'playing'})
    },
    media_next: ({ha, entity}) => ha.call('media_player', 'media_next_track', entity),
    media_clear: ({ha, entity}) => ha.call('media_player', 'clear_playlist', entity),
    media_previous: ({ha, entity}) => ha.call('media_player', 'media_previous_track', entity),
    media_shuffle: ({ha, entity}) => {
        // shuffle_set only takes an absolute value.
        const shuffle = !isShuffled(ha, entity)
        ha.call('media_player', 'shuffle_set', entity, {shuffle})
        predict(ha, entity, {attributes: {shuffle}})
    },
    timer_start: ({ha, entity, data}) => ha.intent('HassStartTimer', data ?? {}, entity),
    // HassCancelTimer refuses "Multiple timers matched" once a second timer is running.
    timer_cancel: ({ha, entity}) => ha.intent('HassCancelAllTimers', {}, entity),
    timer_resume: ({ha, entity}) => ha.intent('HassUnpauseTimer', {}, entity),
} satisfies Record<string, (context: HaContext) => void>

export type HaActionName = keyof typeof HA_ACTIONS

export function isShuffled(ha: HomeAssistantService, entityId: string): boolean {
    return Boolean(ha.entity(entityId)?.attributes.shuffle)
}

// HassStartTimer wants at least one of hours, minutes, and seconds, and reads
// them as a sum; the timer dial's ceiling is under an hour.
export function timerLength(seconds: number): Record<string, number> {
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    const remainder = seconds % 60
    const length = {...(hours ? {hours} : {}), ...(minutes ? {minutes} : {}), ...(remainder ? {seconds: remainder} : {})}
    return Object.keys(length).length ? length : {seconds: 0}
}

function predict(ha: HomeAssistantService, entityId: string, change: PredictedState | undefined): void {
    const current = ha.entity(entityId)
    if (!current || !change) return
    ha.patch(entityId, change.state ?? current.state, change.attributes ?? {})
}

function nextClimateMode(ha: HomeAssistantService, entityId: string): string | undefined {
    const thermostat = ha.entity(entityId)
    const offered = thermostat?.attributes.hvac_modes
    if (!thermostat || !Array.isArray(offered)) return undefined
    const modes = offered.filter((mode): mode is string => typeof mode === 'string')
    const current = modes.indexOf(thermostat.state)
    return current < 0 ? undefined : modes[(current + 1) % modes.length]
}

export function runHaCommand(command: HaActionName, context: HaContext): void {
    HA_ACTIONS[command](context)
}

export function runVoiceCommand(command: VoiceActionName, context: VoiceContext): void {
    VOICE_ACTIONS[command].run(context)
}
