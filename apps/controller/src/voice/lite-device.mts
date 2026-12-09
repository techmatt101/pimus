// The command numbers are the ReSpeaker Lite custom firmware's (3.0.0 and later);
// Seeed's own USB firmware has no host control and stalls every request.

import {logger as componentLogger, type Logger} from '../log.mjs'
import type {LedDevice, LedFrame, UsbDeviceFinder, VoiceSensing, VoiceSensor} from '../types.mjs'
import {LedEffect} from '../types.mjs'
import {UsbControl} from './usb-control.mjs'

type CommandName = 'VERSION' | 'LED_EFFECT' | 'LED_BRIGHTNESS' | 'LED_COLOR' | 'AGC_VOICE'

// [resourceId, command]
const COMMANDS: Readonly<Record<CommandName, readonly [number, number]>> = Object.freeze({
    VERSION: [48, 0],
    LED_EFFECT: [20, 12],
    LED_BRIGHTNESS: [20, 13],
    LED_COLOR: [20, 16],
    AGC_VOICE: [100, 11],
} as const)

const STATUS_READY = 0
// The canceller's tile answers "ask again" for a moment after start-up.
const STATUS_RETRY = 64
const READ_RETRY_MILLISECONDS = 10
const READ_ATTEMPTS = 6

// How libusb names a request the firmware has no answer for. A development
// build refuses every request for its first 20 s, so a refusal is asked about
// again rather than taken for Seeed's firmware.
const STALLED = 'LIBUSB_TRANSFER_STALL'
const REFUSAL_RETRY_MILLISECONDS = 5000

// The board has one LED where a face paints twelve.
const SHOWN_LED = 0

// The firmware's gain control counts a frame as voice above this.
const VOICE_THRESHOLD = 0.5

const delay = (milliseconds: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, milliseconds))

const byte = (value: number): Buffer => Buffer.from([Math.max(0, Math.min(255, Math.round(value)))])

function colour(value: number): Buffer {
    const payload = Buffer.alloc(4)
    payload.writeUInt32LE(value & 0xFFFFFF)
    return payload
}

export interface LiteDeviceOptions {
    vendorId: number
    productId: number
    findDevice?: UsbDeviceFinder | null
    now?: () => number
    logger?: Logger
}

export class LiteDevice implements LedDevice, VoiceSensor {
    readonly #usb: UsbControl
    readonly #now: () => number
    readonly #logger: Logger
    #written = new Map<CommandName, string>()
    #version: string | null = null
    #announced: string | null = null
    #verified = false
    #refusal: Error | null = null
    #refusedAt = 0

    constructor({vendorId, productId, findDevice = null, now = Date.now, logger = componentLogger('respeaker')}: LiteDeviceOptions) {
        this.#usb = new UsbControl({vendorId, productId, findDevice, onReset: () => this.#reset()})
        this.#now = now
        this.#logger = logger
    }

    apply(frame: LedFrame): Promise<void> {
        return this.#usb.queued(() => this.#applyFrame(frame))
    }

    // A power-cycled board comes back with its LED dark and nothing it was sent.
    reattach(): void {
        void this.#usb.queued(async () => {
            this.#refusal = null
            this.#usb.forget()
        })
    }

    sense(): Promise<VoiceSensing> {
        return this.#usb.queued(() => this.#senseVoice())
    }

    #reset(): void {
        this.#written.clear()
        this.#version = null
        this.#verified = false
    }

    async #read(name: CommandName, length: number): Promise<Buffer | null> {
        const [resourceId, command] = COMMANDS[name]
        for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
            if (attempt > 0) await delay(READ_RETRY_MILLISECONDS)
            const answer = await this.#usb.read(resourceId, command, length + 1)
            if (!answer || answer.length < length + 1) return null
            if (answer[0] === STATUS_RETRY) continue
            return answer[0] === STATUS_READY ? answer.subarray(1) : null
        }
        return null
    }

    async #answering(): Promise<void> {
        if (this.#version) return
        if (this.#refusal && this.#now() - this.#refusedAt < REFUSAL_RETRY_MILLISECONDS) throw this.#refusal
        let version: Buffer | null
        try {
            version = await this.#read('VERSION', 3)
        } catch (error) {
            if (!String(error).includes(STALLED)) throw error
            version = null
        }
        if (!version) {
            this.#refusal = new Error(
                'the ReSpeaker Lite refuses host control: it needs the custom firmware, or is still starting')
            this.#refusedAt = this.#now()
            throw this.#refusal
        }
        this.#version = [...version].join('.')
        this.#refusal = null
        if (this.#version === this.#announced) return
        this.#announced = this.#version
        this.#logger.info(`ReSpeaker Lite firmware ${this.#version} answers host control`)
    }

    async #writeChanged(name: CommandName, payload: Buffer): Promise<void> {
        const signature = payload.toString('hex')
        if (this.#written.get(name) === signature) return
        const [resourceId, command] = COMMANDS[name]
        await this.#usb.write(resourceId, command, payload)
        this.#written.set(name, signature)
    }

    async #applyFrame(frame: LedFrame): Promise<void> {
        await this.#answering()
        const shown = frame.effect === LedEffect.Off ? undefined : frame.ring?.[SHOWN_LED]
        const effect = byte(shown === undefined ? LedEffect.Off : LedEffect.Solid)
        const brightness = byte(frame.brightness)
        await this.#writeChanged('LED_BRIGHTNESS', brightness)
        if (shown !== undefined) await this.#writeChanged('LED_COLOR', colour(shown))
        // Effect written last, so the firmware never shows it in the previous colour.
        await this.#writeChanged('LED_EFFECT', effect)
        await this.#verify(brightness, effect)
    }

    // The firmware acknowledges a write it refuses, so the first frame on a handle is read back.
    async #verify(brightness: Buffer, effect: Buffer): Promise<void> {
        if (this.#verified) return
        const [readBrightness, readEffect] = [await this.#read('LED_BRIGHTNESS', 1), await this.#read('LED_EFFECT', 1)]
        if (!readBrightness?.equals(brightness) || !readEffect?.equals(effect)) {
            this.#usb.forget()
            throw new Error('the ReSpeaker Lite did not keep the LED frame it was sent')
        }
        this.#verified = true
    }

    async #senseVoice(): Promise<VoiceSensing> {
        await this.#answering()
        const voice = (await this.#read('AGC_VOICE', 8))?.readFloatLE(0) ?? 0
        return {direction: null, energy: voice > VOICE_THRESHOLD ? voice : 0}
    }
}
