import {type Image, loadImage} from '@napi-rs/canvas'

import {drawSpinner, type Surface} from '../surface.mjs'
import {FRAMES} from '../frames.mjs'
import {drawStripLine, type Screen, type ScreenHost} from './screen.mjs'
import type {CameraConfig, CameraView, HomeAssistantService} from '../../types.mjs'

const BACKGROUND = '#000000'
const SPINNER_RADIUS = 12
const MISSING_SIZE = 26
const MISSING_COLOR = '#90a4ae'

type Photo = Image | 'loading' | 'missing'

interface Showing {
    camera: CameraConfig
    photo: Photo
}

/** One camera's still, whole and at the strip's full height, from one toggle to the next. */
export class CameraScreen implements Screen, CameraView {
    readonly #ha: HomeAssistantService
    readonly #onChange: () => void
    #host: ScreenHost | null = null
    #showing: Showing | null = null
    #phase = 0

    constructor(ha: HomeAssistantService, onChange: () => void) {
        this.#ha = ha
        this.#onChange = onChange
    }

    isOpen(entity: string): boolean {
        return this.#showing?.camera.entity === entity
    }

    toggle(camera: CameraConfig): void {
        if (this.isOpen(camera.entity)) this.#close()
        else this.#open(camera)
    }

    applies(): boolean {
        return this.#showing !== null
    }

    mount(host: ScreenHost): void {
        this.#host = host
    }

    // The strip unmounts when the panel sleeps; a still kept until then would be stale on waking.
    unmount(): void {
        this.#host = null
        if (this.#showing) this.#close()
    }

    pressAt(): () => void {
        return () => this.#close()
    }

    animationMilliseconds(): number | undefined {
        return this.#showing?.photo === 'loading' ? FRAMES.motionMilliseconds : undefined
    }

    draw(surface: Surface, deltaTime: number): void {
        this.#phase += deltaTime
        surface.fill(BACKGROUND)
        if (!this.#showing) return
        const {camera, photo} = this.#showing
        if (photo === 'loading') {
            drawSpinner(surface, this.#phase, surface.width / 2, surface.height / 2, SPINNER_RADIUS)
        } else if (photo === 'missing') {
            drawStripLine(surface, `NO PICTURE FROM ${camera.label.toUpperCase()}`, {
                centerY: surface.height / 2,
                size: MISSING_SIZE,
                color: MISSING_COLOR,
            })
        } else {
            const scale = Math.min(surface.width / photo.width, surface.height / photo.height)
            const width = photo.width * scale
            const height = photo.height * scale
            surface.ctx.drawImage(photo, (surface.width - width) / 2, (surface.height - height) / 2, width, height)
        }
    }

    #open(camera: CameraConfig): void {
        const showing: Showing = {camera, photo: 'loading'}
        this.#showing = showing
        this.#phase = 0
        void this.#ha.snapshot(camera.entity)
            .then<Photo>((bytes) => (bytes ? loadImage(Buffer.from(bytes)) : 'missing'))
            .catch((): Photo => 'missing')
            .then((photo) => {
                if (this.#showing !== showing) return
                showing.photo = photo
                this.#host?.invalidate()
            })
        this.#changed()
    }

    #close(): void {
        this.#showing = null
        this.#changed()
    }

    #changed(): void {
        this.#host?.invalidate()
        this.#onChange()
    }
}
