import {requireEntity} from '../../actions/catalog.mjs'
import {numericState} from '../../home-assistant/entity.mjs'
import {type Binding, haBinding} from '../bindings.mjs'
import type {Surface} from '../surface.mjs'
import {drawReadingFace, type Tile, type TileHost} from '../tile.mjs'
import type {HomeAssistantService} from '../../types.mjs'

export interface DeskDevice {
    height: string
    status: string
    stop: string
}

export interface DeskPresetTileConfig {
    label: string
    /** The button entity that sends the desk to this preset. */
    button: string
    /** The sensor holding the height this preset is stored at, in centimetres. */
    height: string
}

const RESTING_COLOR = '#17242f'
const AT_PRESET_COLOR = '#1e4d6b'
export const DESK_MOVING_COLOR = '#8a4b00'
const UNKNOWN_COLOR = '#1a1a1a'

// The desk reports its status as text; anything other than these means it is travelling.
export const DESK_AT_REST = new Set(['idle', 'unknown', 'unavailable'])

const AT_PRESET_CENTIMETRES = 1

export function isAtPreset(height: number | undefined, preset: number | undefined): boolean {
    return height !== undefined && preset !== undefined && Math.abs(preset - height) <= AT_PRESET_CENTIMETRES
}

/** One stored desk height: a press sends the desk there, and any press while it travels stops it. */
export class DeskPresetTile implements Tile {
    readonly #ha: HomeAssistantService
    readonly #desk: DeskDevice
    readonly #config: DeskPresetTileConfig
    readonly #move: Binding
    readonly #stop: Binding
    #unwatch: (() => void) | null = null

    constructor(ha: HomeAssistantService, desk: DeskDevice, config: DeskPresetTileConfig) {
        const where = `${config.label} desk tile`
        for (const entity of [desk.height, desk.status, config.height]) requireEntity(entity, where)
        this.#ha = ha
        this.#desk = desk
        this.#config = config
        this.#move = haBinding(ha, 'press', requireEntity(config.button, where))
        this.#stop = haBinding(ha, 'press', requireEntity(desk.stop, where))
    }

    press(): void {
        if (this.#moving()) this.#stop.run()
        else this.#move.run()
    }

    mount(host: TileHost): void {
        this.#unwatch = this.#ha.watch([this.#desk.height, this.#desk.status, this.#config.height], () => host.invalidate())
    }

    unmount(): void {
        this.#unwatch?.()
        this.#unwatch = null
    }

    #moving(): boolean {
        const status = this.#ha.entity(this.#desk.status)?.state.toLowerCase()
        return status !== undefined && !DESK_AT_REST.has(status)
    }

    draw(surface: Surface): void {
        const target = numericState(this.#ha.entity(this.#config.height))
        const height = numericState(this.#ha.entity(this.#desk.height))
        const moving = this.#moving()
        const here = isAtPreset(height, target)
        drawReadingFace(surface, {
            background: target === undefined ? UNKNOWN_COLOR : moving ? DESK_MOVING_COLOR : here ? AT_PRESET_COLOR : RESTING_COLOR,
            icon: 'desk',
            iconColor: target === undefined ? '#424242' : here || moving ? '#ffffff' : '#b3e5fc',
            reading: target === undefined ? '--' : `${Math.round(target)} cm`,
            readingColor: target === undefined ? '#616161' : '#ffffff',
            caption: moving ? 'STOP' : this.#config.label,
        })
    }
}
