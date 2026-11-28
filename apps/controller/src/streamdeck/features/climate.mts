import {numericAttribute} from '../../home-assistant/entity.mjs'
import {haBinding} from '../bindings.mjs'
import {entityDial, formatTemperature} from '../dials/entity-dial.mjs'
import type {ControllerServices} from '../layout.mjs'
import {fraction} from '../dial.mjs'
import {EntityToggleTile} from '../tiles/entity-toggle-tile.mjs'
import {StatusTile, type TileStatus} from '../tiles/status-tile.mjs'
import type {HomeAssistantEntity} from '../../types.mjs'
import {back, type Feature, folder, row} from './feature.mjs'

const FAN_TURN_MILLISECONDS = 1200
const FAN_FRAME_MILLISECONDS = 80

// Room temperature in Celsius to a key colour, coldest first.
const TEMPERATURE_COLORS: ReadonlyArray<readonly [below: number, color: string]> = [
    [16, '#0d47a1'],
    [19, '#00695c'],
    [22, '#2e7d32'],
    [25, '#b25a00'],
    [Infinity, '#b71c1c'],
]

export function climate({ha, room}: Pick<ControllerServices, 'ha' | 'room'>): Feature | null {
    const {radiator, fan, blinds} = room
    if (!radiator && !fan && !blinds) return null
    const status = (): TileStatus => {
        if (!radiator) return {}
        const thermostat = ha.entity(radiator)
        const temperature = numericAttribute(thermostat, 'current_temperature')
        const target = numericAttribute(thermostat, 'temperature')
        const off = thermostat?.state === 'off'
        const heating = thermostat?.attributes.hvac_action === 'heating'
        return {
            headline: temperature === undefined ? '?' : formatTemperature(temperature),
            ...(thermostat === undefined ? {} : {detail: off || target === undefined ? 'Heating off' : `Set to ${formatTemperature(target)}`}),
            ...(heating ? {tone: 'active', icon: 'flame'} : {}),
            color: temperature === undefined ? undefined : temperatureColor(temperature),
        }
    }
    const reading = {icon: 'thermometer' as const, color: '#37474f', entities: radiator ? [radiator] : [], status}
    return {
        key: folder(ha, 'CLIMATE', reading),
        pages: [{
            name: 'CLIMATE',
            // Each toggle sits over the dial that turns the same device.
            grid: [
                row(back(), radiator ? new StatusTile(ha, {label: 'ROOM', ...reading}) : null),
                row(
                    radiator ? new EntityToggleTile(ha, {
                        label: 'HEAT',
                        entity: radiator,
                        icon: 'flame',
                        onColor: '#b25a00',
                        offColor: '#2a1a0d',
                        caption: (thermostat, on) => (on === undefined ? undefined : `HEAT ${heatMode(thermostat)}`),
                        press: haBinding(ha, 'climate_mode', radiator),
                    }) : null,
                    fan ? new EntityToggleTile(ha, {
                        label: 'FAN',
                        entity: fan,
                        icon: 'fan',
                        onColor: '#00695c',
                        offColor: '#0d2622',
                        level: (entity) => fraction(numericAttribute(entity, 'percentage'), 100),
                        spin: (entity, phase) => (phase / FAN_TURN_MILLISECONDS) * Math.max(0.25, (numericAttribute(entity, 'percentage') ?? 100) / 100),
                        animationMilliseconds: FAN_FRAME_MILLISECONDS,
                    }) : null,
                    blinds ? new EntityToggleTile(ha, {
                        label: 'BLINDS',
                        entity: blinds,
                        icon: 'blinds',
                        onColor: '#1e4d6b',
                        offColor: '#14222c',
                        level: (entity) => fraction(numericAttribute(entity, 'current_position'), 100),
                        caption: (_, on) => (on === undefined ? undefined : `BLINDS ${on ? 'OPEN' : 'CLOSED'}`),
                    }) : null,
                ),
            ],
            controls: [
                radiator ? entityDial(ha, 'HEAT', radiator, haBinding(ha, 'climate_mode', radiator).run) : null,
                fan ? entityDial(ha, 'FAN', fan) : null,
                blinds ? entityDial(ha, 'BLINDS', blinds) : null,
            ].filter((control) => control !== null),
        }],
    }
}

function heatMode(thermostat: HomeAssistantEntity | undefined): string {
    const mode = thermostat?.state ?? ''
    return mode === 'heat' ? 'ON' : mode.replace(/_/g, ' ').toUpperCase()
}

function temperatureColor(celsius: number): string | undefined {
    return TEMPERATURE_COLORS.find(([below]) => celsius < below)?.[1]
}
