import {isEntityOn, numericState} from '../../home-assistant/entity.mjs'
import {haBinding} from '../bindings.mjs'
import type {ControllerServices} from '../layout.mjs'
import {DESK_AT_REST, DESK_MOVING_COLOR, DeskPresetTile, isAtPreset} from '../tiles/desk-tile.mjs'
import {EntityToggleTile} from '../tiles/entity-toggle-tile.mjs'
import {back, type Feature, folder, row} from './feature.mjs'

export function desk({ha, room}: Pick<ControllerServices, 'ha' | 'room'>): Feature | null {
    const {desk: device, pc} = room
    if (!device && !pc) return null
    return {
        key: folder(ha, 'DESK', {
            icon: 'desk',
            color: '#1e4d6b',
            entities: [
                ...(device ? [device.height, device.status, ...device.presets.map((preset) => preset.height)] : []),
                ...(pc ? [pc.tracker] : []),
            ],
            status: () => {
                const height = device ? numericState(ha.entity(device.height)) : undefined
                const status = device ? ha.entity(device.status)?.state.toLowerCase() : undefined
                const on = pc ? isEntityOn(ha.entity(pc.tracker)) : undefined
                const moving = status !== undefined && !DESK_AT_REST.has(status)
                const reading = height === undefined ? '?' : `${Math.round(height)} cm`
                const preset = moving
                    ? undefined
                    : device?.presets.find(({height: stored}) => isAtPreset(height, numericState(ha.entity(stored))))
                return {
                    ...(device ? {headline: preset?.label ?? reading} : {}),
                    ...(on === undefined ? {} : {detail: on ? 'PC on' : 'PC off'}),
                    ...(moving ? {tone: 'active', color: DESK_MOVING_COLOR, detail: 'Moving'} : {}),
                }
            },
        }),
        pages: [{
            name: 'DESK',
            grid: [
                row(
                    back(),
                    ...(device ? device.presets.map((preset) => new DeskPresetTile(ha, device, preset)) : []),
                    pc ? new EntityToggleTile(ha, {
                        label: 'PC',
                        entity: pc.tracker,
                        icon: 'computer',
                        onColor: '#283593',
                        offColor: '#151a30',
                        // A device tracker cannot be switched; the press sends the wake-on-LAN packet.
                        press: haBinding(ha, 'press', pc.wake),
                    }) : null,
                ),
                row(),
            ],
        }],
    }
}
