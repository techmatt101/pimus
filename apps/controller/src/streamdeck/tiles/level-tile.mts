import {ArmedControl} from '../armed-control.mjs'
import {DynamicDial} from '../dials/dynamic-dial.mjs'
import type {IconName} from '../icon-set.mjs'
import {LevelDial} from '../level-dial.mjs'
import {fittingSize, drawIcon, type Surface, drawText} from '../surface.mjs'
import {drawActiveGlow, drawBackground, drawCaption, FACE_CENTER, type Tile} from '../tile.mjs'

const READING_Y = FACE_CENTER + 22
const BAR_Y = 84
const BAR_HEIGHT = 4
const BAR_INSET = 12

const READONLY_INK = '#b0bec5'

export interface LevelTileConfig {
    label: string
    icon: IconName
    color: string
    /** Undefined while whatever holds it is unreachable. */
    read: () => number | undefined
    /** Omit for a level this amp reports but nothing here may change. */
    apply?: (percent: number) => void
    floor?: number
    caption?: () => string
    /** The dial's readout while `read` answers undefined; "?" when omitted. */
    unknown?: () => string
}

export interface LevelFace {
    label: string
    icon: IconName
    color: string
    level: number | undefined
    floor?: number
    adjustable: boolean
    armed: boolean
}

export function drawLevelFace(surface: Surface, {label, icon, color, level, floor = 0, adjustable, armed}: LevelFace): void {
    const x = surface.width / 2
    const ink = adjustable ? '#ffffff' : READONLY_INK
    drawBackground(surface, color)
    drawIcon(surface, icon, {x, y: 28, size: 30, color: ink})
    const value = level === undefined ? '?' : `${level}%`
    drawText(surface, value, {
        x,
        y: READING_Y,
        size: fittingSize(value, [30, 26, 22], 112),
        color: ink,
    })
    drawLevelBar(surface, level, floor, ink)
    drawCaption(surface, label)
    if (armed) drawActiveGlow(surface)
}

function drawLevelBar(surface: Surface, level: number | undefined, floor: number, ink: string): void {
    const {ctx} = surface
    const width = surface.width - BAR_INSET * 2
    ctx.save()
    ctx.fillStyle = 'rgba(0,0,0,0.45)'
    ctx.fillRect(BAR_INSET, BAR_Y, width, BAR_HEIGHT)
    if (level !== undefined) {
        const share = (Math.max(floor, Math.min(100, level)) - floor) / (100 - floor)
        ctx.fillStyle = ink
        ctx.fillRect(BAR_INSET, BAR_Y, width * share, BAR_HEIGHT)
    }
    ctx.restore()
}

export class LevelTile implements Tile {
    readonly #config: LevelTileConfig
    readonly #armed: ArmedControl | null

    constructor(config: LevelTileConfig, dial?: DynamicDial) {
        this.#config = config
        const {apply} = config
        if (apply === undefined || dial === undefined) {
            this.#armed = null
            return
        }
        const {unknown} = config
        const control = new LevelDial(config.label, {
            read: config.read,
            apply,
            onConfirm: () => this.#armed?.release(),
            ...(unknown ? {unknown} : {}),
        }, {floor: config.floor})
        this.#armed = new ArmedControl(dial, control, () => this.#armed?.release())
    }

    press(): void {
        this.#armed?.press()
    }

    holdsDial(): boolean {
        return this.#armed?.armed === true
    }

    unmount(): void {
        this.#armed?.release()
    }

    draw(surface: Surface): void {
        const {label, icon, color, read, caption, floor} = this.#config
        drawLevelFace(surface, {
            label: caption ? caption() : label,
            icon,
            color,
            level: read(),
            ...(floor !== undefined ? {floor} : {}),
            adjustable: this.#armed !== null,
            armed: this.holdsDial(),
        })
    }
}
