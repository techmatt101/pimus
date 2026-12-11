import {drawText, fittingSize, type Surface} from '../surface.mjs'
import {drawBackground, drawCaption, FACE_CENTER, type Tile} from '../tile.mjs'

const BACKGROUND = '#2a1a0d'
const RING = '#8d6e63'
const RING_RADIUS = 40
const RING_WIDTH = 5
const READING_SIZES = [44, 38, 32]
const READING_WIDTH = RING_RADIUS * 2 - 14

export interface TimerPresetTileConfig {
    seconds: number
    start(seconds: number): void
}

/** One press starts a timer of this length; the face is the TIMER key's idle ring with the length inside. */
export class TimerPresetTile implements Tile {
    readonly #seconds: number
    readonly #start: (seconds: number) => void

    constructor({seconds, start}: TimerPresetTileConfig) {
        this.#seconds = seconds
        this.#start = start
    }

    press(): void {
        this.#start(this.#seconds)
    }

    draw(surface: Surface): void {
        const x = surface.width / 2
        const hours = this.#seconds >= 3600 && this.#seconds % 3600 === 0
        const reading = String(hours ? this.#seconds / 3600 : Math.round(this.#seconds / 60))
        drawBackground(surface, BACKGROUND)
        const {ctx} = surface
        ctx.save()
        ctx.strokeStyle = RING
        ctx.lineWidth = RING_WIDTH
        ctx.beginPath()
        ctx.arc(x, FACE_CENTER, RING_RADIUS, 0, 2 * Math.PI)
        ctx.stroke()
        ctx.restore()
        drawText(surface, reading, {x, y: FACE_CENTER, size: fittingSize(reading, READING_SIZES, READING_WIDTH)})
        drawCaption(surface, hours ? (reading === '1' ? 'Hour' : 'Hours') : 'Minutes')
    }
}
