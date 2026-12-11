import {
    DeviceModelId,
    listStreamDecks,
    openStreamDeck,
    type StreamDeck,
    type StreamDeckDeviceInfo,
} from '@elgato-stream-deck/node'
// A native CommonJS addon: a named import type-checks but throws at load time.
import jpegTurbo from '@julusian/jpeg-turbo'

import type {DeckRenderer} from './renderer.mjs'
import type {StreamDeckLayout} from './grid.mjs'
import {logger as componentLogger} from '../log.mjs'

const log = componentLogger('deck')

const sleep = (milliseconds: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, milliseconds))

// The library's default 4:2:0 chroma smears coloured text and icon edges; full
// chroma at 90 is cleaner and smaller than its quality-95 default.
const JPEG_OPTIONS = {quality: 90, subsampling: jpegTurbo.SAMP_444}

// The deck retains its last image, so a dead controller would leave a live-looking face.
const openStreamDeckPlus = (path: string): Promise<StreamDeck> =>
    openStreamDeck(path, {jpegOptions: JPEG_OPTIONS, resetToLogoOnClose: true})

export function findStreamDeckPlus(devices: StreamDeckDeviceInfo[]): StreamDeckDeviceInfo | undefined {
    return devices.find((device) => device.model === DeviceModelId.PLUS)
}

// A deck whose port has just been powered takes a moment to enumerate; looking
// often for a short while keeps waking from sleep quick.
const WAKE_SEARCH_MILLISECONDS = 10_000
const WAKE_RETRY_MILLISECONDS = 500

export type Dispatch = (run: (() => unknown) | undefined) => Promise<unknown>

export function createDispatcher(logger: Pick<Console, 'error'> = console): Dispatch {
    let queue: Promise<unknown> = Promise.resolve()
    return (run) => {
        if (!run) return queue
        // One encoder tick can emit many events; chaining keeps them in physical order.
        queue = queue
            .then(() => run())
            .catch((error: unknown) => logger.error('action failed', error))
        return queue
    }
}

export type DeckInput = 'key' | 'dial' | 'strip'

export interface DeckLoopOptions {
    layout: StreamDeckLayout
    renderer: DeckRenderer
    /** True if the panel woke. Only touch strip actions are suppressed on wake. */
    onActivity?: (input: DeckInput) => boolean
    /** Settles once the deck's port has power, so a sleeping amp is not searched for a deck that cannot be there. */
    powered?: () => Promise<void>
    listDevices?: () => Promise<StreamDeckDeviceInfo[]>
    openDevice?: (path: string) => Promise<StreamDeck>
    retryMilliseconds?: number
    logger?: Pick<Console, 'log' | 'error'>
}

export async function runDeckLoop({
    layout,
    renderer,
    onActivity,
    powered = () => Promise.resolve(),
    listDevices = listStreamDecks,
    openDevice = openStreamDeckPlus,
    retryMilliseconds = 3000,
    logger = console,
}: DeckLoopOptions): Promise<never> {
    let deck: StreamDeck | null = null
    let wokeAt = 0
    const dispatch = createDispatcher(logger)
    const stripActivity = () => onActivity?.('strip')

    while (true) {
        try {
            const asked = Date.now()
            await powered()
            if (Date.now() - asked >= retryMilliseconds) wokeAt = Date.now()
            const devices = await listDevices()
            const device = findStreamDeckPlus(devices)
            if (!device) {
                const waking = Date.now() - wokeAt < WAKE_SEARCH_MILLISECONDS
                await sleep(waking ? Math.min(WAKE_RETRY_MILLISECONDS, retryMilliseconds) : retryMilliseconds)
                continue
            }

            deck = await openDevice(device.path)
            logger.log(`opened ${deck.PRODUCT_NAME}`)
            await renderer.setDeck(deck)

            // An unplug emits several errors; with no listener left, EventEmitter would throw and kill the daemon.
            deck.on('error', () => {
            })
            const disconnected = new Promise<void>((resolve) => deck?.once('error', () => resolve()))
            deck.on('down', (controlDefinition) => {
                log.debug('down', controlDefinition.type, controlDefinition.index)
                if (controlDefinition.type === 'button') {
                    onActivity?.('key')
                    void dispatch(renderer.pressAt(controlDefinition.index))
                } else if (controlDefinition.type === 'encoder') {
                    onActivity?.('dial')
                    void dispatch(layout.dials[controlDefinition.index]?.press)
                    // Queued after the press, so the dial face reads the value it left.
                    void dispatch(() => layout.strip.showDial(controlDefinition.index))
                }
            })
            deck.on('rotate', (controlDefinition, amount) => {
                log.debug('rotate', controlDefinition.index, amount)
                onActivity?.('dial')
                const dial = layout.dials[controlDefinition.index]
                const turn = dial?.turn
                const steps = Math.min(10, Math.abs(amount))
                if (turn && steps) {
                    void dispatch(() => turn(Math.sign(amount) * steps))
                } else {
                    const selected = amount < 0 ? dial?.left : dial?.right
                    for (let count = 0; count < steps; count += 1) void dispatch(selected)
                }
                // Queued after the steps, so the dial face reads the value they left.
                void dispatch(() => layout.strip.showDial(controlDefinition.index))
            })
            deck.on('lcdShortPress', (_controlDefinition, position) => {
                log.debug('strip tap', position.x)
                if (stripActivity()) return
                void dispatch(layout.strip.pressAt(position.x))
            })
            deck.on('lcdLongPress', stripActivity)
            deck.on('lcdSwipe', stripActivity)
            await disconnected
        } catch (error) {
            logger.error('Stream Deck unavailable', error)
        } finally {
            renderer.clearDeck(deck)
            try {
                await deck?.close()
            } catch {
            }
            deck = null
        }
        await sleep(retryMilliseconds)
    }
}
