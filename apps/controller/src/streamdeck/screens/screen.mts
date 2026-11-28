import {drawBar, BOLD, drawClipped, measureText, type Surface, drawText} from '../surface.mjs'
import type {Dial} from '../dial.mjs'

export const STRIP_WIDTH = 800
export const STRIP_HEIGHT = 100
export const STRIP_MARGIN = 24
export const DIAL_ZONE_WIDTH = STRIP_WIDTH / 4
export const PANEL_WIDTH = DIAL_ZONE_WIDTH
export const STAGE_WIDTH = STRIP_WIDTH - PANEL_WIDTH

const SCROLL_PIXELS_PER_SECOND = 55
const SCROLL_GAP = 80
export const SCROLL_FRAME_MILLISECONDS = 80

export interface ScreenHost {
    /** Repaints outside the shared render schedule. */
    invalidate(): void

    /** False while a dimmed panel holds every animation still. */
    animating(): boolean
}

export interface Screen {
    draw(surface: Surface, deltaTime: number): void

    /** Undefined when the face is static. */
    animationMilliseconds?(): number | undefined

    /** The next repaint what the face says needs, kept while a dimmed panel holds animation still. */
    tickMilliseconds?(): number | undefined

    mount?(host: ScreenHost): void

    unmount?(): void

    /**
     * Undefined lets the strip fall back to the dial in that zone. A thunk rather
     * than acting keeps presses in physical order through the deck's dispatch queue.
     */
    pressAt?(x: number): (() => unknown) | undefined

    /** A resting candidate without this always applies, so the last can be a catch-all. */
    applies?(): boolean

    /** The controls this face puts over the stage's knobs, left to right. */
    controls?(): readonly (Dial | null)[]
}

export interface StripLineOptions {
    centerY: number
    size: number
    color?: string
    phase?: number
    margin?: number
    left?: number
    /** Defaults to the strip between its margins. */
    width?: number
    opacity?: number
    weight?: number
}

/** Returns whether the line is scrolling. */
export function drawStripLine(surface: Surface, value: string, options: StripLineOptions): boolean {
    const {centerY, size, color = '#ffffff', phase = 0, margin = STRIP_MARGIN, left, width, opacity, weight = BOLD} = options
    const start = left ?? margin
    const available = width ?? surface.width - margin - start
    const measured = measureText(value, size, weight)
    const line = {y: centerY, size, color, opacity, weight, align: 'left' as const}

    if (measured <= available) {
        const x = left ?? Math.round((surface.width - measured) / 2)
        drawText(surface, value, {...line, x})
        return false
    }

    const cycle = measured + SCROLL_GAP
    const offset = ((phase / 1000) * SCROLL_PIXELS_PER_SECOND) % cycle
    const origin = start - offset
    drawClipped(surface, start, centerY - size, available, size * 2, () => {
        drawText(surface, value, {...line, x: origin})
        drawText(surface, value, {...line, x: origin + cycle})
    })
    return true
}

export function overflows(value: string, size: number, available: number): boolean {
    return measureText(value, size) > available
}

const MINUTE = 60_000

// Recomputed each paint, so the frame timer re-arms on the minute rather than drifting off it.
export function minuteTick(now: number): number {
    return MINUTE - (now % MINUTE)
}

export type ClockFormat = '24h' | '12h'

export interface ClockReading {
    time: string
    meridiem: string | undefined
}

export function formatTime(now: number, format: ClockFormat): ClockReading {
    const at = new Date(now)
    const minutes = String(at.getMinutes()).padStart(2, '0')
    if (format === '24h') return {time: `${String(at.getHours()).padStart(2, '0')}:${minutes}`, meridiem: undefined}
    return {time: `${((at.getHours() + 11) % 12) + 1}:${minutes}`, meridiem: at.getHours() < 12 ? 'AM' : 'PM'}
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

export function formatDate(now: number): string {
    const at = new Date(now)
    return `${WEEKDAYS[at.getDay()]} ${at.getDate()} ${MONTHS[at.getMonth()]}`
}

export function drawStripBar(
    surface: Surface,
    fraction: number,
    {color = '#26c6da', track = '#1c2b33', height = 6}: { color?: string; track?: string; height?: number } = {},
): void {
    drawBar(surface, fraction, {
        x: 0,
        y: surface.height - height,
        width: surface.width,
        height,
        color,
        track,
    })
}
