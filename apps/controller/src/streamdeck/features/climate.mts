import {numericAttribute} from '../../home-assistant/entity.mjs'
import {haBinding} from '../bindings.mjs'
import {entityDial, formatTemperature} from '../dials/entity-dial.mjs'
import type {ControllerServices} from '../layout.mjs'
import {EntityToggleTile, type Steps} from '../tiles/entity-toggle-tile.mjs'
import {StatusTile, type TileStatus} from '../tiles/status-tile.mjs'
import type {HomeAssistantEntity} from '../../types.mjs'
import {back, type Feature, folder, row} from './feature.mjs'

// Room temperature in Celsius to a key colour, coldest first.
const TEMPERATURE_COLORS: ReadonlyArray<readonly [below: number, color: string]> = [
    [16, '#0d47a1'],
    [19, '#00695c'],
    [22, '#2e7d32'],
    [25, '#b25a00'],
    [Infinity, '#b71c1c'],
]

export function climate({ha, room}: Pick<ControllerServices, 'ha' | 'room'>): Feature | null {
    const {radiator} = room
    if (!radiator) return null
    const status = (): TileStatus => {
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
    const reading = {icon: 'thermometer' as const, color: '#37474f', entities: [radiator], status}
    return {
        key: folder(ha, 'CLIMATE', reading),
        pages: [{
            name: 'CLIMATE',
            grid: [
                row(back('OFFICE'), new StatusTile(ha, {label: 'Room', ...reading})),
                row(new EntityToggleTile(ha, {
                    label: 'Mode',
                    entity: radiator,
                    icon: 'flame',
                    onColor: '#b25a00',
                    offColor: '#2a1a0d',
                    steps: modeSteps,
                    caption: (_, on) => (on === undefined ? undefined : 'Mode'),
                    press: haBinding(ha, 'climate_mode', radiator),
                })),
            ],
            controls: [entityDial(ha, 'HEAT', radiator, haBinding(ha, 'climate_mode', radiator).run)],
        }],
    }
}

function modeSteps(thermostat: HomeAssistantEntity | undefined): Steps | undefined {
    const offered = thermostat?.attributes.hvac_modes
    if (!thermostat || !Array.isArray(offered)) return undefined
    const current = offered.indexOf(thermostat.state)
    return current < 0 ? undefined : {count: offered.length, current}
}

export function temperatureColor(celsius: number): string | undefined {
    return TEMPERATURE_COLORS.find(([below]) => celsius < below)?.[1]
}
