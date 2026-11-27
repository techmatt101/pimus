import {drawSpinner, lighten, type Surface, drawText, verticalGradient, withAlpha} from './surface.mjs'

export const KEY_SIZE = 120

export const CAPTION_TOP = 92
export const CAPTION_HEIGHT = KEY_SIZE - CAPTION_TOP
const CAPTION_CENTER = CAPTION_TOP + CAPTION_HEIGHT / 2
const CAPTION_SIZE = 19
const CAPTION_WIDTH = KEY_SIZE - 8

export const FACE_CENTER = 44

export const AUDIO_WAITING_CAPTION = 'WAITING'

export interface TileHost {
    invalidate(): void
}

export interface Tile {
    press(): void

    // The surface is reused for the next key, so hold nothing after returning; deltaTime is in ms.
    draw(surface: Surface, deltaTime: number): void

    holdsDial?(): boolean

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

export function drawDots(
    surface: Surface,
    count: number,
    current: number,
    y: number,
    color: string,
    spacing = 15,
): void {
    const {ctx} = surface
    const left = surface.width / 2 - ((count - 1) * spacing) / 2
    ctx.save()
    ctx.lineWidth = 1.5
    for (let position = 0; position < count; position += 1) {
        ctx.beginPath()
        ctx.arc(left + position * spacing, y, 3.5, 0, 2 * Math.PI)
        if (position === current) {
            ctx.fillStyle = color
            ctx.fill()
        } else {
            ctx.strokeStyle = withAlpha(color, 0.55)
            ctx.stroke()
        }
    }
    ctx.restore()
}

const ACTIVE_GLOW = '#26c6da'

export function drawActiveGlow(surface: Surface, color = ACTIVE_GLOW): void {
    const {ctx} = surface
    ctx.save()
    ctx.strokeStyle = color
    ctx.lineWidth = 4
    ctx.shadowColor = color
    ctx.shadowBlur = 12
    ctx.strokeRect(2, 2, surface.width - 4, surface.height - 4)
    ctx.restore()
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
