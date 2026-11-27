import {requireEntity} from '../../actions/catalog.mjs'
import {numericAttribute} from '../../home-assistant/entity.mjs'
import {ArmedControl} from '../armed-control.mjs'
import {haBinding} from '../bindings.mjs'
import {DynamicDial, entityDial, formatTemperature} from '../dials/dynamic-dial.mjs'
import {drawIcon, drawText, fittingSize, type Surface} from '../surface.mjs'
import {
    drawActiveGlow,
    drawBackground,
    drawCaption,
    drawPending,
    FACE_CENTER,
    PENDING_FRAME_MILLISECONDS,
    type Tile,
    type TileHost,
    Ticker,
} from '../tile.mjs'
import type {HomeAssistantEntity, HomeAssistantService} from '../../types.mjs'

export interface ClimateTileConfig {
    label: string
    entity: string
}

interface Look {
    background: string
    accent: string
}

const UNKNOWN: Look = {background: '#1a1a1a', accent: '#424242'}
const OFF: Look = {background: '#1c2429', accent: '#607d8b'}
const SATISFIED: Look = {background: '#3b2a14', accent: '#ffb74d'}
const HEATING: Look = {background: '#8a3210', accent: '#ffffff'}

const UNREPORTED = new Set(['unavailable', 'unknown'])

const ICON_X = 28
const ICON_SIZE = 42
const VALUE_X = 78
const VALUE_WIDTH = 76
const VALUE_SIZES = [40, 34, 28]

export class ClimateTile implements Tile {
    readonly #ha: HomeAssistantService
    readonly #label: string
    readonly #entity: string
    readonly #armed: ArmedControl
    #host: TileHost | null = null
    #unwatch: (() => void) | null = null
    readonly #ticker = new Ticker(() => this.#host?.invalidate())
    #phase = 0

    constructor(ha: HomeAssistantService, dial: DynamicDial, {label, entity}: ClimateTileConfig) {
        this.#ha = ha
        this.#label = label
        this.#entity = requireEntity(entity, `${label} tile`)
        const nextMode = haBinding(ha, 'climate_mode', this.#entity)
        const target = entityDial(ha, label, this.#entity, nextMode)
        if (!target) throw new Error(`${label} tile: "${entity}" is not a thermostat`)
        this.#armed = new ArmedControl(dial, target, () => nextMode.run())
    }

    press(): void {
        this.#armed.press()
    }

    holdsDial(): boolean {
        return this.#armed.armed
    }

    mount(host: TileHost): void {
        this.#host = host
        this.#unwatch = this.#ha.watch([this.#entity], () => {
            this.#ticker.every(this.#ha.pending(this.#entity) ? PENDING_FRAME_MILLISECONDS : undefined)
            host.invalidate()
        })
    }

    unmount(): void {
        this.#unwatch?.()
        this.#unwatch = null
        this.#ticker.stop()
        this.#host = null
        this.#armed.release()
    }

    draw(surface: Surface, deltaTime: number): void {
        this.#phase += deltaTime
        const thermostat = this.#ha.entity(this.#entity)
        if (!thermostat || UNREPORTED.has(thermostat.state)) {
            this.#drawFace(surface, UNKNOWN, 'thermometer', '--', `${this.#label} ?`)
            return
        }
        const heating = thermostat.attributes.hvac_action === 'heating'
        const look = thermostat.state === 'off' ? OFF : heating ? HEATING : SATISFIED
        const room = numericAttribute(thermostat, 'current_temperature')
        this.#drawFace(
            surface,
            look,
            heating ? 'flame' : 'thermometer',
            room === undefined ? '--' : formatTemperature(room),
            caption(thermostat),
        )
    }

    #drawFace(surface: Surface, look: Look, icon: 'flame' | 'thermometer', reading: string, label: string): void {
        drawBackground(surface, look.background)
        drawIcon(surface, icon, {x: ICON_X, y: FACE_CENTER, size: ICON_SIZE, color: look.accent})
        drawText(surface, reading, {
            x: VALUE_X,
            y: FACE_CENTER,
            size: fittingSize(reading, VALUE_SIZES, VALUE_WIDTH),
            color: look === UNKNOWN ? '#616161' : '#ffffff',
        })
        drawCaption(surface, label)
        if (this.#armed.armed) drawActiveGlow(surface)
        if (this.#ha.pending(this.#entity)) drawPending(surface, this.#phase)
    }
}

function caption(thermostat: HomeAssistantEntity): string {
    const mode = thermostat.state.replace('_', ' ').toUpperCase()
    const target = numericAttribute(thermostat, 'temperature')
    return thermostat.state === 'off' || target === undefined ? mode : `${mode} ${formatTemperature(target)}`
}
