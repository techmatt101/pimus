import {type PredictedState, toggled} from '../home-assistant/entity.mjs'
import type {Action, AudioState, ControlState, HomeAssistantService, LvaSender, PowerControls,} from '../types.mjs'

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

export interface ActionSpec {
    /** Mirrored into docs/controls.md. */
    summary: string
    example: string
    indicator?: KeyIndicator
}

export interface VoiceContext {
    state: ControlState
    lva: LvaSender
}

interface VoiceActionSpec extends ActionSpec {
    run(context: VoiceContext): void
}

export const ASSIST_ACTIVE = ['WAKE_WORD_DETECTED', 'LISTENING', 'TRANSCRIBING', 'THINKING', 'TTS_SPEAKING']

export const isAssistRunning = (state: ControlState): boolean => ASSIST_ACTIVE.includes(state.assist)

export const isVoiceActive = (state: ControlState): boolean =>
    isAssistRunning(state) || state.assist === 'TIMER_RINGING'

export const VOICE_ACTIONS = {
    start_listening: {
        summary: 'Start a voice pipeline, the same as speaking the wake word.',
        example: '{ type: lva, command: start_listening }',
        indicator: {
            isActive: ({state}) => isAssistRunning(state),
            activeColor: '#00b8d4',
        },
        run: ({lva}) => {
            lva.send('start_listening')
        },
    },
    listen_toggle: {
        summary: 'Start a voice pipeline, or cancel the one already running.',
        example: '{ type: lva, command: listen_toggle }',
        indicator: {
            isActive: ({state}) => isAssistRunning(state),
            activeColor: '#00b8d4',
            label: (configured, active) => (active ? 'CANCEL' : configured),
        },
        run: ({state, lva}) => {
            lva.send(isAssistRunning(state) ? 'stop_pipeline' : 'start_listening')
        },
    },
    mic_mute: {
        summary: 'Toggle the microphone mute. Tracks the mute state reported by LVA.',
        example: '{ type: lva, command: mic_mute }',
        indicator: {
            isActive: ({state}) => state.micMuted,
            activeColor: '#d50000',
            label: (configured, active) => (active ? 'MIC OFF' : configured),
        },
        run: ({state, lva}) => {
            // LVA has no toggle command; its `muted` event is what updates the state.
            lva.send(state.micMuted ? 'unmute_mic' : 'mute_mic')
        },
    },
    stop_timer_ringing: {
        summary: 'Silence a ringing timer, leaving media playback alone.',
        example: '{ type: lva, command: stop_timer_ringing }',
        run: ({lva}) => {
            lva.send('stop_timer_ringing')
        },
    },
} as const satisfies Record<string, VoiceActionSpec>

export type VoiceActionName = keyof typeof VOICE_ACTIONS

export const VOLUME_ACTIONS = {
    up: {
        summary: 'Raise the music level by 5%, capped at 100%. Voice keeps its own level.',
        example: '{ type: audio, command: up }',
    },
    down: {
        summary: 'Lower the music level by 5%. Voice keeps its own level.',
        example: '{ type: audio, command: down }',
    },
    vol_mute: {
        summary: 'Toggle the volume mute: every music path silent, voice still playing.',
        example: '{ type: audio, command: vol_mute }',
    },
} as const satisfies Record<string, ActionSpec>

export type VolumeActionName = keyof typeof VOLUME_ACTIONS

const routeIndicator: KeyIndicator = {
    isActive: ({audio, source}) => Boolean(source && audio.sources[source]?.enabled),
    activeColor: '#1b5e20',
    label: (configured, active) => `${configured} ${active ? 'ON' : 'OFF'}`,
    // A known source list holds only the routes this hardware has, and a source
    // with no toggle is not a route.
    isAvailable: ({audio, source}) => audio.connected
        && (!audio.routesKnown || !source || audio.sources[source]?.enabled !== undefined),
}

export const ROUTE_ACTIONS = {
    on: {
        summary: 'Enable the named audio route.',
        example: '{ type: audio, source: aux, command: "on" }',
        indicator: routeIndicator,
    },
    off: {
        summary: 'Disable the named audio route.',
        example: '{ type: audio, source: aux, command: "off" }',
        indicator: routeIndicator,
    },
    toggle: {
        summary: 'Flip the named audio route on or off.',
        example: '{ type: audio, source: aux, command: toggle }',
        indicator: routeIndicator,
    },
} as const satisfies Record<string, ActionSpec>

export type RouteActionName = keyof typeof ROUTE_ACTIONS

export interface PanelContext {
    power: PowerControls
}

interface PanelActionSpec extends ActionSpec {
    run(context: PanelContext): void
}

export const PANEL_ACTIONS = {
    sleep: {
        summary:
            'Force sleep at once: panel off, amp suspended, USB power cut. Presence returning or the Pi power button wakes it.',
        example: '{ type: panel, command: sleep }',
        run: ({power}) => power.forceSleep(),
    },
    shutdown: {
        summary:
            'Halt the Pi. It draws nothing once down and answers nothing: only its power button or a plug power-cycle starts it again.',
        example: '{ type: panel, command: shutdown }',
        run: ({power}) => power.shutdown(),
    },
    reboot: {
        summary: 'Restart the Pi. It comes back on its own, which a halt does not.',
        example: '{ type: panel, command: reboot }',
        run: ({power}) => power.reboot(),
    },
} as const satisfies Record<string, PanelActionSpec>

export type PanelActionName = keyof typeof PANEL_ACTIONS

export interface HaContext {
    ha: HomeAssistantService
    entity: string
    data?: Record<string, unknown> | undefined
}

interface HaActionSpec extends ActionSpec {
    run(context: HaContext): void
}

// An entity's domain is also its services': `fan.office_ceiling` is turned off by `fan.turn_off`.
export const entityDomain = (entityId: string): string => entityId.split('.')[0] ?? ''

const ENTITY_ID = /^[a-z][a-z0-9_]*\.[a-z0-9_]+$/

export function requireEntity(entityId: string, where: string): string {
    if (!ENTITY_ID.test(entityId)) {
        throw new Error(`${where}: "${entityId}" is not a Home Assistant entity id such as "fan.office_ceiling"`)
    }
    return entityId
}

export const HA_ACTIONS = {
    toggle: {
        summary: 'Flip an entity on or off: a light, fan, switch, cover, or helper.',
        example: "ha('toggle', 'fan.office_ceiling')",
        run: ({ha, entity}) => {
            const current = ha.entity(entity)
            ha.call(entityDomain(entity), 'toggle', entity)
            predict(ha, entity, current && toggled(current))
        },
    },
    turn_on: {
        summary: 'Turn an entity on. A cover opens.',
        example: "ha('turn_on', 'switch.office_pc')",
        run: ({ha, entity, data}) => ha.call(entityDomain(entity), 'turn_on', entity, data),
    },
    turn_off: {
        summary: 'Turn an entity off. A cover closes.',
        example: "ha('turn_off', 'switch.office_pc')",
        run: ({ha, entity, data}) => ha.call(entityDomain(entity), 'turn_off', entity, data),
    },
    activate: {
        summary: 'Activate a scene or run a script, which have no matching "off".',
        example: "ha('activate', 'scene.office_bright')",
        run: ({ha, entity, data}) => ha.call(entityDomain(entity), 'turn_on', entity, data),
    },
    press: {
        summary: 'Press a button entity, such as a desk preset or a wake-on-LAN button.',
        example: "ha('press', 'button.standing_desk_desk_m2')",
        run: ({ha, entity}) => ha.call(entityDomain(entity), 'press', entity),
    },
    climate_mode: {
        summary: 'Step a thermostat to the next of the modes it offers, such as off, auto, heat.',
        example: "ha('climate_mode', 'climate.office_radiator')",
        run: ({ha, entity}) => {
            const mode = nextClimateMode(ha, entity)
            if (mode === undefined) return
            ha.call('climate', 'set_hvac_mode', entity, {hvac_mode: mode})
            predict(ha, entity, {state: mode})
        },
    },
    play_media: {
        summary: 'Play a media id on a media player, such as a saved playlist.',
        example: "ha('play_media', 'media_player.office', { media_content_id: '...', media_content_type: 'playlist' })",
        run: ({ha, entity, data}) => ha.call('media_player', 'play_media', entity, data),
    },
    media_play_pause: {
        summary: 'Play or pause a media player, from the state it reports.',
        example: "ha('media_play_pause', 'media_player.office')",
        run: ({ha, entity}) => {
            const state = ha.entity(entity)?.state
            ha.call('media_player', 'media_play_pause', entity)
            if (state === 'playing' || state === 'paused') predict(ha, entity, {state: state === 'playing' ? 'paused' : 'playing'})
        },
    },
    media_next: {
        summary: 'Skip a media player to the next track.',
        example: "ha('media_next', 'media_player.office')",
        run: ({ha, entity}) => ha.call('media_player', 'media_next_track', entity),
    },
    media_previous: {
        summary: 'Send a media player back to the previous track.',
        example: "ha('media_previous', 'media_player.office')",
        run: ({ha, entity}) => ha.call('media_player', 'media_previous_track', entity),
    },
    media_shuffle: {
        summary: 'Toggle shuffle on a media player, from the shuffle state it reports.',
        example: "ha('media_shuffle', 'media_player.office')",
        run: ({ha, entity}) => {
            // shuffle_set only takes an absolute value.
            const shuffle = !isShuffled(ha, entity)
            ha.call('media_player', 'shuffle_set', entity, {shuffle})
            predict(ha, entity, {attributes: {shuffle}})
        },
    },
    media_repeat: {
        summary: 'Cycle a media player through off, all, and one, from the mode it reports.',
        example: "ha('media_repeat', 'media_player.office')",
        run: ({ha, entity}) => {
            const repeat = nextRepeat(ha, entity)
            ha.call('media_player', 'repeat_set', entity, {repeat})
            predict(ha, entity, {attributes: {repeat}})
        },
    },
    timer_start: {
        summary: 'Start an assistant timer on the satellite, the same one a spoken "set a timer" creates.',
        example: "ha('timer_start', 'assist_satellite.office_amp', { minutes: 5 })",
        run: ({ha, entity, data}) => ha.intent('HassStartTimer', data ?? {}, entity),
    },
    timer_cancel: {
        summary: 'Cancel the assistant timer running on the satellite.',
        example: "ha('timer_cancel', 'assist_satellite.office_amp')",
        run: ({ha, entity}) => ha.intent('HassCancelTimer', {}, entity),
    },
    timer_resume: {
        summary: 'Resume the assistant timer a voice command paused.',
        example: "ha('timer_resume', 'assist_satellite.office_amp')",
        run: ({ha, entity}) => ha.intent('HassUnpauseTimer', {}, entity),
    },
} as const satisfies Record<string, HaActionSpec>

export type HaActionName = keyof typeof HA_ACTIONS

export function isShuffled(ha: HomeAssistantService, entityId: string): boolean {
    return Boolean(ha.entity(entityId)?.attributes.shuffle)
}

const REPEAT_CYCLE = {off: 'all', all: 'one', one: 'off'} as const

export type RepeatMode = keyof typeof REPEAT_CYCLE

export function repeatMode(ha: HomeAssistantService, entityId: string): RepeatMode {
    const reported = ha.entity(entityId)?.attributes.repeat
    return reported === 'all' || reported === 'one' ? reported : 'off'
}

function nextRepeat(ha: HomeAssistantService, entityId: string): RepeatMode {
    return REPEAT_CYCLE[repeatMode(ha, entityId)]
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

const has = <T extends object>(table: T, key: string): key is Extract<keyof T, string> =>
    Object.hasOwn(table, key)

export const isVoiceAction = (command: string): command is VoiceActionName =>
    has(VOICE_ACTIONS, command)

export const isRouteAction = (command: string): command is RouteActionName =>
    has(ROUTE_ACTIONS, command)

export function runHaCommand(command: HaActionName, context: HaContext): void {
    HA_ACTIONS[command].run(context)
}

export function runVoiceCommand(command: string, context: VoiceContext): void {
    if (isVoiceAction(command)) VOICE_ACTIONS[command].run(context)
    else context.lva.send(command)
}

export function indicatorFor(action: Action | undefined): KeyIndicator | undefined {
    if (!action?.command) return undefined
    if (action.type === 'lva' && isVoiceAction(action.command)) {
        // `satisfies` kept the literal entry types; widen to read the optional field.
        return (VOICE_ACTIONS[action.command] as ActionSpec).indicator
    }
    if (action.type === 'audio') {
        if (action.source) {
            return isRouteAction(action.command) ? ROUTE_ACTIONS[action.command].indicator : undefined
        }
        return undefined
    }
    return undefined
}
