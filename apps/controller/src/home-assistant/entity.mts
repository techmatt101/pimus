import type {HomeAssistantEntity} from '../types.mjs'

const ON_STATES = new Set(['on', 'open', 'opening', 'playing', 'active', 'home', 'heat', 'cool', 'auto', 'heat_cool'])
const OFF_STATES = new Set(['off', 'closed', 'closing', 'idle', 'paused', 'standby', 'not_home'])

export function isEntityOn(entity: HomeAssistantEntity | undefined): boolean | undefined {
    if (!entity) return undefined
    if (ON_STATES.has(entity.state)) return true
    if (OFF_STATES.has(entity.state)) return false
    return undefined
}

export interface PredictedState {
    state?: string
    attributes?: Record<string, unknown>
}

export function toggled(entity: HomeAssistantEntity): PredictedState | undefined {
    const on = isEntityOn(entity)
    if (on === undefined) return undefined
    switch (entity.entity_id.split('.')[0]) {
        case 'cover':
            return on ? {state: 'closed', attributes: {current_position: 0}} : {state: 'open', attributes: {current_position: 100}}
        // Home Assistant reports an off light with no brightness and an off fan at
        // 0%, and only it knows the level either comes back on at.
        case 'fan':
            return on ? {state: 'off', attributes: {percentage: 0}} : {state: 'on', attributes: {percentage: undefined}}
        case 'light':
            return on ? {state: 'off', attributes: {brightness: null}} : {state: 'on', attributes: {brightness: undefined}}
        case 'switch':
        case 'input_boolean':
            return {state: on ? 'off' : 'on'}
        default:
            return undefined
    }
}

export function numericState(entity: HomeAssistantEntity | undefined): number | undefined {
    if (!entity) return undefined
    const value = Number(entity.state)
    return Number.isFinite(value) ? value : undefined
}

export function numericAttribute(
    entity: HomeAssistantEntity | undefined,
    name: string,
): number | undefined {
    const value = Number(entity?.attributes[name])
    return Number.isFinite(value) ? value : undefined
}

// A media player reports `media_position` once, stamped with when it was measured.
export function mediaElapsedSeconds(
    entity: HomeAssistantEntity | undefined,
    now: number,
): number | undefined {
    const position = numericAttribute(entity, 'media_position')
    if (position === undefined || entity?.state !== 'playing') return position
    const measuredAt = entity.attributes.media_position_updated_at
    const measured = typeof measuredAt === 'string' ? Date.parse(measuredAt) : Number.NaN
    if (!Number.isFinite(measured)) return position
    return position + Math.max(0, (now - measured) / 1000)
}

/** `M:SS`, or `H:MM` once an hour or more is left. */
export function formatDuration(seconds: number): string {
    const whole = Math.max(0, Math.ceil(seconds))
    const hours = Math.floor(whole / 3600)
    const minutes = Math.floor((whole % 3600) / 60)
    if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}`
    return `${minutes}:${String(whole % 60).padStart(2, '0')}`
}
