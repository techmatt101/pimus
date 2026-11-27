import {requireEntity} from '../../actions/catalog.mjs'
import {numericState} from '../../home-assistant/entity.mjs'
import {ArmedControl} from '../armed-control.mjs'
import {type Binding, haBinding} from '../bindings.mjs'
import {DynamicDial} from '../dials/dynamic-dial.mjs'
import {SelectionDial, type SelectionOption} from '../selection-dial.mjs'
import {drawIcon, drawText, fittingSize, type Surface} from '../surface.mjs'
import {drawActiveGlow, drawBackground, drawCaption, drawDots, type Tile, type TileHost} from '../tile.mjs'
import type {HomeAssistantService} from '../../types.mjs'

export interface DeskPreset extends SelectionOption {
    label: string
    button: string
    height: string
}

export interface DeskTileConfig {
    label: string
    height: string
    status: string
    stop: string
    presets: readonly DeskPreset[]
}

const RESTING_COLOR = '#17242f'
const ARMED_COLOR = '#1e4d6b'
const MOVING_COLOR = '#8a4b00'
const UNKNOWN_COLOR = '#1a1a1a'

// The desk reports its status as text; anything other than these means it is travelling.
const AT_REST = new Set(['idle', 'unknown', 'unavailable'])

const AT_PRESET_CENTIMETRES = 1

export class DeskTile implements Tile {
    readonly #ha: HomeAssistantService
    readonly #dial: DynamicDial
    readonly #config: DeskTileConfig
    readonly #moves: readonly Binding[]
    readonly #stop: Binding
    readonly #selection: SelectionDial<DeskPreset>
    readonly #armed: ArmedControl
    #host: TileHost | null = null
    #unwatch: (() => void) | null = null

    constructor(ha: HomeAssistantService, dial: DynamicDial, config: DeskTileConfig) {
        if (config.presets.length === 0) throw new Error('a desk tile needs at least one preset')
        this.#ha = ha
        this.#dial = dial
        this.#config = config
        const where = `${config.label} tile`
        for (const entity of [config.height, config.status, ...config.presets.map((preset) => preset.height)]) {
            requireEntity(entity, where)
        }
        this.#moves = config.presets.map((preset) => haBinding(ha, 'press', requireEntity(preset.button, where)))
        this.#stop = haBinding(ha, 'press', requireEntity(config.stop, where))
        this.#selection = new SelectionDial(config.label, config.presets, {
            onConfirm: () => this.#move(),
            onChange: () => this.#host?.invalidate(),
        })
        this.#armed = new ArmedControl(dial, this.#selection, () => this.#move())
    }

    press(): void {
        if (this.#moving()) {
            this.#dial.autoRelease()
            this.#stop.run()
            return
        }
        if (!this.#armed.armed) this.#selection.index = this.#furthestPreset()
        this.#armed.press()
    }

    // A travelling desk answers its key even while another key holds the dial:
    // a stop must never be the press that only cancels someone else's claim.
    holdsDial(): boolean {
        return this.#armed.armed || this.#moving()
    }

    #move(): void {
        const index = this.#selection.index
        this.#dial.release()
        this.#moves[index]?.run()
    }

    mount(host: TileHost): void {
        this.#host = host
        const {height, status, presets} = this.#config
        this.#unwatch = this.#ha.watch([height, status, ...presets.map((preset) => preset.height)], () => host.invalidate())
    }

    unmount(): void {
        this.#unwatch?.()
        this.#unwatch = null
        this.#host = null
        this.#armed.release()
    }

    #moving(): boolean {
        const status = this.#ha.entity(this.#config.status)?.state.toLowerCase()
        return status !== undefined && !AT_REST.has(status)
    }

    #height(): number | undefined {
        return numericState(this.#ha.entity(this.#config.height))
    }

    #distances(): Array<number | undefined> {
        const height = this.#height()
        return this.#config.presets.map((preset) => {
            const stored = numericState(this.#ha.entity(preset.height))
            return height === undefined || stored === undefined ? undefined : Math.abs(stored - height)
        })
    }

    #furthestPreset(): number {
        let furthest = 0
        let longest = -1
        this.#distances().forEach((distance, index) => {
            if (distance !== undefined && distance > longest) {
                longest = distance
                furthest = index
            }
        })
        return furthest
    }

    #restingPreset(): number {
        return this.#distances().findIndex((distance) => distance !== undefined && distance <= AT_PRESET_CENTIMETRES)
    }

    draw(surface: Surface): void {
        const {presets} = this.#config
        const height = this.#height()
        const moving = this.#moving()
        const picking = this.#armed.armed && !moving
        const resting = this.#restingPreset()
        const x = surface.width / 2

        const background = height === undefined ? UNKNOWN_COLOR : moving ? MOVING_COLOR : picking ? ARMED_COLOR : RESTING_COLOR
        drawBackground(surface, background)
        drawIcon(surface, 'desk', {x, y: 24, size: 34, color: height === undefined ? '#424242' : '#b3e5fc'})

        const reading = picking
            ? this.#selection.selected?.label ?? '?'
            : height === undefined ? '--' : `${Math.round(height)} cm`
        drawText(surface, reading, {
            x,
            y: 58,
            size: fittingSize(reading, [30, 26, 22], 112),
            color: height === undefined ? '#616161' : '#ffffff',
        })

        drawDots(surface, presets.length, picking ? this.#selection.index : resting, 82, height === undefined ? '#6d6d6d' : '#ffffff')
        drawCaption(surface, this.#caption(height, moving, picking, resting))
        if (picking) drawActiveGlow(surface)
    }

    #caption(height: number | undefined, moving: boolean, picking: boolean, resting: number): string {
        const {label, presets} = this.#config
        if (height === undefined) return `${label} ?`
        if (moving) return 'STOP'
        if (picking) return label
        return presets[resting]?.label ?? label
    }
}
