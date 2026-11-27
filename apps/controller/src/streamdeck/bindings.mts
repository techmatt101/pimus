import {
    type HaActionName,
    PANEL_ACTIONS,
    type PanelActionName,
    type RouteActionName,
    runHaCommand,
    runVoiceCommand,
    type VolumeActionName,
} from '../actions/catalog.mjs'
import type {PlayerChoice} from './player-choice.mjs'
import type {ControlModel} from '../state.mjs'
import type {Action, AudioControls, HomeAssistantService, LvaSender, PowerControls} from '../types.mjs'

export interface Binding {
    action: Action

    run(): unknown
}

export function haBinding(
    ha: HomeAssistantService,
    command: HaActionName,
    entity: string,
    data?: Record<string, unknown>,
): Binding {
    return {
        action: {type: 'ha', command, entity, ...(data ? {data} : {})},
        run: () => runHaCommand(command, {ha, entity, data}),
    }
}

// Built per run rather than once, so it always acts on the player chosen at that moment.
export function playerBinding(
    ha: HomeAssistantService,
    command: HaActionName,
    player: PlayerChoice,
    data?: Record<string, unknown>,
): Binding {
    return {
        get action(): Action {
            return {type: 'ha', command, entity: player.entity, ...(data ? {data} : {})}
        },
        run: () => runHaCommand(command, {ha, entity: player.entity, data}),
    }
}

export function voiceBinding(lva: LvaSender, model: ControlModel, command: string): Binding {
    return {
        action: {type: 'lva', command},
        run: () => runVoiceCommand(command, {state: model.state, lva}),
    }
}

export function volumeBinding(audio: AudioControls, command: VolumeActionName): Binding {
    return {
        action: {type: 'audio', command},
        run: () => audio.setVolume(command),
    }
}

export function routeBinding(audio: AudioControls, source: string, command: RouteActionName): Binding {
    return {
        action: {type: 'audio', source, command},
        run: () => audio.setSourceState(source, command),
    }
}

export function panelBinding(power: PowerControls, command: PanelActionName): Binding {
    return {
        action: {type: 'panel', command},
        run: () => PANEL_ACTIONS[command].run({power}),
    }
}
