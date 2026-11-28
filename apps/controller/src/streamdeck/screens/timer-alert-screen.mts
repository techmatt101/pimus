import {lighten} from '../color.mjs'
import {drawIcon, drawText, fittingSize, measureText, REGULAR, type Surface, verticalGradient} from '../surface.mjs'
import {FRAMES} from '../frames.mjs'
import type {Screen, ScreenHost} from './screen.mjs'
import type {ControlModel} from '../../state.mjs'
import type {LvaSender} from '../../types.mjs'

const PULSE_PERIOD_MILLISECONDS = 1000

const TITLE_SIZES = [48, 40, 34]
const HINT = 'TAP TO STOP'
const HINT_SIZE = 22
const ICON_SIZE = 56
const ICON_GAP = 24
const TITLE_Y = 40
const HINT_Y = 76
const MARGIN = 24

const COLOR = '#b71c1c'
const TEXT_COLOR = '#ffffff'
const HINT_COLOR = '#ffcdd2'

/** A ringing timer: names it, and a tap anywhere on the stage silences it. */
export class TimerAlertScreen implements Screen {
    readonly #model: ControlModel
    readonly #lva: LvaSender
    #unsubscribe: (() => void) | null = null
    #phase = 0

    constructor(model: ControlModel, lva: LvaSender) {
        this.#model = model
        this.#lva = lva
    }

    mount(host: ScreenHost): void {
        let ringing = this.applies()
        this.#unsubscribe = this.#model.subscribe(() => {
            if (this.applies() === ringing) return
            ringing = !ringing
            host.invalidate()
        })
    }

    unmount(): void {
        this.#unsubscribe?.()
        this.#unsubscribe = null
        this.#phase = 0
    }

    applies(): boolean {
        return this.#model.state.timer?.ringing ?? false
    }

    animationMilliseconds(): number {
        return FRAMES.pulseMilliseconds
    }

    // Silenced over LVA, not Home Assistant, so the room goes quiet without a round trip.
    pressAt(): () => unknown {
        return () => this.#lva.send('stop_timer_ringing')
    }

    draw(surface: Surface, deltaTime: number): void {
        this.#phase += deltaTime
        const step = (this.#phase % PULSE_PERIOD_MILLISECONDS) / PULSE_PERIOD_MILLISECONDS
        const pulse = 0.5 + 0.5 * Math.cos(step * 2 * Math.PI)

        surface.fill(verticalGradient(surface, lighten(COLOR, 0.12 + 0.14 * pulse), COLOR))

        const name = this.#model.state.timer?.name.trim().toUpperCase() || 'TIMER'
        const title = `${name} IS DONE`
        const room = surface.width - MARGIN * 2 - ICON_SIZE - ICON_GAP
        const size = fittingSize(title, TITLE_SIZES, room)
        const width = ICON_SIZE + ICON_GAP + Math.min(room, measureText(title, size))
        const start = (surface.width - width) / 2
        const textLeft = start + ICON_SIZE + ICON_GAP
        drawIcon(surface, 'alarm', {x: start + ICON_SIZE / 2, y: surface.height / 2, size: ICON_SIZE, color: TEXT_COLOR, rotate: Math.sin(step * 4 * Math.PI) * 0.03})
        drawText(surface, title, {x: textLeft, y: TITLE_Y, size, color: TEXT_COLOR, align: 'left', maxWidth: room})
        drawText(surface, HINT, {x: textLeft, y: HINT_Y, size: HINT_SIZE, color: HINT_COLOR, weight: REGULAR, align: 'left'})
    }
}
