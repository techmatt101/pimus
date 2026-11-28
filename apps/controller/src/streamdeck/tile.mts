import {lighten} from './color.mjs'
import type {IconName} from './icon-set.mjs'
import {drawIcon, drawSpinner, type Surface, drawText, fittingSize, verticalGradient} from './surface.mjs'

export const KEY_SIZE = 120

export const CAPTION_TOP = 92
export const CAPTION_HEIGHT = KEY_SIZE - CAPTION_TOP
const CAPTION_CENTER = CAPTION_TOP + CAPTION_HEIGHT / 2
const CAPTION_SIZE = 19
const CAPTION_WIDTH = KEY_SIZE - 8

export const FACE_CENTER = 44

export interface TileHost {
    invalidate(): void

    openPage(name: string): void
}

export interface Tile {
    press(): void

    // The surface is reused for the next key, so hold nothing after returning; deltaTime is in ms.
    draw(surface: Surface, deltaTime: number): void

    mount?(host: TileHost): void

    unmount?(): void
}

export function drawBackground(surface: Surface, background: string): void {
    surface.fill(verticalGradient(surface, lighten(background, 0.16), background))
}

export function drawCaption(surface: Surface, label: string, color = '#ffffff'): void {
    surface.ctx.fillStyle = 'rgba(0,0,0,0.72)'
    surface.ctx.fillRect(0, CAPTION_TOP, surface.width, CAPTION_HEIGHT)
    drawText(surface, label, {
        x: surface.width / 2,
        y: CAPTION_CENTER,
        size: CAPTION_SIZE,
        color,
        maxWidth: CAPTION_WIDTH,
    })
}

export function drawLabelFace(surface: Surface, background: string, label: string): void {
    drawBackground(surface, background)
    drawCaption(surface, label)
}

export interface ReadingFace {
    background: string
    icon: IconName
    iconColor: string
    reading: string
    readingColor?: string
    caption: string
}

export function drawReadingFace(
    surface: Surface,
    {background, icon, iconColor, reading, readingColor = '#ffffff', caption}: ReadingFace,
): void {
    const x = surface.width / 2
    drawBackground(surface, background)
    drawIcon(surface, icon, {x, y: 26, size: 34, color: iconColor})
    drawText(surface, reading, {x, y: 64, size: fittingSize(reading, [30, 26, 22], 112), color: readingColor})
    drawCaption(surface, caption)
}

export function drawActiveGlow(surface: Surface, color: string): void {
    const {ctx} = surface
    ctx.save()
    ctx.strokeStyle = color
    ctx.lineWidth = 4
    ctx.shadowColor = color
    ctx.shadowBlur = 12
    ctx.strokeRect(2, 2, surface.width - 4, surface.height - 4)
    ctx.restore()
}

const MARKER = 'rgba(255,255,255,0.6)'
const MARKER_SIZE = 6

export function drawFolderMarker(surface: Surface): void {
    const {ctx} = surface
    const right = surface.width - 7
    ctx.fillStyle = MARKER
    ctx.beginPath()
    ctx.moveTo(right - MARKER_SIZE, CAPTION_CENTER - MARKER_SIZE)
    ctx.lineTo(right, CAPTION_CENTER)
    ctx.lineTo(right - MARKER_SIZE, CAPTION_CENTER + MARKER_SIZE)
    ctx.closePath()
    ctx.fill()
}

export const PENDING_FRAME_MILLISECONDS = 80

export function drawPending(surface: Surface, phase: number): void {
    drawSpinner(surface, phase, surface.width - 17, 17, 8)
}

export class Ticker {
    readonly #tick: () => void
    #timer: NodeJS.Timeout | null = null
    #every: number | undefined

    constructor(tick: () => void) {
        this.#tick = tick
    }

    get running(): boolean {
        return this.#timer !== null
    }

    every(milliseconds: number | undefined): void {
        if (milliseconds === this.#every) return
        this.stop()
        if (milliseconds === undefined) return
        this.#every = milliseconds
        this.#timer = setInterval(this.#tick, milliseconds)
        this.#timer.unref()
    }

    stop(): void {
        if (this.#timer) clearInterval(this.#timer)
        this.#timer = null
        this.#every = undefined
    }
}
