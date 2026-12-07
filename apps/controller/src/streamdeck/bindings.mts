import {
    type HaActionName,
    type KeyIndicator,
    PANEL_ACTIONS,
    type PanelActionName,
    routeIndicator,
    runHaCommand,
    runVoiceCommand,
    cameraIndicator,
    STRIP_ACTIONS,
    type StripActionName,
    VOICE_ACTIONS,
    type VoiceActionName,
    type VolumeActionName,
    WIFI_ACTION,
} from '../actions/catalog.mjs'
import type {PlayerChoice} from './player-choice.mjs'
import type {TrackChange} from './track-change.mjs'
import type {ControlModel} from '../state.mjs'
import type {AudioControls, CameraConfig, CameraView, HomeAssistantService, LvaSender, PowerControls, WifiControls} from '../types.mjs'

export interface Binding {
    run(): unknown

    refresh?(): void

    indicator?: KeyIndicator
    /** The audio route the indicator reads. */
    source?: string
}

export function haBinding(
    ha: HomeAssistantService,
    command: HaActionName,
    entity: string,
    data?: Record<string, unknown>,
): Binding {
    return {run: () => runHaCommand(command, {ha, entity, data})}
}

// Reads the player per run, so it always acts on the one chosen at that moment.
export function playerBinding(
    ha: HomeAssistantService,
    command: HaActionName,
    player: PlayerChoice,
    data?: Record<string, unknown>,
): Binding {
    return {run: () => runHaCommand(command, {ha, entity: player.entity, data})}
}

export function trackBinding(
    ha: HomeAssistantService,
    command: HaActionName,
    player: PlayerChoice,
    tracks: TrackChange,
    data?: Record<string, unknown>,
): Binding {
    const change = playerBinding(ha, command, player, data)
    return {
        run: () => {
            tracks.begin(player.entity)
            return change.run()
        },
    }
}

export function voiceBinding(lva: LvaSender, model: ControlModel, command: VoiceActionName): Binding {
    return {
        run: () => runVoiceCommand(command, {state: model.state, lva}),
        indicator: VOICE_ACTIONS[command].indicator,
    }
}

export function volumeBinding(audio: AudioControls, command: VolumeActionName): Binding {
    return {run: () => audio.setVolume(command)}
}

export function routeBinding(audio: AudioControls, source: string): Binding {
    return {
        run: () => audio.setSourceState(source, 'toggle'),
        indicator: routeIndicator,
        source,
    }
}

export function panelBinding(power: PowerControls, command: PanelActionName): Binding {
    return {run: () => PANEL_ACTIONS[command]({power})}
}

export function wifiBinding(wifi: WifiControls): Binding {
    return {
        run: () => WIFI_ACTION.run(wifi),
        refresh: () => wifi.refresh(),
        indicator: WIFI_ACTION.indicator(wifi),
    }
}

export function stripBinding(view: CameraView, command: StripActionName, camera: CameraConfig): Binding {
    return {run: () => STRIP_ACTIONS[command]({view, camera}), indicator: cameraIndicator(view, camera)}
}
