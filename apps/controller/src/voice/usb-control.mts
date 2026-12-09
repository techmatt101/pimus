// Vendor control transfers on endpoint 0, in the framing both arrays' XMOS firmware answers.

import type {UsbControlDevice, UsbDeviceFinder} from '../types.mjs'

const WRITE_REQUEST = 0x40
const READ_REQUEST = 0xC0
const READ_BIT = 0x80

export interface UsbControlOptions {
    vendorId: number
    productId: number
    findDevice?: UsbDeviceFinder | null
    onReset?: () => void
}

export class UsbControl {
    readonly vendorId: number
    readonly productId: number
    #findDevice: UsbDeviceFinder | null
    #device: UsbControlDevice | null = null
    readonly #onReset: () => void
    // Reads answer over two exchanges with the servicer, so a frame written
    // between them would be handed back as the read's payload.
    #transfers: Promise<unknown> = Promise.resolve()

    constructor({
                    vendorId, productId, findDevice = null, onReset = () => {
        },
                }: UsbControlOptions) {
        this.vendorId = vendorId
        this.productId = productId
        this.#findDevice = findDevice
        this.#onReset = onReset
    }

    async connect(): Promise<UsbControlDevice> {
        if (!this.#findDevice) {
            // Lazy, so tests and LED-free deployments never load libusb.
            const {findByIds} = await import('usb')
            this.#findDevice = findByIds as unknown as UsbDeviceFinder
        }
        const device = this.#findDevice(this.vendorId, this.productId)
        if (!device) {
            throw new Error(`ReSpeaker ${this.vendorId.toString(16).padStart(4, '0')}:${this.productId.toString(16).padStart(4, '0')} not found`)
        }
        device.open()
        device.timeout = 8000
        this.#device = device
        // A fresh handle may be a re-enumerated device that kept nothing it was sent.
        this.#onReset()
        return device
    }

    async write(resourceId: number, command: number, payload: Buffer): Promise<void> {
        await this.#transfer(WRITE_REQUEST, command, resourceId, payload)
    }

    /** The reply with its leading status byte, or null when the device sent none. */
    read(resourceId: number, command: number, length: number): Promise<Buffer | null> {
        return this.#transfer(READ_REQUEST, command | READ_BIT, resourceId, length)
    }

    forget(): void {
        try {
            this.#device?.close()
        } catch {
        }
        this.#device = null
        this.#onReset()
    }

    queued<T>(action: () => Promise<T>): Promise<T> {
        const result = this.#transfers.then(action, action)
        this.#transfers = result.catch(() => undefined)
        return result
    }

    async #transfer(
        requestType: number,
        command: number,
        resourceId: number,
        payload: Buffer | number,
    ): Promise<Buffer | null> {
        const device = this.#device ?? await this.connect()
        try {
            return await new Promise<Buffer | null>((resolve, reject) => {
                device.controlTransfer(requestType, 0, command, resourceId, payload,
                    (error: unknown, answer?: Buffer | number) => {
                        if (error) reject(error instanceof Error ? error : new Error(String(error)))
                        else resolve(Buffer.isBuffer(answer) ? answer : null)
                    })
            })
        } catch (error) {
            this.forget()
            throw error
        }
    }
}
