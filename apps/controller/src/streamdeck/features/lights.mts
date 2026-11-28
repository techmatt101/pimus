import {isEntityOn, numericAttribute} from '../../home-assistant/entity.mjs'
import {haBinding} from '../bindings.mjs'
import {hexColor, kelvinColor, shade} from '../color.mjs'
import {fraction} from '../dial.mjs'
import {entityDial} from '../dials/entity-dial.mjs'
import {lightTemperatureDial} from '../dials/light-temperature.mjs'
import type {ControllerServices} from '../layout.mjs'
import {EntityToggleTile} from '../tiles/entity-toggle-tile.mjs'
import type {HomeAssistantEntity} from '../../types.mjs'
import {back, type Feature, folder, key, row} from './feature.mjs'

const LIGHT_SHADE = 0.6

export function lights({ha, model, room}: Pick<ControllerServices, 'ha' | 'model' | 'room'>): Feature | null {
    const {lights: light, scenes = [], blinds} = room
    if (!light && scenes.length === 0 && !blinds) return null
    const lastScene = (): string | undefined => {
        let latest = Number.NEGATIVE_INFINITY
        let label: string | undefined
        for (const scene of scenes) {
            const activated = Date.parse(ha.entity(scene.entity)?.state ?? '')
            if (activated > latest) {
                latest = activated
                label = scene.label
            }
        }
        return label
    }
    return {
        key: folder(ha, 'LIGHTS', {
            icon: 'bulb',
            color: '#8a6a00',
            entities: [...(light ? [light] : []), ...scenes.map((scene) => scene.entity)],
            status: () => {
                const scene = lastScene()
                const sceneLine = scene ? `Scene ${sentence(scene)}` : undefined
                if (!light) return {detail: sceneLine}
                const entity = ha.entity(light)
                const on = isEntityOn(entity)
                const kelvin = on ? numericAttribute(entity, 'color_temp_kelvin') : undefined
                return {
                    headline: lightsReading(entity, on),
                    detail: kelvin !== undefined ? `${Math.round(kelvin)} K` : sceneLine,
                    ...(on === undefined ? {} : {tone: on ? 'active' : 'off', level: on ? (numericAttribute(entity, 'brightness') ?? 255) / 255 : 0}),
                    color: on ? lightColor(entity) : undefined,
                }
            },
        }),
        pages: [{
            name: 'LIGHTS',
            grid: [
                row(back(), ...scenes.map((scene) => key(model, scene.label, scene.color ?? '#5d4037', haBinding(ha, 'activate', scene.entity), 'bulb'))),
                // Over the third dial, which turns the same blinds.
                row(null, null, blinds ? new EntityToggleTile(ha, {
                    label: 'BLINDS',
                    entity: blinds,
                    icon: 'blinds',
                    onColor: '#1e4d6b',
                    offColor: '#14222c',
                    level: (entity) => fraction(numericAttribute(entity, 'current_position'), 100),
                    caption: (_, on) => (on === undefined ? undefined : `BLINDS ${on ? 'OPEN' : 'CLOSED'}`),
                }) : null),
            ],
            controls: [
                light ? entityDial(ha, 'BRIGHTNESS', light) : null,
                light ? lightTemperatureDial(ha, 'TEMPERATURE', light) : null,
                blinds ? entityDial(ha, 'BLINDS', blinds) : null,
            ],
        }],
    }
}

function lightsReading(entity: HomeAssistantEntity | undefined, on: boolean | undefined): string {
    if (on === undefined) return '?'
    if (!on) return 'OFF'
    const brightness = numericAttribute(entity, 'brightness')
    if (brightness === undefined) return 'ON'
    const percentage = Math.round((brightness / 255) * 100)
    return percentage > 0 && percentage < 100 ? `${percentage}%` : 'ON'
}

function sentence(word: string): string {
    return word.charAt(0) + word.slice(1).toLowerCase()
}

// The light's own colour, darkened so white text stays readable: its colour
// temperature's, or the colour it is set to.
function lightColor(light: HomeAssistantEntity | undefined): string | undefined {
    const kelvin = numericAttribute(light, 'color_temp_kelvin')
    const rgb = light?.attributes.rgb_color
    const color = light?.attributes.color_mode === 'color_temp' && kelvin !== undefined
        ? kelvinColor(kelvin)
        : Array.isArray(rgb) && rgb.length === 3 ? hexColor(rgb.map(Number)) : undefined
    return color === undefined ? undefined : shade(color, LIGHT_SHADE)
}
