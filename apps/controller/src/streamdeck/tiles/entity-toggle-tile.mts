import {requireEntity} from '../../actions/catalog.mjs'
import {isEntityOn} from '../../home-assistant/entity.mjs'
import {ArmedControl} from '../armed-control.mjs'
import {type Binding, haBinding} from '../bindings.mjs'
import {DynamicDial, entityDial} from '../dials/dynamic-dial.mjs'
import {drawBar, drawIcon, drawRadialGradient, type Surface, withAlpha} from '../surface.mjs'
import {
    drawActiveGlow,
    drawBackground,
    drawCaption,
    drawLabelFace,
    drawPending,
    FACE_CENTER,
    PENDING_FRAME_MILLISECONDS,
    type Tile,
    type TileHost,
    Ticker,
} from '../tile.mjs'
import type {IconName} from '../icon-set.mjs'
import type {HomeAssistantEntity, HomeAssistantService} from '../../types.mjs'

export interface EntityToggleTileConfig {
    label: string
    entity: string
    icon: IconName
    onColor?: string
    offColor?: string

    /** Clockwise turns at `phase` milliseconds in; needs `animationMilliseconds` to keep turning. */
    spin?(entity: HomeAssistantEntity | undefined, phase: number): number

    /** 0..1, or undefined for no bar. */
    level?(entity: HomeAssistantEntity | undefined): number | undefined

    /** `on` is undefined for the unknown state. */
    caption?(entity: HomeAssistantEntity | undefined, on: boolean | undefined): string | undefined

    /** Repaint interval while the entity is on. */
    animationMilliseconds?: number
    /** Replaces the domain's toggle, for an entity that reports a state but cannot be switched. */
    press?: Binding
    dial?: DynamicDial
}

const UNKNOWN_COLOR = '#1a1a1a'
const UNKNOWN_ICON = '#424242'

const ICON_SIZE = 54
const LEVEL_Y = 78
const LEVEL_WIDTH = 64
const LEVEL_HEIGHT = 5

export class EntityToggleTile implements Tile {
    readonly #ha: HomeAssistantService
    readonly #config: EntityToggleTileConfig
    readonly #entity: string
    readonly #toggle: Binding
    readonly #armed: ArmedControl | null
    #host: TileHost | null = null
    #unwatch: (() => void) | null = null
    readonly #ticker = new Ticker(() => this.#host?.invalidate())
    #phase = 0

    constructor(ha: HomeAssistantService, config: EntityToggleTileConfig) {
        this.#ha = ha
        this.#config = config
        this.#entity = requireEntity(config.entity, `${config.label} tile`)
        this.#toggle = config.press ?? haBinding(ha, 'toggle', this.#entity)
        const dial = config.dial ? entityDial(ha, config.label, this.#entity) : null
        this.#armed = config.dial && dial
            ? new ArmedControl(config.dial, dial, () => this.#toggle.run())
            : null
    }

    press(): void {
        if (this.#armed) this.#armed.press()
        else this.#toggle.run()
    }

    holdsDial(): boolean {
        return this.#armed?.armed ?? false
    }

    mount(host: TileHost): void {
        this.#host = host
        this.#unwatch = this.#ha.watch([this.#entity], () => {
            this.#followState()
            host.invalidate()
        })
        this.#followState()
    }

    unmount(): void {
        this.#unwatch?.()
        this.#unwatch = null
        this.#ticker.stop()
        this.#armed?.release()
        this.#host = null
    }

    #followState(): void {
        const frames = [
            this.#ha.pending(this.#entity) ? PENDING_FRAME_MILLISECONDS : undefined,
            isEntityOn(this.#ha.entity(this.#entity)) ? this.#config.animationMilliseconds : undefined,
        ].filter((frame) => frame !== undefined)
        this.#ticker.every(frames.length ? Math.min(...frames) : undefined)
    }

    draw(surface: Surface, deltaTime: number): void {
        const {label, icon: iconName, onColor = '#1b5e20', offColor = '#12281a'} = this.#config
        const entity = this.#ha.entity(this.#entity)
        const on = isEntityOn(entity)
        this.#phase += deltaTime
        const spin = on ? this.#config.spin?.(entity, this.#phase) ?? 0 : 0
        const x = surface.width / 2

        if (on === undefined) {
            drawLabelFace(surface, UNKNOWN_COLOR, this.#config.caption?.(entity, undefined) ?? `${label} ?`)
            drawIcon(surface, iconName, {x, y: FACE_CENTER, size: ICON_SIZE, color: UNKNOWN_ICON, rotate: spin})
            this.#drawStatus(surface)
            return
        }

        drawBackground(surface, on ? onColor : offColor)
        if (on) {
            surface.fill(drawRadialGradient(surface, x, FACE_CENTER, 58, withAlpha('#ffffff', 0.16), withAlpha('#ffffff', 0)))
        }
        drawIcon(surface, iconName, {
            x,
            y: FACE_CENTER,
            size: ICON_SIZE,
            color: on ? '#ffffff' : '#607d8b',
            rotate: spin,
        })

        const level = this.#config.level?.(entity)
        if (level !== undefined) {
            drawBar(surface, level, {
                x: x - LEVEL_WIDTH / 2,
                y: LEVEL_Y,
                width: LEVEL_WIDTH,
                height: LEVEL_HEIGHT,
                color: on ? '#ffffff' : '#546e7a',
                track: withAlpha('#000000', 0.45),
                rounded: true,
            })
        }

        drawCaption(surface, this.#config.caption?.(entity, on) ?? `${label} ${on ? 'ON' : 'OFF'}`)
        this.#drawStatus(surface)
    }

    #drawStatus(surface: Surface): void {
        if (this.#armed?.armed) drawActiveGlow(surface)
        if (this.#ha.pending(this.#entity)) drawPending(surface, this.#phase)
    }
}
