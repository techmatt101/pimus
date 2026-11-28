import {isEntityOn} from '../../home-assistant/entity.mjs'
import {haBinding, stripBinding} from '../bindings.mjs'
import type {ControllerServices} from '../layout.mjs'
import {DESK_AT_REST, DESK_MOVING_COLOR, DeskPresetTile} from '../tiles/desk-tile.mjs'
import {EntityToggleTile} from '../tiles/entity-toggle-tile.mjs'
import {back, type Feature, folder, key, row} from './feature.mjs'

export function houseFolder(
    {ha, model, room, house: shared, notifications}: Pick<ControllerServices, 'ha' | 'model' | 'room' | 'house' | 'notifications'>,
): Feature | null {
    const {desk, pc} = room
    const camera = notifications ? shared.door_camera : undefined
    if (!desk && !pc && !camera) return null
    return {
        key: folder(ha, 'HOUSE', {
            label: 'HOME',
            icon: 'home',
            color: '#1e4d6b',
            entities: [...(desk ? [desk.status] : []), ...(pc ? [pc.tracker] : [])],
            status: () => {
                const status = desk ? ha.entity(desk.status)?.state.toLowerCase() : undefined
                const on = pc ? isEntityOn(ha.entity(pc.tracker)) : undefined
                const moving = status !== undefined && !DESK_AT_REST.has(status)
                return {
                    ...(on === undefined ? {} : {detail: on ? 'PC on' : 'PC off'}),
                    ...(moving ? {tone: 'active', color: DESK_MOVING_COLOR, detail: 'Moving'} : {}),
                }
            },
        }),
        pages: [{
            name: 'HOUSE',
            grid: [
                row(
                    back(),
                    ...(desk ? desk.presets.map((preset) => new DeskPresetTile(ha, desk, preset)) : [null, null]),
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
                row(
                    camera && notifications
                        ? key(model, 'DOOR', '#3e2723', stripBinding(notifications, 'show_camera', camera), 'cctv')
                        : null,
                ),
            ],
        }],
    }
}
