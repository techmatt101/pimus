import {lighten} from '../color.mjs'
import type {IconName} from '../icon-set.mjs'
import {drawIcon, drawText, fittingSize, type Surface} from '../surface.mjs'
import {CAPTION_TOP, drawBackground, drawCaption, drawFolderMarker, type Tile, type TileHost} from '../tile.mjs'
import type {HomeAssistantService} from '../../types.mjs'

export interface Glance {
    icon: IconName
    on: boolean | undefined
    tint?: string
    text?: string
    /** Drawn alike on and off, for an icon that already shows which. */
    steady?: boolean
}

export interface SummaryTileConfig {
    label: string
    page: string
    color: string
    entities: readonly string[]
    glances: ReadonlyArray<(() => Glance) | null>
    background?(): string | undefined
}

const COLUMNS = 3
const ROWS = 2
const MARGIN = 6
const GAP = 5
const ICON_SIZE = 30
const TEXT_SIZES = [22, 20, 18, 16]
const DEFAULT_TINT = '#b3e5fc'
const OFF_COLOR = '#78909c'
const STEADY_COLOR = '#cfd8dc'
const OFF_OPACITY = 0.75
const UNKNOWN_OPACITY = 0.35
const LIT_LIGHTEN = 0.1
const GLOW = 10

export class SummaryTile implements Tile {
    readonly #ha: HomeAssistantService
    readonly #config: SummaryTileConfig
    #host: TileHost | null = null
    #unwatch: (() => void) | null = null

    constructor(ha: HomeAssistantService, config: SummaryTileConfig) {
        if (config.glances.length > COLUMNS * ROWS) throw new Error(`a summary holds ${COLUMNS * ROWS} glances, not ${config.glances.length}`)
        this.#ha = ha
        this.#config = config
    }

    press(): void {
        this.#host?.openPage(this.#config.page)
    }

    mount(host: TileHost): void {
        this.#host = host
        if (this.#config.entities.length > 0) this.#unwatch = this.#ha.watch(this.#config.entities, () => host.invalidate())
    }

    unmount(): void {
        this.#unwatch?.()
        this.#unwatch = null
        this.#host = null
    }

    draw(surface: Surface): void {
        drawBackground(surface, this.#config.background?.() ?? this.#config.color)
        surface.fill('rgba(0,0,0,0.35)')
        const width = (surface.width - MARGIN * 2 - GAP * (COLUMNS - 1)) / COLUMNS
        const height = (CAPTION_TOP - MARGIN * 2 - GAP * (ROWS - 1)) / ROWS
        this.#config.glances.forEach((glance, index) => {
            if (!glance) return
            const x = MARGIN + (index % COLUMNS) * (width + GAP)
            const y = MARGIN + Math.floor(index / COLUMNS) * (height + GAP)
            drawGlance(surface, glance(), x, y, width, height)
        })
        drawCaption(surface, this.#config.label)
        drawFolderMarker(surface)
    }
}

function drawGlance(surface: Surface, glance: Glance, x: number, y: number, width: number, height: number): void {
    const {icon, on, steady} = glance
    if (steady) {
        const opacity = on === undefined ? UNKNOWN_OPACITY : 1
        drawIcon(surface, icon, {x: x + width / 2, y: y + height / 2, size: ICON_SIZE, color: STEADY_COLOR, opacity})
        return
    }
    const {tint = DEFAULT_TINT, text} = glance
    const {ctx} = surface
    const lit = lighten(tint, LIT_LIGHTEN)
    const color = on ? lit : text !== undefined && on === false ? lighten(tint, 0.45) : OFF_COLOR
    const opacity = on === undefined ? UNKNOWN_OPACITY : on ? 1 : OFF_OPACITY
    const middle = {x: x + width / 2, y: y + height / 2}
    ctx.save()
    if (on) {
        ctx.shadowColor = lit
        ctx.shadowBlur = GLOW
    }
    if (text === undefined) drawIcon(surface, icon, {...middle, size: ICON_SIZE, color, opacity})
    else drawText(surface, text, {...middle, size: fittingSize(text, TEXT_SIZES, width), color, maxWidth: width, opacity})
    ctx.restore()
}
