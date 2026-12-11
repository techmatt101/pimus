import {isEntityOn, numericAttribute, numericState} from '../../home-assistant/entity.mjs'
import {haBinding} from '../bindings.mjs'
import type {IconName} from '../icon-set.mjs'
import type {ControllerServices} from '../layout.mjs'
import type {Tile} from '../tile.mjs'
import {DESK_AT_REST, DESK_MOVING_COLOR, DeskPresetTile, isAtPreset} from '../tiles/desk-tile.mjs'
import {EntityToggleTile} from '../tiles/entity-toggle-tile.mjs'
import {PresetTile} from '../tiles/preset-tile.mjs'
import {type Glance, SummaryTile} from '../tiles/summary-tile.mjs'
import type {DeskConfig, HomeAssistantEntity, HomeAssistantService} from '../../types.mjs'
import {temperatureColor} from './climate.mjs'
import {back, type Feature, folder, type Page, row} from './feature.mjs'
import {lightTint} from './lights.mjs'

const RAISED_CENTIMETRES = 1
const FAN_STEP = 20
const FAN_SPEEDS = [1, 2, 3, 4, 5]
const BLIND_POSITIONS = [0, 50, 100]
const BLINDS_TOLERANCE = 5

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
                    const entity = ha.entity(blinds)
                    return {icon: blindsIcon(entity), on: isEntityOn(entity), steady: true}
                } : null,
            ],
            background: () => (desk && deskMoving(ha, desk) ? DESK_MOVING_COLOR : undefined),
        }),
        pages: [{
            name: 'OFFICE',
            grid: [
                row(back(), lights?.key ?? null, climate?.key ?? null, fan ? fanFolder(ha, fan) : null),
                row(
                    pc ? new EntityToggleTile(ha, {
                        label: 'PC',
                        entity: pc.tracker,
                        icon: 'computer',
                        onColor: '#283593',
                        offColor: '#151a30',
                        glow: '#8c9eff',
                        caption: (_, on) => (on === undefined ? undefined : 'PC'),
                        // A device tracker cannot be switched; the press sends the wake-on-LAN packet.
                        press: haBinding(ha, 'press', pc.wake),
                    }) : null,
                    desk ? deskFolder(ha, desk) : null,
                    blinds ? blindsFolder(ha, blinds) : null,
                ),
            ],
        },
        ...(desk ? [{
            name: 'DESK',
            grid: [row(back('OFFICE')), row(...desk.presets.map((preset) => new DeskPresetTile(ha, desk, preset)))],
        } satisfies Page] : []),
        ...(fan ? [{
            name: 'FAN',
            grid: [
                row(back('OFFICE'), ...FAN_SPEEDS.slice(0, 3).map((speed) => fanPreset(ha, fan, speed))),
                row(...FAN_SPEEDS.slice(3).map((speed) => fanPreset(ha, fan, speed)), fanPreset(ha, fan, 0)),
            ],
        } satisfies Page] : []),
        ...(blinds ? [{
            name: 'BLINDS',
            grid: [row(back('OFFICE')), row(...BLIND_POSITIONS.map((position) => blindsPreset(ha, blinds, position)))],
        } satisfies Page] : []),
        ...(lights?.pages ?? []), ...(climate?.pages ?? [])],
    }
}

function deskFolder(ha: HomeAssistantService, desk: DeskConfig): Tile {
    return folder(ha, 'DESK', {
        icon: 'desk',
        color: '#1e4d6b',
        entities: [desk.status, desk.height, ...desk.presets.map((preset) => preset.height)],
        status: () => {
            if (deskMoving(ha, desk)) return {tone: 'active', color: DESK_MOVING_COLOR, detail: 'Moving'}
            const height = numericState(ha.entity(desk.height))
            if (height === undefined) return {headline: '?'}
            const preset = desk.presets.find((candidate) => isAtPreset(height, numericState(ha.entity(candidate.height))))
            return {headline: `${Math.round(height)} cm`, ...(preset ? {detail: preset.label} : {})}
        },
    })
}

function fanFolder(ha: HomeAssistantService, fan: string): Tile {
    return folder(ha, 'FAN', {
        icon: 'fan',
        color: '#00695c',
        entities: [fan],
        status: () => {
            const entity = ha.entity(fan)
            const on = isEntityOn(entity)
            if (on === undefined) return {headline: '?'}
            if (!on) return {headline: 'OFF', tone: 'off'}
            const speed = fanSpeed(entity)
            return {headline: speed === undefined ? 'ON' : `${speed}`, detail: speed === undefined ? undefined : `Speed ${speed} of ${FAN_SPEEDS.length}`, tone: 'active'}
        },
    })
}

function blindsFolder(ha: HomeAssistantService, blinds: string): Tile {
    return folder(ha, 'BLINDS', {
        icon: 'blindsClosed',
        color: '#1e4d6b',
        entities: [blinds],
        status: () => {
            const entity = ha.entity(blinds)
            const position = numericAttribute(entity, 'current_position')
            const open = isEntityOn(entity)
            if (open === undefined) return {headline: '?'}
            return {
                icon: blindsIcon(entity),
                headline: position === undefined ? (open ? 'Open' : 'Closed') : `${Math.round(position)}%`,
                tone: open ? 'active' : 'off',
            }
        },
    })
}

function blindsIcon(entity: HomeAssistantEntity | undefined): IconName {
    const position = numericAttribute(entity, 'current_position')
    if (position === undefined) return isEntityOn(entity) ? 'blindsOpen' : 'blindsClosed'
    return position <= BLINDS_TOLERANCE ? 'blindsClosed' : position >= 100 - BLINDS_TOLERANCE ? 'blindsOpen' : 'blinds'
}

function fanSpeed(entity: HomeAssistantEntity | undefined): number | undefined {
    const percentage = numericAttribute(entity, 'percentage')
    if (percentage === undefined || percentage <= 0) return undefined
    return Math.max(1, Math.min(FAN_SPEEDS.length, Math.round(percentage / FAN_STEP)))
}

function fanPreset(ha: HomeAssistantService, fan: string, speed: number): Tile {
    return new PresetTile(ha, {
        label: speed === 0 ? 'Off' : `Speed ${speed}`,
        entity: fan,
        icon: 'fan',
        reading: speed === 0 ? 'Off' : `${speed * FAN_STEP}%`,
        binding: haBinding(ha, 'fan_speed', fan, {percentage: speed * FAN_STEP}),
        isCurrent: (entity) => {
            const on = isEntityOn(entity)
            if (on === undefined) return undefined
            return speed === 0 ? !on : on && fanSpeed(entity) === speed
        },
        color: '#00695c',
    })
}

function blindsPreset(ha: HomeAssistantService, blinds: string, position: number): Tile {
    return new PresetTile(ha, {
        label: position === 0 ? 'Closed' : position === 100 ? 'Open' : 'Half',
        entity: blinds,
        icon: position === 0 ? 'blindsClosed' : position === 100 ? 'blindsOpen' : 'blinds',
        reading: `${position}%`,
        binding: haBinding(ha, 'cover_position', blinds, {position}),
        isCurrent: (entity) => {
            const current = numericAttribute(entity, 'current_position')
            return current === undefined ? undefined : Math.abs(current - position) <= BLINDS_TOLERANCE
        },
    })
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
