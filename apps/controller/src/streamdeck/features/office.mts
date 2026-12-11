import {isEntityOn, numericAttribute, numericState} from '../../home-assistant/entity.mjs'
import {haBinding} from '../bindings.mjs'
import {fraction} from '../dial.mjs'
import {entityDial} from '../dials/entity-dial.mjs'
import type {ControllerServices} from '../layout.mjs'
import {DESK_AT_REST, DESK_MOVING_COLOR, DeskPresetTile} from '../tiles/desk-tile.mjs'
import {EntityToggleTile} from '../tiles/entity-toggle-tile.mjs'
import {type Glance, SummaryTile} from '../tiles/summary-tile.mjs'
import type {DeskConfig, HomeAssistantService} from '../../types.mjs'
import {temperatureColor} from './climate.mjs'
import {back, type Feature, row} from './feature.mjs'
import {lightTint} from './lights.mjs'

const FAN_TURN_MILLISECONDS = 1200
const RAISED_CENTIMETRES = 1

export function office(
    {ha, room}: Pick<ControllerServices, 'ha' | 'room'>,
    lights: Feature | null,
    climate: Feature | null,
): Feature | null {
    const {lights: light, radiator, desk, pc, fan, blinds} = room
    if (!lights && !climate && !desk && !pc && !fan && !blinds) return null
    const toggle = (entity: string | undefined, icon: Glance['icon'], tint: string) => entity
        ? (): Glance => ({icon, tint, on: isEntityOn(ha.entity(entity))})
        : null
    return {
        key: new SummaryTile(ha, {
            label: 'Office',
            page: 'OFFICE',
            color: '#1e4d6b',
            entities: [
                light, radiator, fan, pc?.tracker, blinds,
                ...(desk ? [desk.status, desk.height, ...desk.presets.map((preset) => preset.height)] : []),
            ].filter((entity): entity is string => entity !== undefined),
            glances: [
                light && lights ? () => {
                    const entity = ha.entity(light)
                    return {icon: 'bulb', on: isEntityOn(entity), tint: lightTint(entity) ?? '#ffd54f'}
                } : null,
                radiator && climate ? () => {
                    const thermostat = ha.entity(radiator)
                    const temperature = numericAttribute(thermostat, 'current_temperature')
                    return {
                        icon: 'thermometer',
                        text: temperature === undefined ? '?' : `${Math.round(temperature)}°`,
                        on: thermostat === undefined ? undefined : thermostat.attributes.hvac_action === 'heating',
                        tint: (temperature === undefined ? undefined : temperatureColor(temperature)) ?? '#b25a00',
                    }
                } : null,
                toggle(fan, 'fan', '#26c6da'),
                toggle(pc?.tracker, 'computer', '#7c8cff'),
                desk ? () => deskGlance(ha, desk) : null,
                blinds ? () => {
                    const open = isEntityOn(ha.entity(blinds))
                    return {icon: open ? 'blindsOpen' : 'blindsClosed', on: open, steady: true}
                } : null,
            ],
            background: () => (desk && deskMoving(ha, desk) ? DESK_MOVING_COLOR : undefined),
        }),
        pages: [{
            name: 'OFFICE',
            grid: [
                row(
                    back(),
                    lights?.key ?? null,
                    climate?.key ?? null,
                    fan ? new EntityToggleTile(ha, {
                        label: 'Fan',
                        entity: fan,
                        icon: 'fan',
                        onColor: '#00695c',
                        offColor: '#0d2622',
                        level: (entity) => fraction(numericAttribute(entity, 'percentage'), 100),
                        spin: (entity, phase) => (phase / FAN_TURN_MILLISECONDS) * Math.max(0.25, (numericAttribute(entity, 'percentage') ?? 100) / 100),
                    }) : null,
                ),
                row(
                    pc ? new EntityToggleTile(ha, {
                        label: 'PC',
                        entity: pc.tracker,
                        icon: 'computer',
                        onColor: '#283593',
                        offColor: '#151a30',
                        // A device tracker cannot be switched; the press sends the wake-on-LAN packet.
                        press: haBinding(ha, 'press', pc.wake),
                    }) : null,
                    ...(desk ? desk.presets.map((preset) => new DeskPresetTile(ha, desk, preset)) : [null, null]),
                    blinds ? new EntityToggleTile(ha, {
                        label: 'Blinds',
                        entity: blinds,
                        icon: {on: 'blindsOpen', off: 'blindsClosed'},
                        onColor: '#1e4d6b',
                        offColor: '#14222c',
                        level: (entity) => fraction(numericAttribute(entity, 'current_position'), 100),
                        caption: (_, on) => (on === undefined ? undefined : 'Blinds'),
                    }) : null,
                ),
            ],
            controls: [null, blinds ? entityDial(ha, 'BLINDS', blinds) : null, fan ? entityDial(ha, 'FAN', fan) : null],
        }, ...(lights?.pages ?? []), ...(climate?.pages ?? [])],
    }
}

function deskMoving(ha: HomeAssistantService, desk: DeskConfig): boolean {
    const status = ha.entity(desk.status)?.state.toLowerCase()
    return status !== undefined && !DESK_AT_REST.has(status)
}

function deskGlance(ha: HomeAssistantService, desk: DeskConfig): Glance {
    if (deskMoving(ha, desk)) return {icon: 'desk', on: true, tint: '#ffb74d'}
    const height = numericState(ha.entity(desk.height))
    const lowest = Math.min(...desk.presets.map((preset) => numericState(ha.entity(preset.height)) ?? Infinity))
    if (height === undefined || !Number.isFinite(lowest)) return {icon: 'desk', on: undefined}
    return {icon: 'desk', on: height > lowest + RAISED_CENTIMETRES, tint: '#42a5f5'}
}
