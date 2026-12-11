import {lighten, shade} from './color.mjs'
import type {Framed} from './frames.mjs'
import type {IconName} from './icon-set.mjs'
import {drawIcon, drawSpinner, type Surface, drawText, fittingSize, radialGradient, REGULAR} from './surface.mjs'
import {CAPTION_CENTER, CAPTION_HEIGHT, CAPTION_SHADE, CAPTION_SIZE, CAPTION_TOP, CAPTION_WIDTH, KEY_RADIUS} from './tile-geometry.mjs'

export {CAPTION_HEIGHT, CAPTION_TOP, FACE_CENTER, KEY_SIZE} from './tile-geometry.mjs'

export interface TileHost {
    invalidate(): void

    openPage(name: string): void
}

export interface Tile extends Framed {
    press(): void

    // The surface is reused for the next key, so hold nothing after returning; deltaTime is in ms.
    draw(surface: Surface, deltaTime: number): void

    mount?(host: TileHost): void

    unmount?(): void
}

export function drawBackground(surface: Surface, background: string): void {
    surface.fill(radialGradient(surface, surface.width / 2, 48, 92, lighten(background, 0.12), shade(background, 0.72)))
}

export function drawCaption(surface: Surface, label: string, color = '#ffffff'): void {
    const band = surface.ctx.createLinearGradient(0, CAPTION_TOP, 0, surface.height)
    band.addColorStop(0, CAPTION_SHADE[0])
    band.addColorStop(1, CAPTION_SHADE[1])
    surface.ctx.fillStyle = band
    surface.ctx.fillRect(0, CAPTION_TOP, surface.width, CAPTION_HEIGHT)
    drawText(surface, label, {
        x: surface.width / 2,
        y: CAPTION_CENTER,
        size: CAPTION_SIZE,
        weight: REGULAR,
        color,
        maxWidth: CAPTION_WIDTH,
    })
}

export function roundCorners(surface: Surface): void {
    const {ctx} = surface
    ctx.save()
    ctx.resetTransform()
    ctx.globalAlpha = 1
    ctx.shadowBlur = 0
    ctx.globalCompositeOperation = 'destination-in'
    ctx.fillStyle = '#000000'
    ctx.beginPath()
    ctx.roundRect(0, 0, surface.width, surface.height, KEY_RADIUS)
    ctx.fill()
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, surface.width, surface.height)
    ctx.restore()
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

export function drawPending(surface: Surface, phase: number): void {
    drawSpinner(surface, phase, surface.width - 17, 17, 8)
}
