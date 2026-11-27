import {panelBinding, routeBinding, voiceBinding} from '../bindings.mjs'
import {AUDIO_WAITING, AUDIO_WAITING_CAPTION, type Dial} from '../dial.mjs'
import {BrightnessDial} from '../dials/brightness-dial.mjs'
import {LevelDial} from '../dials/level-dial.mjs'
import type {ControllerServices} from '../layout.mjs'
import {AMP_CEILING_FLOOR} from '../../types.mjs'
import {back, type Feature, folder, key, row} from './feature.mjs'

export function system(
    {ha, model, lva, audio, power, brightness}: Pick<ControllerServices, 'ha' | 'model' | 'lva' | 'audio' | 'power' | 'brightness'>,
): Feature {
    const audioLevel = (read: () => number | undefined) => () => (model.audio.connected ? read() : undefined)
    const audioUnknown = (): string => (model.audio.connected ? '?' : AUDIO_WAITING)
    const musicLevel = (): string => {
        const {connected, musicVolume, volMuted} = model.audio
        if (!connected) return AUDIO_WAITING_CAPTION
        if (volMuted === true) return 'MUTED'
        return musicVolume === undefined ? '?' : `${musicVolume}%`
    }

    // Each source's share of the music level, in the order the audio manager
    // lists them, so a unit offers exactly the sources it has.
    const trim = (index: number): Dial => {
        const source = (): string | undefined => Object.keys(model.audio.sources)[index]
        return new LevelDial(() => source()?.toUpperCase() ?? '', {
            read: audioLevel(() => {
                const name = source()
                return name === undefined ? undefined : model.audio.sources[name]?.trim
            }),
            apply: (percent) => {
                const name = source()
                if (name !== undefined) audio.setSourceTrim(name, percent)
            },
            unknown: audioUnknown,
            available: () => source() !== undefined,
        })
    }

    return {
        key: folder(ha, 'SYSTEM', {
            icon: 'settings',
            color: '#37474f',
            status: () => ({
                detail: model.state.micMuted ? 'Mic muted' : `Screen ${model.state.brightness}%`,
                level: model.state.brightness / 100,
                tone: model.state.micMuted ? 'off' : undefined,
            }),
        }),
        pages: [
            {
                name: 'SYSTEM',
                grid: [
                    row(
                        back(),
                        folder(ha, 'LEVELS', {
                            icon: 'volume',
                            color: '#004d40',
                            status: () => {
                                const {connected, musicVolume, voiceVolume, volMuted} = model.audio
                                const muted = connected && volMuted === true
                                return {
                                    headline: musicLevel(),
                                    ...(connected && voiceVolume !== undefined ? {detail: `Voice ${voiceVolume}%`} : {}),
                                    ...(muted ? {tone: 'off', icon: 'volumeMute'} : {}),
                                    ...(connected && musicVolume !== undefined ? {level: muted ? 0 : musicVolume / 100} : {}),
                                }
                            },
                        }),
                        folder(ha, 'TRIM', {icon: 'playlist', color: '#311b92'}),
                        key(model, 'MIC', '#263238', voiceBinding(lva, model, 'mic_mute'), {on: 'micOff', off: 'mic'}),
                    ),
                    row(
                        key(model, 'AUX', '#4a148c', routeBinding(audio, 'aux'), 'cable'),
                        key(model, 'USB', '#0d47a1', routeBinding(audio, 'usb'), 'usb'),
                        null,
                        folder(ha, 'POWER', {icon: 'power', color: '#4e342e'}),
                    ),
                ],
                controls: [new BrightnessDial('SCREEN', model, brightness)],
            },
            {
                name: 'POWER',
                grid: [
                    row(
                        back('SYSTEM'),
                        key(model, 'SLEEP', '#263238', panelBinding(power, 'sleep'), 'moon'),
                        key(model, 'REBOOT', '#4e342e', panelBinding(power, 'reboot'), 'restart'),
                        key(model, 'SHUTDOWN', '#7f0000', panelBinding(power, 'shutdown'), 'power'),
                    ),
                    row(),
                ],
            },
            {
                name: 'LEVELS',
                grid: [row(back('SYSTEM')), row()],
                controls: [
                    new LevelDial('VOICE', {
                        read: audioLevel(() => model.audio.voiceVolume),
                        apply: (percent) => audio.setVoiceVolume(percent),
                        unknown: audioUnknown,
                    }),
                    new LevelDial('AMP CEILING', {
                        read: audioLevel(() => model.audio.ampCeiling),
                        apply: (percent) => audio.setAmpCeiling(percent),
                        unknown: audioUnknown,
                    }, {floor: AMP_CEILING_FLOOR}),
                ],
            },
            {name: 'TRIM', grid: [row(back('SYSTEM')), row()], controls: [trim(0), trim(1), trim(2)]},
        ],
    }
}
