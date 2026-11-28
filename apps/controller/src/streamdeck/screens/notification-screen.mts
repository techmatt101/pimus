import {lighten} from '../color.mjs'
import {fittingSize, type Surface, verticalGradient} from '../surface.mjs'
import {FRAMES} from '../frames.mjs'
import {drawStripBar, drawStripLine, type Screen, STRIP_MARGIN} from './screen.mjs'
import type {Notification} from '../../types.mjs'

const MESSAGE_SIZES = [56, 46, 36]
const TITLED_MESSAGE_SIZES = [40, 34, 28]
const TITLE_SIZE = 24
const TITLE_COLOR = '#eceff1'
const DRAIN_FRAME_MILLISECONDS = 250

/** The strip calls `show` before drawing. */
export class NotificationScreen implements Screen {
    #notification: Notification | undefined
    #scrolling = false
    #phase = 0
    readonly #clock: () => number

    constructor(clock: () => number) {
        this.#clock = clock
    }

    show(notification: Notification | undefined): void {
        this.#notification = notification
    }

    animationMilliseconds(): number | undefined {
        if (!this.#notification) return undefined
        return this.#scrolling ? FRAMES.motionMilliseconds : DRAIN_FRAME_MILLISECONDS
    }

    draw(surface: Surface, deltaTime: number): void {
        const notification = this.#notification
        if (!notification) {
            surface.fill('#101820')
            return
        }

        const now = this.#clock()
        this.#phase += deltaTime
        const {title, message, color} = notification
        surface.fill(verticalGradient(surface, lighten(color, 0.22), color))

        const titleScrolls = title !== undefined && title !== ''
            && drawStripLine(surface, title.toUpperCase(), {centerY: 24, size: TITLE_SIZE, color: TITLE_COLOR, phase: this.#phase})
        const messageScrolls = drawStripLine(surface, message, {
            centerY: title ? 62 : 46,
            size: fittingSize(message, title ? TITLED_MESSAGE_SIZES : MESSAGE_SIZES, surface.width - STRIP_MARGIN * 2),
            phase: this.#phase,
        })
        this.#scrolling = titleScrolls || messageScrolls

        const total = Math.max(1, notification.expiresAt - notification.shownAt)
        drawStripBar(surface, (notification.expiresAt - now) / total, {
            color: TITLE_COLOR,
            track: color,
        })
    }
}
