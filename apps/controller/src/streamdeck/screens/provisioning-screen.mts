import {drawIcon, drawText, measureText, type Surface} from '../surface.mjs'
import {type Screen, STRIP_HEIGHT, STRIP_WIDTH} from './screen.mjs'
import type {IconName} from '../icon-set.mjs'
import type {ProvisioningStatus} from '../../types.mjs'

const FRAME_MILLISECONDS = 50
const TURN_MILLISECONDS = 1600
const SWEEP_MILLISECONDS = 1800

const TITLE_SIZE = 40
const TITLE_Y = 38
const ICON_SIZE = 38
const ICON_GAP = 18

const CAPTION_SIZE = 17
const CAPTION_Y = 74
const CAPTION_COLOR = '#90a4ae'

const BAR_HEIGHT = 6
const BAR_SEGMENT = 180

const FACES: Readonly<Record<ProvisioningStatus, { title: string; caption: string; icon: IconName; color: string; track: string }>> = {
    updating: {
        title: 'UPDATING',
        caption: 'AUDIO PAUSED UNTIL PROVISIONING FINISHES',
        icon: 'restart',
        color: '#ffab00',
        track: '#2b1d00',
    },
    failed: {
        title: 'UPDATE FAILED',
        caption: 'AUDIO STOPPED · PROVISION AGAIN OR REBOOT',
        icon: 'alert',
        color: '#d50000',
        track: '#2b0000',
    },
}

/** The whole strip while the controller is in provisioning mode. */
export class ProvisioningScreen implements Screen {
    readonly #status: ProvisioningStatus
    #phase = 0

    constructor(status: ProvisioningStatus) {
        this.#status = status
    }

    animationMilliseconds(): number | undefined {
        return this.#status === 'updating' ? FRAME_MILLISECONDS : undefined
    }

    draw(surface: Surface, deltaTime: number): void {
        const {title, caption, icon, color, track} = FACES[this.#status]
        const moving = this.#status === 'updating'
        this.#phase += deltaTime
        surface.fill('#000000')

        const width = ICON_SIZE + ICON_GAP + measureText(title, TITLE_SIZE)
        const start = (STRIP_WIDTH - width) / 2
        drawIcon(surface, icon, {
            x: start + ICON_SIZE / 2,
            y: TITLE_Y,
            size: ICON_SIZE,
            color,
            rotate: moving ? (this.#phase % TURN_MILLISECONDS) / TURN_MILLISECONDS : 0,
        })
        drawText(surface, title, {x: start + ICON_SIZE + ICON_GAP, y: TITLE_Y, size: TITLE_SIZE, align: 'left'})
        drawText(surface, caption, {x: STRIP_WIDTH / 2, y: CAPTION_Y, size: CAPTION_SIZE, color: CAPTION_COLOR})

        const {ctx} = surface
        const top = STRIP_HEIGHT - BAR_HEIGHT
        ctx.fillStyle = moving ? track : color
        ctx.fillRect(0, top, STRIP_WIDTH, BAR_HEIGHT)
        if (!moving) return
        const left = ((this.#phase % SWEEP_MILLISECONDS) / SWEEP_MILLISECONDS) * (STRIP_WIDTH + BAR_SEGMENT) - BAR_SEGMENT
        ctx.fillStyle = color
        ctx.fillRect(left, top, BAR_SEGMENT, BAR_HEIGHT)
    }
}
