import {requireEntity} from '../../actions/catalog.mjs'
import {isEntityOn} from '../../home-assistant/entity.mjs'
import {type Binding, haBinding} from '../bindings.mjs'
import {withAlpha} from '../color.mjs'
import {drawBar, drawIcon, radialGradient, type Surface} from '../surface.mjs'
import {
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

    /** A dot per setting the key steps through, the current one lit, in place of the bar. */
    steps?(entity: HomeAssistantEntity | undefined): Steps | undefined

    /** `on` is undefined for the unknown state. */
    caption?(entity: HomeAssistantEntity | undefined, on: boolean | undefined): string | undefined

    /** Repaint interval while the entity is on. */
    animationMilliseconds?: number
    /** Replaces the domain's toggle, for an entity that reports a state but cannot be switched. */
    press?: Binding
}

export interface Steps {
    count: number
    current: number
}

const UNKNOWN_COLOR = '#1a1a1a'
const UNKNOWN_ICON = '#424242'

const ICON_SIZE = 54
const LEVEL_Y = 78
const LEVEL_WIDTH = 64
const LEVEL_HEIGHT = 5
const DOT_RADIUS = 3.5
const DOT_GAP = 14

export class EntityToggleTile implements Tile {
    readonly #ha: HomeAssistantService
    readonly #config: EntityToggleTileConfig
    readonly #entity: string
    readonly #toggle: Binding
    #host: TileHost | null = null
    #unwatch: (() => void) | null = null
    readonly #ticker = new Ticker(() => this.#host?.invalidate())
    #phase = 0

    constructor(ha: HomeAssistantService, config: EntityToggleTileConfig) {
        this.#ha = ha
        this.#config = config
        this.#entity = requireEntity(config.entity, `${config.label} tile`)
        this.#toggle = config.press ?? haBinding(ha, 'toggle', this.#entity)
    }

    press(): void {
        this.#toggle.run()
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
            surface.fill(radialGradient(surface, x, FACE_CENTER, 58, withAlpha('#ffffff', 0.16), withAlpha('#ffffff', 0)))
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

        const steps = this.#config.steps?.(entity)
        if (steps) drawSteps(surface, steps, on)

        drawCaption(surface, this.#config.caption?.(entity, on) ?? `${label} ${on ? 'ON' : 'OFF'}`)
        this.#drawStatus(surface)
    }

    #drawStatus(surface: Surface): void {
        if (this.#ha.pending(this.#entity)) drawPending(surface, this.#phase)
    }
}

function drawSteps({ctx, width}: Surface, {count, current}: Steps, on: boolean): void {
    const first = width / 2 - ((count - 1) * DOT_GAP) / 2
    for (let index = 0; index < count; index += 1) {
        ctx.fillStyle = index === current ? (on ? '#ffffff' : '#90a4ae') : withAlpha('#000000', 0.45)
        ctx.beginPath()
        ctx.arc(first + index * DOT_GAP, LEVEL_Y + LEVEL_HEIGHT / 2, DOT_RADIUS, 0, Math.PI * 2)
        ctx.fill()
    }
}
