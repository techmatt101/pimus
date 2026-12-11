import {isEntityOn, numericAttribute} from '../../home-assistant/entity.mjs'
import {haBinding} from '../bindings.mjs'
import {hexColor, kelvinColor, shade} from '../color.mjs'
import {entityDial} from '../dials/entity-dial.mjs'
import {lightTemperatureDial} from '../dials/light-temperature.mjs'
import type {ControllerServices} from '../layout.mjs'
import type {HomeAssistantEntity} from '../../types.mjs'
import {back, type Feature, folder, key, row, sentence} from './feature.mjs'

const LIGHT_SHADE = 0.6

export function lights({ha, model, room}: Pick<ControllerServices, 'ha' | 'model' | 'room'>): Feature | null {
    const {lights: light, scenes = []} = room
    if (!light && scenes.length === 0) return null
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
                row(back('OFFICE')),
                row(...scenes.map((scene) => key(model, scene.label, scene.color ?? '#5d4037', haBinding(ha, 'activate', scene.entity), 'bulb'))),
            ],
            controls: [
                light ? entityDial(ha, 'BRIGHTNESS', light) : null,
                light ? lightTemperatureDial(ha, 'TEMPERATURE', light) : null,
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

// Darkened so white text stays readable.
function lightColor(light: HomeAssistantEntity | undefined): string | undefined {
    const color = lightTint(light)
    return color === undefined ? undefined : shade(color, LIGHT_SHADE)
}

// Its colour temperature's, or the colour it is set to.
export function lightTint(light: HomeAssistantEntity | undefined): string | undefined {
    const kelvin = numericAttribute(light, 'color_temp_kelvin')
    const rgb = light?.attributes.rgb_color
    return light?.attributes.color_mode === 'color_temp' && kelvin !== undefined
        ? kelvinColor(kelvin)
        : Array.isArray(rgb) && rgb.length === 3 ? hexColor(rgb.map(Number)) : undefined
}
