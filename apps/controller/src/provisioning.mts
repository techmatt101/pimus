import {readFileSync} from 'node:fs'

import {logger} from './log.mjs'
import type {ControllerConfig, ProvisioningStatus} from './types.mjs'
import {LedRenderer} from './voice/led-renderer.mjs'
import {PROVISIONING_FACES} from './voice/led-states.mjs'
import {Dark} from './voice/leds/dark.mjs'
import {Xvf3800Device} from './voice/xvf3800-device.mjs'

const log = logger('provisioning')

// Written by tasks/main.yml, which restarts the controller each time it changes;
// on a tmpfs, so a reboot is the end of it too.
export const PROVISIONING_FLAG = '/run/smartamp-provisioning'

export function readProvisioning(path = PROVISIONING_FLAG): ProvisioningStatus | null {
    try {
        return readFileSync(path, 'utf8').trim() === 'failed' ? 'failed' : 'updating'
    } catch {
        return null
    }
}

export interface ProvisioningSurface {
    releasePanel(): Promise<void>

    run(): Promise<never>
}

/**
 * The controller's other mode, run instead of the app while a provision holds
 * the flag: the ring and the strip say so, and nothing else is started.
 */
export function runProvisioning(config: ControllerConfig, status: ProvisioningStatus, surface: ProvisioningSurface | null): Promise<never> {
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

    const shutdown = (): void => {
        void Promise.race([
            Promise.all([surface?.releasePanel(), ring?.show(new Dark())]),
            new Promise((resolve) => setTimeout(resolve, 1500)),
        ]).finally(() => process.exit(0))
    }
    process.once('SIGTERM', shutdown)
    process.once('SIGINT', shutdown)

    ring?.start()
    void ring?.show(PROVISIONING_FACES[status])
    return surface ? surface.run() : new Promise(() => {
    })
}
