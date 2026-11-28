import {readFileSync, statSync} from 'node:fs'

import {keepAlive, releaseOnExit} from './lifecycle.mjs'
import {logger} from './log.mjs'
import type {ControllerConfig, ProvisioningStatus} from './types.mjs'
import {LedRenderer} from './voice/led-renderer.mjs'
import {PROVISIONING_FACES} from './voice/led-states.mjs'
import {Dark} from './voice/leds/dark.mjs'
import {Xvf3800Device} from './voice/xvf3800-device.mjs'

const log = logger('provisioning')

// Written by tasks/main.yml, which restarts the controller each time its word changes and
// touches it as the run moves on; on a tmpfs, so a reboot clears it.
export const PROVISIONING_FLAG = '/run/smartamp-provisioning'

export const STALL_MILLISECONDS = 15 * 60_000

const POLL_MILLISECONDS = 5000

export interface ProvisioningWatchOptions {
    path?: string
    stallMilliseconds?: number
    wallClock?: () => number
    monotonicClock?: () => number
}

export class ProvisioningWatch {
    readonly #path: string
    readonly #stallMilliseconds: number
    readonly #wallClock: () => number
    readonly #monotonicClock: () => number
    #touchedAt: number | null = null
    #quietSince = 0

    constructor({
        path = PROVISIONING_FLAG,
        stallMilliseconds = STALL_MILLISECONDS,
        wallClock = Date.now,
        monotonicClock = () => performance.now(),
    }: ProvisioningWatchOptions = {}) {
        this.#path = path
        this.#stallMilliseconds = stallMilliseconds
        this.#wallClock = wallClock
        this.#monotonicClock = monotonicClock
    }

    /** Null when no provision is running. */
    status(): ProvisioningStatus | null {
        let word: string
        let touchedAt: number
        try {
            word = readFileSync(this.#path, 'utf8').trim()
            touchedAt = statSync(this.#path).mtimeMs
        } catch {
            return null
        }
        if (word === 'failed') return 'failed'

        // A Pi has no clock battery and NTP steps the time mid-run, so the flag's age is taken
        // from the wall clock once, at first sight, and counted on the monotonic clock after.
        const now = this.#monotonicClock()
        if (touchedAt !== this.#touchedAt) {
            this.#quietSince = this.#touchedAt === null ? now - Math.max(0, this.#wallClock() - touchedAt) : now
            this.#touchedAt = touchedAt
        }
        return now - this.#quietSince >= this.#stallMilliseconds ? 'stalled' : 'updating'
    }
}

export interface ProvisioningSurface {
    releasePanel(): Promise<void>

    run(): Promise<never>
}

export function runProvisioning(
    config: ControllerConfig,
    watch: ProvisioningWatch,
    createSurface: (status: () => ProvisioningStatus) => ProvisioningSurface | null,
): Promise<never> {
    let status = watch.status() ?? 'updating'
    log.info(`provisioning mode: ${status}`)
    const ring = config.respeaker?.enabled
        ? new LedRenderer({
            device: new Xvf3800Device({
                vendorId: Number(config.respeaker.vendor_id),
                productId: Number(config.respeaker.product_id),
            }),
            brightness: config.respeaker.brightness ?? 64,
        })
        : null
    const surface = createSurface(() => status)

    releaseOnExit(() => Promise.all([surface?.releasePanel(), ring?.show(new Dark())]))

    ring?.start()
    void ring?.show(PROVISIONING_FACES[status])
    // A flag removed by hand keeps the last face: leaving this mode takes a restart.
    setInterval(() => {
        const next = watch.status() ?? status
        if (next === status) return
        status = next
        log.info(`provisioning mode: ${status}`)
        void ring?.show(PROVISIONING_FACES[status])
    }, POLL_MILLISECONDS)
    return surface ? surface.run() : keepAlive()
}
