import {loadImage} from '@napi-rs/canvas'

import {isRecord} from '../json.mjs'
import type {RemoteTileFace, RemoteTileFeed} from '../types.mjs'
import {
    REMOTE_SLOT_COUNT,
    USB_REMOTE_TIMEOUT_MS,
    USB_REMOTE_VERSION,
    type UsbRemoteReply,
} from './usb-protocol.mjs'

const PNG_HEADER = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const MAX_IMAGE_LENGTH = 80 * 1024
const MAX_PENDING = 16

interface UsbRemoteSessionOptions {
    onChange: () => void
    send: (reply: UsbRemoteReply) => void
}

export class UsbRemoteSession implements RemoteTileFeed {
    readonly #options: UsbRemoteSessionOptions
    #lastPing: number | null = null
    #revision = 0
    #nested = false
    #tiles: (RemoteTileFace | undefined)[] = []
    #generation = 0
    #pending = 0
    #updates = Promise.resolve()

    constructor(options: UsbRemoteSessionOptions) {
        this.#options = options
    }

    tile(slot: number): RemoteTileFace | undefined {
        return this.#tiles[slot]
    }

    press(slot: number): void {
        if (this.#tiles[slot]) this.#options.send({type: 'press', slot, revision: this.#revision})
    }

    back(): boolean {
        if (!this.#nested) return false
        this.#options.send({type: 'back', revision: this.#revision})
        return true
    }

    reset(): void {
        this.#generation++
        this.#lastPing = null
        this.#revision = 0
        this.#nested = false
        if (this.#tiles.length) {
            this.#tiles = []
            this.#options.onChange()
        }
    }

    expire(now: number): void {
        if (this.#lastPing !== null && now - this.#lastPing >= USB_REMOTE_TIMEOUT_MS) this.reset()
    }

    receive(line: string, now: number): void {
        const message = parse(line)
        if (!message) return

        if (message.type === 'hello') {
            this.reset()
            if (message.version !== USB_REMOTE_VERSION) {
                this.#options.send({type: 'error', code: 'version'})
                return
            }
            this.#lastPing = now
            this.#options.send({type: 'welcome', version: USB_REMOTE_VERSION, slots: REMOTE_SLOT_COUNT})
            return
        }
        if (this.#lastPing === null) return
        if (message.type === 'ping') {
            this.#lastPing = now
            this.#options.send({type: 'pong'})
            return
        }
        if (this.#pending >= MAX_PENDING) {
            this.reset()
            return
        }

        const generation = this.#generation
        this.#pending++
        this.#updates = this.#updates.then(async () => {
            try {
                if (generation === this.#generation) await this.#update(message, generation)
            } catch {
                if (generation === this.#generation) this.#options.send({type: 'error', code: 'message'})
            } finally {
                this.#pending--
            }
        })
    }

    async #update(message: Record<string, unknown>, generation: number): Promise<void> {
        const {revision} = message
        if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) {
            throw new Error('Invalid page revision')
        }
        if (message.type === 'page' && revision > this.#revision) {
            if (!Array.isArray(message.tiles) || message.tiles.length !== REMOTE_SLOT_COUNT) {
                throw new Error('Invalid page')
            }
            const tiles = await Promise.all(message.tiles.map(decodeFace))
            if (generation !== this.#generation) return
            this.#revision = revision
            this.#nested = message.nested === true
            this.#tiles = tiles
            this.#options.onChange()
        } else if (message.type === 'tile' && revision === this.#revision) {
            const {slot} = message
            if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= REMOTE_SLOT_COUNT) {
                throw new Error('Invalid slot')
            }
            const face = await decodeFace(message.face)
            if (generation !== this.#generation) return
            this.#tiles[slot] = face
            this.#options.onChange()
        }
    }
}

function parse(line: string): Record<string, unknown> | null {
    try {
        const value: unknown = JSON.parse(line)
        return isRecord(value) ? value : null
    } catch {
        return null
    }
}

async function decodeFace(value: unknown): Promise<RemoteTileFace | undefined> {
    if (value === null) return undefined
    if (!isRecord(value) || typeof value.image !== 'string' || value.image.length > MAX_IMAGE_LENGTH) {
        throw new Error('Invalid tile face')
    }
    const png = Buffer.from(value.image, 'base64')
    if (png.length < 24 || !png.subarray(0, 16).equals(PNG_HEADER) ||
        png.readUInt32BE(16) !== 120 || png.readUInt32BE(20) !== 120) {
        throw new Error('Expected a 120 × 120 PNG')
    }
    return {label: '', color: '#101417', image: await loadImage(png)}
}
