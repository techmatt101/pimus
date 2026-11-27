import {numericAttribute} from '../../home-assistant/entity.mjs'
import {haBinding} from '../bindings.mjs'
import {entityDial, formatTemperature} from '../dials/entity-dial.mjs'
import type {ControllerServices} from '../layout.mjs'
import {StatusTile, type TileStatus} from '../tiles/status-tile.mjs'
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
            grid: [row(back(), radiator ? new StatusTile(ha, {label: 'ROOM', ...reading}) : null), row()],
            controls: [
                radiator ? entityDial(ha, 'HEAT', radiator, haBinding(ha, 'climate_mode', radiator).run) : null,
                fan ? entityDial(ha, 'FAN', fan) : null,
                blinds ? entityDial(ha, 'BLINDS', blinds) : null,
            ].filter((control) => control !== null),
        }],
    }
}

function temperatureColor(celsius: number): string | undefined {
    return TEMPERATURE_COLORS.find(([below]) => celsius < below)?.[1]
}
