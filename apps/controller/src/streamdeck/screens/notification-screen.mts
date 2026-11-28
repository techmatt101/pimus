import {type Image, loadImage} from '@napi-rs/canvas'

import {lighten} from '../color.mjs'
import {drawClipped, drawSpinner, fittingSize, type Surface, verticalGradient} from '../surface.mjs'
import {FRAMES} from '../frames.mjs'
import {drawStripBar, drawStripLine, type Screen, STRIP_MARGIN} from './screen.mjs'
import type {Notification} from '../../types.mjs'

const MESSAGE_SIZES = [56, 46, 36]
const TITLED_MESSAGE_SIZES = [40, 34, 28]
const TITLE_SIZE = 24
const TITLE_COLOR = '#eceff1'
const DRAIN_FRAME_MILLISECONDS = 250
const PHOTO_WIDTH = 178
const SPINNER_RADIUS = 12

type Photo = Image | 'loading' | 'missing'

/** The strip calls `show` before drawing. */
export class NotificationScreen implements Screen {
    #notification: Notification | undefined
    readonly #photos = new WeakMap<Notification, Photo>()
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
        const notification = this.#notification
        if (!notification) return undefined
        const moving = this.#scrolling || this.#photos.get(notification) === 'loading'
        return moving ? FRAMES.motionMilliseconds : DRAIN_FRAME_MILLISECONDS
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

        const photo = this.#photo(notification)
        const left = photo === 'missing' ? STRIP_MARGIN : PHOTO_WIDTH + STRIP_MARGIN
        const width = surface.width - left - STRIP_MARGIN
        if (photo !== 'missing') drawPhoto(surface, photo, this.#phase)
        const placed = photo === 'missing' ? {} : {left, width}

        const titleScrolls = title !== ''
            && drawStripLine(surface, title.toUpperCase(), {centerY: 24, size: TITLE_SIZE, color: TITLE_COLOR, phase: this.#phase, ...placed})
        const messageScrolls = drawStripLine(surface, message, {
            centerY: title ? 62 : 46,
            size: fittingSize(message, title ? TITLED_MESSAGE_SIZES : MESSAGE_SIZES, width),
            phase: this.#phase,
            ...placed,
        })
        this.#scrolling = titleScrolls || messageScrolls

        const total = Math.max(1, notification.expiresAt - notification.shownAt)
        drawStripBar(surface, (notification.expiresAt - now) / total, {
            color: TITLE_COLOR,
            track: color,
        })
    }

    // Decoded on first sight; the next frame paints whatever has arrived.
    #photo(notification: Notification): Photo {
        const known = this.#photos.get(notification)
        if (known) return known
        if (!notification.image) return 'missing'
        this.#photos.set(notification, 'loading')
        void notification.image
            .then<Photo>((bytes) => (bytes ? loadImage(Buffer.from(bytes)) : 'missing'))
            .catch((): Photo => 'missing')
            .then((photo) => this.#photos.set(notification, photo))
        return 'loading'
    }
}

function drawPhoto(surface: Surface, photo: Image | 'loading', phase: number): void {
    const {ctx, height} = surface
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, PHOTO_WIDTH, height)
    if (photo === 'loading') {
        drawSpinner(surface, phase, PHOTO_WIDTH / 2, height / 2, SPINNER_RADIUS)
        return
    }
    const scale = Math.max(PHOTO_WIDTH / photo.width, height / photo.height)
    const drawnWidth = photo.width * scale
    const drawnHeight = photo.height * scale
    drawClipped(surface, 0, 0, PHOTO_WIDTH, height, () => {
        ctx.drawImage(photo, (PHOTO_WIDTH - drawnWidth) / 2, (height - drawnHeight) / 2, drawnWidth, drawnHeight)
    })
}
