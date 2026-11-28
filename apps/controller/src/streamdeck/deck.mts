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
    /** True when the input was spent waking the deck and must not also run; a dial acts regardless. */
    onActivity?: (input: DeckInput) => boolean
    listDevices?: () => Promise<StreamDeckDeviceInfo[]>
    openDevice?: (path: string) => Promise<StreamDeck>
    retryMilliseconds?: number
    logger?: Pick<Console, 'log' | 'error'>
}

export async function runDeckLoop({
    layout,
    renderer,
    onActivity,
    listDevices = listStreamDecks,
    openDevice = openStreamDeckPlus,
    retryMilliseconds = 3000,
    logger = console,
}: DeckLoopOptions): Promise<never> {
    let deck: StreamDeck | null = null
    const dispatch = createDispatcher(logger)
    const spentWaking = (input: DeckInput): boolean => onActivity?.(input) === true

    while (true) {
        try {
            const devices = await listDevices()
            const device = findStreamDeckPlus(devices)
            if (!device) {
                await sleep(retryMilliseconds)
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
                    if (spentWaking('key')) return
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
                const selected = amount < 0 ? dial?.left : dial?.right
                for (let count = 0; count < Math.min(10, Math.abs(amount)); count += 1) void dispatch(selected)
                // Queued after the steps, so the dial face reads the value they left.
                void dispatch(() => layout.strip.showDial(controlDefinition.index))
            })
            deck.on('lcdShortPress', (_controlDefinition, position) => {
                log.debug('strip tap', position.x)
                if (spentWaking('strip')) return
                void dispatch(layout.strip.pressAt(position.x))
            })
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
