import {panelBinding, routeBinding, voiceBinding, wifiBinding} from '../bindings.mjs'
import {AUDIO_WAITING, type Dial} from '../dial.mjs'
import {BrightnessDial} from '../dials/brightness-dial.mjs'
import {LevelDial} from '../dials/level-dial.mjs'
import type {ControllerServices} from '../layout.mjs'
import {AMP_CEILING_FLOOR} from '../../types.mjs'
import {back, type Feature, folder, key, row} from './feature.mjs'

export function system(
    {ha, model, lva, audio, power, brightness, wifi}: Pick<ControllerServices, 'ha' | 'model' | 'lva' | 'audio' | 'power' | 'brightness' | 'wifi'>,
): Feature {
    const audioLevel = (read: () => number | undefined) => () => (model.audio.connected ? read() : undefined)
    const audioUnknown = (): string => (model.audio.connected ? '?' : AUDIO_WAITING)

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
        key: folder(ha, 'SYSTEM', {icon: 'settings', color: '#37474f'}),
        pages: [
            {
                name: 'SYSTEM',
                grid: [
                    row(
                        back(),
                        key(model, 'Mic', '#263238', voiceBinding(lva, model, 'mic_mute'), {on: 'micOff', off: 'mic'}),
                        key(model, 'Aux', '#200a3e', routeBinding(audio, 'aux'), 'cable'),
                        key(model, 'USB', '#0a2048', routeBinding(audio, 'usb'), 'usb'),
                    ),
                    row(
                        wifi ? key(model, 'Wi-Fi', '#263238', wifiBinding(wifi), 'wifi') : null,
                        null,
                        folder(ha, 'TRIM', {icon: 'sliders', color: '#311b92'}),
                        folder(ha, 'POWER', {icon: 'power', color: '#4e342e'}),
                    ),
                ],
                controls: [
                    new BrightnessDial('SCREEN', model, brightness),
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
            {
                name: 'POWER',
                grid: [
                    row(
                        back('SYSTEM'),
                        key(model, 'Sleep', '#263238', panelBinding(power, 'sleep'), 'moon'),
                        key(model, 'Reboot', '#4e342e', panelBinding(power, 'reboot'), 'restart'),
                        key(model, 'Shut down', '#7f0000', panelBinding(power, 'shutdown'), 'power'),
                    ),
                    row(),
                ],
            },
            {name: 'TRIM', grid: [row(back('SYSTEM')), row()], controls: [trim(0), trim(1), trim(2)]},
        ],
    }
}
