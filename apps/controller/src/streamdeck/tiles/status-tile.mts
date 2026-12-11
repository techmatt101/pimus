import {drawIcon, drawText, fittingSize, measureText, REGULAR, type Surface} from '../surface.mjs'
import {CAPTION_TOP, drawBackground, drawCaption, drawFolderMarker, type Tile, type TileHost} from '../tile.mjs'
import type {IconName} from '../icon-set.mjs'
import type {HomeAssistantService} from '../../types.mjs'

export interface TileStatus {
    /** The one reading worth seeing from across the room, beside the icon. */
    headline?: string
    /** A short supporting line under it; cut with an ellipsis when too long. */
    detail?: string
    /** `active` lights the key, `off` dims it; omit for a folder that is neither. */
    tone?: 'off' | 'active'
    icon?: IconName
    /** 0..1: the background fills from the bottom to this height, like a gauge. */
    level?: number
    /** Replaces the folder's colour, for a state that has one of its own. */
    color?: string
    /** Greys the key out and strikes through its icon; a press does nothing. */
    unavailable?: boolean
}

export interface StatusTileConfig {
    label: string
    icon: IconName
    color: string
    /** The page a press opens; without one the key is a reading and a press does nothing. */
    page?: string
    /** Watched while the key shows, so Home Assistant keeps reporting what `status` reads. */
    entities?: readonly string[]
    status?(): TileStatus
}

const SHADES = {off: 'rgba(0,0,0,0.6)', plain: 'rgba(0,0,0,0.35)', active: 'rgba(0,0,0,0)'} as const
const ICON_COLORS = {off: '#78909c', plain: '#eceff1', active: '#ffffff'} as const
const HEADLINE_COLORS = {off: '#b0bec5', plain: '#ffffff', active: '#ffffff'} as const
const DETAIL_COLOR = 'rgba(255,255,255,0.78)'
const EMPTY_SHADE = 'rgba(0,0,0,0.66)'
const UNAVAILABLE_BACKGROUND = '#131a1d'
const UNAVAILABLE_COLOR = '#546e7a'

const ROW_Y = 30
const ICON_SIZE = 40
const ICON_X = 28
const HEADLINE_LEFT = 52
const HEADLINE_SIZES = [34, 30, 26, 22, 18]
const DETAIL_Y = 70
const DETAIL_SIZE = 18
const MARGIN = 6

export class StatusTile implements Tile {
    readonly #ha: HomeAssistantService
    readonly #config: StatusTileConfig
    #host: TileHost | null = null
    #unwatch: (() => void) | null = null

    constructor(ha: HomeAssistantService, config: StatusTileConfig) {
        this.#ha = ha
        this.#config = config
    }

    press(): void {
        if (this.#config.status?.().unavailable) return
        if (this.#config.page) this.#host?.openPage(this.#config.page)
    }

    mount(host: TileHost): void {
        this.#host = host
        const {entities = []} = this.#config
        if (entities.length > 0) this.#unwatch = this.#ha.watch(entities, () => host.invalidate())
    }

    unmount(): void {
        this.#unwatch?.()
        this.#unwatch = null
        this.#host = null
    }

    draw(surface: Surface): void {
        const {label} = this.#config
        const status = this.#config.status?.() ?? {}
        if (status.unavailable) {
            drawUnavailable(surface, status.icon ?? this.#config.icon, label)
            return
        }
        const {headline, detail, tone = 'plain', icon = this.#config.icon, level, color = this.#config.color} = status
        const middle = surface.width / 2

        drawBackground(surface, color)
        surface.fill(SHADES[tone])
        if (level !== undefined) this.#drawLevel(surface, level)

        if (headline === undefined) {
            const y = detail === undefined ? CAPTION_TOP / 2 : ROW_Y + 4
            drawIcon(surface, icon, {x: middle, y, size: detail === undefined ? 54 : 46, color: ICON_COLORS[tone]})
        } else {
            const room = surface.width - MARGIN - HEADLINE_LEFT
            drawIcon(surface, icon, {x: ICON_X, y: ROW_Y, size: ICON_SIZE, color: ICON_COLORS[tone]})
            drawText(surface, headline, {
                x: HEADLINE_LEFT + room / 2,
                y: ROW_Y,
                size: fittingSize(headline, HEADLINE_SIZES, room),
                color: HEADLINE_COLORS[tone],
                maxWidth: room,
            })
        }
        if (detail !== undefined) {
            drawText(surface, shortened(detail, surface.width - MARGIN * 2), {
                x: middle,
                y: DETAIL_Y,
                size: DETAIL_SIZE,
                color: DETAIL_COLOR,
                weight: REGULAR,
            })
        }

        drawCaption(surface, label)
        if (this.#config.page) drawFolderMarker(surface)
    }

    #drawLevel(surface: Surface, level: number): void {
        const filled = Math.max(0, Math.min(1, level))
        surface.ctx.fillStyle = EMPTY_SHADE
        surface.ctx.fillRect(0, 0, surface.width, Math.round(CAPTION_TOP * (1 - filled)))
    }
}

function drawUnavailable(surface: Surface, icon: IconName, label: string): void {
    const {ctx} = surface
    const x = surface.width / 2
    const y = CAPTION_TOP / 2
    const size = 54
    const reach = size * 0.5
    drawBackground(surface, UNAVAILABLE_BACKGROUND)
    drawIcon(surface, icon, {x, y, size, color: UNAVAILABLE_COLOR})
    ctx.save()
    ctx.lineCap = 'round'
    for (const [color, width] of [[UNAVAILABLE_BACKGROUND, 10], [UNAVAILABLE_COLOR, 4]] as const) {
        ctx.strokeStyle = color
        ctx.lineWidth = width
        ctx.beginPath()
        ctx.moveTo(x - reach, y - reach)
        ctx.lineTo(x + reach, y + reach)
        ctx.stroke()
    }
    ctx.restore()
    drawCaption(surface, label, UNAVAILABLE_COLOR)
}

function shortened(value: string, width: number): string {
    if (measureText(value, DETAIL_SIZE, REGULAR) <= width) return value
    let kept = value
    while (kept.length > 1 && measureText(`${kept}…`, DETAIL_SIZE, REGULAR) > width) kept = kept.slice(0, -1)
    return `${kept.trimEnd()}…`
}
