// The protocol constants and the 2886:001a device match are dictated by the XMOS firmware.

import type {LedDevice, LedFrame, UsbDeviceFinder, VoiceSensing, VoiceSensor} from '../types.mjs'
import {UsbControl} from './usb-control.mjs'

export type DataType = 'uint8' | 'uint32'
export type CommandName =
    | 'LED_EFFECT'
    | 'LED_BRIGHTNESS'
    | 'LED_SPEED'
    | 'LED_COLOR'
    | 'LED_DOA_COLOR'
    | 'LED_RING_COLOR'

// [resourceId, command, payload type]. The full LED set is the device's protocol;
// only brightness, ring colour, and effect are written.
export const COMMANDS: Readonly<Record<CommandName, readonly [number, number, DataType]>> =
    Object.freeze({
        LED_EFFECT: [20, 12, 'uint8'],
        LED_BRIGHTNESS: [20, 13, 'uint8'],
        LED_SPEED: [20, 15, 'uint8'],
        LED_COLOR: [20, 16, 'uint32'],
        LED_DOA_COLOR: [20, 17, 'uint32'],
        LED_RING_COLOR: [20, 19, 'uint32'],
    } as const)

export type ReadName = 'AEC_SPENERGY_VALUES' | 'AUDIO_MGR_SELECTED_AZIMUTHS'

// [resourceId, command, float count]
export const READS: Readonly<Record<ReadName, readonly [number, number, number]>> =
    Object.freeze({
        AEC_SPENERGY_VALUES: [33, 80, 4],
        AUDIO_MGR_SELECTED_AZIMUTHS: [35, 11, 2],
    } as const)

// A read answers with a status byte first; until it is ready the payload is the
// previous command's and must be discarded. The servicer advances every few
// milliseconds, so immediate retries never succeed.
const STATUS_READY = 0
const READ_RETRY_MILLISECONDS = 3
const READ_ATTEMPTS = 6

// Both reads are per beam: the auto-select beam follows the talker, and the
// processed azimuth is the DSP's pick between fixed beams, NaN without speech.
const AUTO_SELECT_BEAM = 3
const PROCESSED_AZIMUTH = 0

const delay = (milliseconds: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, milliseconds))

export const clampByte = (value: number): number =>
    Math.max(0, Math.min(255, Math.round(Number(value))))

export function encodePayload(dataType: DataType, values: readonly number[]): Buffer {
    if (dataType === 'uint8') return Buffer.from(values.map(clampByte))
    const payload = Buffer.alloc(values.length * 4)
    values.forEach((value, index) => payload.writeUInt32LE(Number(value) >>> 0, index * 4))
    return payload
}

export interface Xvf3800Options {
    vendorId: number
    productId: number
    findDevice?: UsbDeviceFinder | null
}

export class Xvf3800Device implements LedDevice, VoiceSensor {
    readonly #usb: UsbControl
    #written = new Map<CommandName, string>()

    constructor(options: Xvf3800Options) {
        this.#usb = new UsbControl({...options, onReset: () => this.#written.clear()})
    }

    async write(name: CommandName, values: readonly number[]): Promise<void> {
        const [resourceId, command, dataType] = COMMANDS[name]
        await this.#usb.write(resourceId, command, encodePayload(dataType, values))
    }

    async read(name: ReadName): Promise<number[] | null> {
        const [resourceId, command, count] = READS[name]
        for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
            if (attempt > 0) await delay(READ_RETRY_MILLISECONDS)
            const answer = await this.#usb.read(resourceId, command, count * 4 + 1)
            if (!answer || answer.length < count * 4 + 1) continue
            if (answer[0] !== STATUS_READY) continue
            return Array.from({length: count}, (_, index) => answer.readFloatLE(1 + index * 4))
        }
        return null
    }

    apply(frame: LedFrame): Promise<void> {
        return this.#usb.queued(() => this.#applyFrame(frame))
    }

    // A power-cycled device reboots into firmware defaults without the stale
    // handle ever erroring, since nothing transfers while the face is unchanged.
    reattach(): void {
        void this.#usb.queued(async () => this.#usb.forget())
    }

    sense(): Promise<VoiceSensing> {
        return this.#usb.queued(() => this.#senseVoice())
    }

    async #writeChanged(name: CommandName, values: readonly number[]): Promise<void> {
        const signature = values.join(',')
        if (this.#written.get(name) === signature) return
        await this.write(name, values)
        this.#written.set(name, signature)
    }

    async #applyFrame(frame: LedFrame): Promise<void> {
        await this.#writeChanged('LED_BRIGHTNESS', [clampByte(frame.brightness)])
        if (frame.ring) await this.#writeChanged('LED_RING_COLOR', frame.ring)
        // Effect written last, so the firmware never runs it with the previous colours.
        await this.#writeChanged('LED_EFFECT', [frame.effect])
    }

    async #senseVoice(): Promise<VoiceSensing> {
        const energies = await this.read('AEC_SPENERGY_VALUES')
        const azimuths = await this.read('AUDIO_MGR_SELECTED_AZIMUTHS')
        const energy = energies?.[AUTO_SELECT_BEAM]
        const azimuth = azimuths?.[PROCESSED_AZIMUTH]
        return {
            direction: azimuth !== undefined && Number.isFinite(azimuth) ? azimuth : null,
            energy: energy !== undefined && Number.isFinite(energy) ? Math.max(0, energy) : 0,
        }
    }
}
