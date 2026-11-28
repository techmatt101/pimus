import {formatDuration} from '../../home-assistant/entity.mjs'
import {drawIcon, type Surface, drawText} from '../surface.mjs'
import {drawActiveGlow, drawBackground, drawCaption, drawFolderMarker, FACE_CENTER, type Tile, type TileHost} from '../tile.mjs'
import {type ControlModel, timerRemainingSeconds, timerTickMilliseconds} from '../../state.mjs'
import type {LvaSender, TimerState} from '../../types.mjs'

const RING_RADIUS = 40
const RING_WIDTH = 5

const READING_SIZE = 30

const IDLE_BACKGROUND = '#1c1c1c'
const IDLE_RING = '#8d6e63'
const IDLE_ICON = '#ffb74d'
const TRACK = '#4e342e'
const RINGING_GLOW = '#ffd180'
const READING_WIDTH = RING_RADIUS * 2 - 12

export interface TimerTileConfig {
    label?: string
    /** The page a press opens while no timer is ringing. */
    page: string
}

export class TimerTile implements Tile {
    readonly #model: ControlModel
    readonly #clock: () => number
    readonly #lva: LvaSender
    readonly #label: string
    readonly #page: string
    #host: TileHost | null = null

    constructor(model: ControlModel, lva: LvaSender, clock: () => number, {label = 'TIMER', page}: TimerTileConfig) {
        this.#model = model
        this.#clock = clock
        this.#lva = lva
        this.#label = label
        this.#page = page
    }

    // Silenced over LVA, not Home Assistant, so the room goes quiet without a round trip.
    press(): void {
        if (this.#timer()?.ringing) this.#lva.send('stop_timer_ringing')
        else this.#host?.openPage(this.#page)
    }

    #timer(): TimerState | null {
        return this.#model.state.timer
    }

    mount(host: TileHost): void {
        this.#host = host
    }

    unmount(): void {
        this.#host = null
    }

    tickMilliseconds(): number | undefined {
        return timerTickMilliseconds(this.#timer(), this.#clock())
    }

    draw(surface: Surface): void {
        const x = surface.width / 2

        const timer = this.#timer()
        if (!timer) {
            drawBackground(surface, IDLE_BACKGROUND)
            drawRing(surface, x, 1, IDLE_RING)
            drawIcon(surface, 'timer', {x, y: FACE_CENTER, size: 40, color: IDLE_ICON})
            drawCaption(surface, this.#label)
            drawFolderMarker(surface)
            return
        }

        const remaining = timerRemainingSeconds(timer, this.#clock())
        drawBackground(surface, timer.ringing ? '#b71c1c' : timer.active ? '#3e2000' : '#2a2410')
        drawRing(surface, x, 1, TRACK)
        const fraction = timer.totalSeconds > 0 ? Math.min(1, remaining / timer.totalSeconds) : 0
        drawRing(surface, x, timer.ringing ? 1 : fraction, timer.ringing ? '#ff8a80' : timer.active ? '#ff9100' : '#ffd54f')

        drawText(surface, timer.ringing ? 'STOP' : formatDuration(remaining), {x, y: FACE_CENTER, size: READING_SIZE, maxWidth: READING_WIDTH})
        drawCaption(surface, this.#caption(timer))
        if (timer.ringing) drawActiveGlow(surface, RINGING_GLOW)
        else drawFolderMarker(surface)
    }

    #caption(timer: TimerState): string {
        if (timer.ringing) return timer.name || this.#label
        if (!timer.active) return `${this.#label} HELD`
        return timer.name || this.#label
    }
}

function drawRing(surface: Surface, x: number, fraction: number, color: string): void {
    if (fraction <= 0) return
    const {ctx} = surface
    ctx.save()
    ctx.strokeStyle = color
    ctx.lineWidth = RING_WIDTH
    ctx.lineCap = 'round'
    ctx.beginPath()
    const start = -Math.PI / 2
    ctx.arc(x, FACE_CENTER, RING_RADIUS, start, start + Math.min(1, fraction) * 2 * Math.PI)
    ctx.stroke()
    ctx.restore()
}
