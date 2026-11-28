import {logger as componentLogger, type Logger} from '../log.mjs'
import type {HomeAssistantService, Notification, NotificationFeed} from '../types.mjs'

const NOTIFY_EVENT = 'smartamp_notify'

const DEFAULT_SECONDS = 8
const MAX_SECONDS = 120
const DEFAULT_COLOR = '#4527a0'
const MAX_QUEUED = 8
const MAX_MESSAGE = 120
const CAMERA_ENTITY = /^camera\.[a-z0-9_]+$/

interface PendingNotification {
    title: string
    message: string
    color: string
    image: Promise<Uint8Array | undefined> | undefined
    milliseconds: number
}

export interface NotificationCenterOptions {
    ha: HomeAssistantService
    onChange?: () => void
    logger?: Logger
}

export class NotificationCenter implements NotificationFeed {
    readonly #ha: HomeAssistantService
    readonly #onChange: () => void
    readonly #logger: Logger
    readonly #pending: PendingNotification[] = []
    #showing: Notification | null = null
    #listening = false

    constructor({
                    ha,
                    onChange = () => {
                    },
                    logger = componentLogger('notifications'),
                }: NotificationCenterOptions) {
        this.#ha = ha
        this.#onChange = onChange
        this.#logger = logger
    }

    start(): void {
        if (this.#listening) return
        this.#listening = true
        this.#ha.listen(NOTIFY_EVENT, (data) => {
            const queued = this.post(data)
            if (queued) this.#logger.info(`${NOTIFY_EVENT} "${queued}"`)
        })
    }

    post(data: Record<string, unknown>): string | undefined {
        const message = (text(data.message) || text(data.title)).slice(0, MAX_MESSAGE)
        const camera = this.#camera(data.camera)
        if (!message && !camera) {
            this.#logger.info(`${NOTIFY_EVENT} carried no message; ignored`)
            return undefined
        }
        if (this.#pending.length >= MAX_QUEUED) {
            this.#logger.info(`${NOTIFY_EVENT} queue is full; dropped "${message || camera}"`)
            return undefined
        }
        const seconds = Number(data.seconds)
        this.#pending.push({
            // With only one of title/message given, that text is the message.
            title: text(data.message) ? text(data.title) : '',
            message,
            color: text(data.color) || DEFAULT_COLOR,
            // Taken now rather than when the banner reaches the strip, so a queued doorbell shows who rang.
            image: camera ? this.#ha.snapshot(camera) : undefined,
            milliseconds: (Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, MAX_SECONDS) : DEFAULT_SECONDS) * 1000,
        })
        this.#onChange()
        return message || camera
    }

    #camera(value: unknown): string | undefined {
        const camera = text(value)
        if (!camera) return undefined
        if (CAMERA_ENTITY.test(camera)) return camera
        this.#logger.info(`${NOTIFY_EVENT} camera "${camera}" is not a camera entity; showing the text alone`)
        return undefined
    }

    // A banner's clock starts when it is first drawn, so none shows for less than its time.
    current(now: number): Notification | undefined {
        if (this.#showing && now >= this.#showing.expiresAt) this.#showing = null
        if (!this.#showing) {
            const next = this.#pending.shift()
            if (next) {
                this.#showing = {
                    title: next.title,
                    message: next.message,
                    color: next.color,
                    ...(next.image ? {image: next.image} : {}),
                    shownAt: now,
                    expiresAt: now + next.milliseconds,
                }
            }
        }
        return this.#showing ?? undefined
    }

    dismiss(): void {
        if (!this.#showing) return
        this.#showing = null
        this.#onChange()
    }
}

function text(value: unknown): string {
    return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}
