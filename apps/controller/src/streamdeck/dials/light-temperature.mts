import {isEntityOn, numericAttribute} from '../../home-assistant/entity.mjs'
import {kelvinColor} from '../color.mjs'
import type {Dial} from '../dial.mjs'
import {EntityLevel, type LevelDomain} from './entity-level.mjs'
import type {HomeAssistantEntity, HomeAssistantService} from '../../types.mjs'

const KELVIN_STEP = 250

function kelvinRange(light: HomeAssistantEntity | undefined): { warmest: number; span: number } {
    const warmest = numericAttribute(light, 'min_color_temp_kelvin') ?? 2000
    const coolest = numericAttribute(light, 'max_color_temp_kelvin') ?? 6500
    return {warmest, span: Math.max(1, coolest - warmest)}
}

const kelvinAt = (level: number, light: HomeAssistantEntity): number => {
    const {warmest, span} = kelvinRange(light)
    return Math.round((warmest + level * span) / 50) * 50
}

const TEMPERATURE: LevelDomain = {
    read: (light) => {
        const kelvin = numericAttribute(light, 'color_temp_kelvin')
        if (kelvin === undefined) return undefined
        const {warmest, span} = kelvinRange(light)
        return Math.max(0, Math.min(1, (kelvin - warmest) / span))
    },
    step: (light) => KELVIN_STEP / kelvinRange(light).span,
    optimistic: (level, light) => ({
        state: 'on',
        attributes: {color_mode: 'color_temp', color_temp_kelvin: kelvinAt(level, light)},
    }),
    apply: (ha, entity, level, light) => ha.call('light', 'turn_on', entity, {color_temp_kelvin: kelvinAt(level, light)}),
}

/** A light's colour temperature on a knob: warm at the left of its range, cool at the right. */
export function lightTemperatureDial(ha: HomeAssistantService, label: string, entity: string): Dial {
    const control = new EntityLevel(ha, entity, TEMPERATURE)
    return {
        label,
        left: () => control.step(-1),
        right: () => control.step(1),
        levelColor: () => {
            const kelvin = numericAttribute(ha.entity(entity), 'color_temp_kelvin')
            return kelvin === undefined ? undefined : kelvinColor(kelvin)
        },
        detail: () => {
            const light = ha.entity(entity)
            const on = isEntityOn(light)
            if (on === undefined) return '--'
            const kelvin = numericAttribute(light, 'color_temp_kelvin')
            if (!on) return 'OFF'
            return kelvin === undefined ? 'COLOUR' : `${Math.round(kelvin)} K`
        },
        level: () => control.level(),
        attach: (changed) => ha.watch([entity], changed),
    }
}
