import {loadImage, type Image} from '@napi-rs/canvas'

import {isRecord} from '../json.mjs'
import {KEY_SIZE} from '../streamdeck/tile-geometry.mjs'
import type {RemoteChange, RemoteTileFace, RemoteTileFeed} from '../types.mjs'
import {RemoteChanges} from './changes.mjs'
import {
    REMOTE_DIAL_COUNT,
    REMOTE_SLOT_COUNT,
    REMOTE_STRIP_WIDTH,
    REMOTE_STRIP_HEIGHT,
    USB_LEGACY_SLOT_COUNT,
    USB_REMOTE_TIMEOUT_MS,
    USB_REMOTE_VERSION,
    type RemoteDialFace,
    type RemoteDialInput,
    type UsbRemoteReply,
} from './usb-protocol.mjs'

const DEFAULT_TILE_COLOR = '#38455e'
const PNG_HEADER = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const JPEG_HEADER = Buffer.from('ffd8ff', 'hex')
const MAX_TILE_IMAGE_LENGTH = 80 * 1024
const MAX_STRIP_IMAGE_LENGTH = 352 * 1024
const MAX_PENDING = 16
const STRIP_LOADING_DELAY_MS = 100
const STRIP_LOADING_TIMEOUT_MS = 4000

interface DecodedStrip {
    id: number
    slot?: number
    image: Image
    dials: (RemoteDialFace | undefined)[]
}

interface StripWait {
    slot: number | null
    label: string
    visible: boolean
    timer?: ReturnType<typeof setTimeout>
}

interface UsbRemoteSessionOptions {
    onConnection: () => void
    send: (reply: UsbRemoteReply) => void
}

export class UsbRemoteSession implements RemoteTileFeed {
    readonly #options: UsbRemoteSessionOptions
    readonly #changes = new RemoteChanges()
    #lastPing: number | null = null
    #revision = 0
    #nested = false
    #slotCount = USB_LEGACY_SLOT_COUNT
    #tiles: (RemoteTileFace | undefined)[] = []
    #dials: (RemoteDialFace | undefined)[] = []
    #strip: DecodedStrip | undefined
    #stripWait: StripWait | undefined
    #generation = 0
    #pending = 0
    #updates = Promise.resolve()

    constructor(options: UsbRemoteSessionOptions) {
        this.#options = options
    }

    connected(): boolean {
        return this.#lastPing !== null
    }

    watch(listener: (change: RemoteChange) => void): () => void {
        return this.#changes.watch(listener)
    }

    tile(slot: number): RemoteTileFace | undefined {
        return this.#tiles[slot]
    }

    press(slot: number): void {
        const face = this.#tiles[slot]
        if (!face) return
        const changed = this.#clearStripWait()
        if (face.stripLoading && slot !== this.#strip?.slot) this.#waitForStrip(slot, face.stripLoading)
        if (changed) this.#changes.emit('stage')
        this.#options.send({type: 'press', slot, revision: this.#revision})
    }

    back(): boolean {
        if (this.#clearStripWait()) this.#changes.emit('stage')
        if (!this.#nested && !this.#strip) return false
        this.#waitForStrip(null, 'Returning…')
        this.#options.send({type: 'back', revision: this.#revision, ...(this.#strip && {stripId: this.#strip.id})})
        return true
    }

    strip(): Image | undefined {
        return this.#strip?.image
    }

    stripLoading(): string | undefined {
        return this.#stripWait?.visible ? this.#stripWait.label : undefined
    }

    dial(index: number): RemoteDialFace | undefined {
        if (this.#stripWait?.visible) return undefined
        return this.#strip ? this.#strip.dials[index] : this.#dials[index]
    }

    dialInput(index: number, input: RemoteDialInput): void {
        const face = this.dial(index)
        if (input === 'press' ? face?.canPress : face?.canTurn && Number.isInteger(input) && Math.abs(input) <= 10 && input !== 0) {
            this.#options.send({type: 'dial', index, input, revision: this.#revision, ...(this.#strip && {stripId: this.#strip.id})})
        }
    }

    #waitForStrip(slot: number | null, label: string): void {
        const wait: StripWait = {slot, label, visible: false}
        this.#stripWait = wait
        wait.timer = setTimeout(() => {
            wait.visible = true
            wait.timer = setTimeout(() => {
                if (this.#clearStripWait()) this.#changes.emit('stage')
            }, STRIP_LOADING_TIMEOUT_MS - STRIP_LOADING_DELAY_MS)
            wait.timer.unref()
            this.#changes.emit('stage')
        }, STRIP_LOADING_DELAY_MS)
        wait.timer.unref()
    }

    #clearStripWait(): boolean {
        const previous = this.#stripWait
        this.#stripWait = undefined
        clearTimeout(previous?.timer)
        return previous?.visible ?? false
    }

    reset(): void {
        const wasConnected = this.#lastPing !== null
        this.#generation++
        this.#lastPing = null
        this.#revision = 0
        this.#nested = false
        this.#slotCount = USB_LEGACY_SLOT_COUNT
        const wasLoading = this.#clearStripWait()
        if (this.#tiles.length || this.#dials.length || this.#strip || wasLoading) {
            this.#tiles = []
            this.#dials = []
            this.#strip = undefined
            this.#changes.emit('page')
        }
        if (wasConnected) this.#options.onConnection()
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
            if (message.slots === REMOTE_SLOT_COUNT) this.#slotCount = REMOTE_SLOT_COUNT
            this.#options.send({
                type: 'welcome', version: USB_REMOTE_VERSION, slots: this.#slotCount,
                dials: REMOTE_DIAL_COUNT, strip: true, jpeg: true,
            })
            this.#options.onConnection()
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
            if (!Array.isArray(message.tiles) || message.tiles.length !== this.#slotCount) {
                throw new Error('Invalid page')
            }
            const dials = decodeDials(message.dials)
            const tiles = await Promise.all(message.tiles.map(decodeFace))
            if (generation !== this.#generation) return
            this.#revision = revision
            this.#nested = message.nested === true
            this.#tiles = tiles
            this.#dials = dials
            this.#clearStripWait()
            this.#strip = undefined
            this.#changes.emit('page')
        } else if (message.type === 'strip' && revision === this.#revision) {
            const strip = await decodeStrip(message.strip, this.#slotCount)
            if (generation !== this.#generation) return
            if (this.#stripWait && (strip?.slot ?? null) === this.#stripWait.slot) this.#clearStripWait()
            this.#strip = strip
            this.#changes.emit('stage')
        } else if (message.type === 'dials' && revision === this.#revision) {
            this.#dials = decodeDials(message.dials)
            this.#changes.emit('stage')
        } else if (message.type === 'tile' && revision === this.#revision) {
            const {slot} = message
            if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= this.#slotCount) {
                throw new Error('Invalid slot')
            }
            const face = await decodeFace(message.face)
            if (generation !== this.#generation) return
            this.#tiles[slot] = face
            this.#changes.emit(slot)
        }
    }
}

function decodeDials(value: unknown): (RemoteDialFace | undefined)[] {
    if (value === undefined) return []
    if (!Array.isArray(value) || value.length > REMOTE_DIAL_COUNT) throw new Error('Invalid dials')
    return value.map((dial: unknown) => {
        if (dial === null) return undefined
        if (!isRecord(dial)) throw new Error('Invalid dial face')
        const {label, detail, level, color, canTurn, canPress} = dial
        if (typeof label !== 'string' || label.length > 80 ||
            typeof detail !== 'string' || detail.length > 40 ||
            (level !== undefined && (typeof level !== 'number' || !Number.isFinite(level) || level < 0 || level > 1)) ||
            (color !== undefined && (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)))) {
            throw new Error('Invalid dial face')
        }
        return {label, detail, level, color, canTurn: canTurn === true, canPress: canPress === true}
    })
}

function parse(line: string): Record<string, unknown> | null {
    try {
        const value: unknown = JSON.parse(line)
        return isRecord(value) ? value : null
    } catch {
        return null
    }
}

async function decodeStrip(value: unknown, slotCount: number): Promise<DecodedStrip | undefined> {
    if (value === null) return undefined
    if (!isRecord(value) || typeof value.id !== 'number' || !Number.isSafeInteger(value.id) || value.id < 1 ||
        !Array.isArray(value.dials) || value.dials.length > REMOTE_DIAL_COUNT) throw new Error('Invalid strip frame')
    const dials = value.dials.map((dial: unknown): RemoteDialFace | undefined => {
        if (dial === null) return undefined
        if (!isRecord(dial)) throw new Error('Invalid strip dial')
        return {label: '', detail: '', canTurn: dial.canTurn === true, canPress: dial.canPress === true}
    })
    const {slot} = value
    if (slot !== undefined && (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= slotCount)) {
        throw new Error('Invalid strip slot')
    }
    return {
        id: value.id,
        slot,
        image: await decodeImage(value.image, REMOTE_STRIP_WIDTH, REMOTE_STRIP_HEIGHT, MAX_STRIP_IMAGE_LENGTH),
        dials,
    }
}

async function decodeFace(value: unknown): Promise<RemoteTileFace | undefined> {
    if (value === null) return undefined
    if (!isRecord(value)) throw new Error('Invalid tile face')
    const stripLoading = typeof value.stripLoading === 'string' ? value.stripLoading.trim().slice(0, 64) : undefined
    const label = typeof value.label === 'string' ? value.label.trim().slice(0, 80) : ''
    const color = typeof value.color === 'string' && /^#[0-9a-f]{6}$/i.test(value.color) ? value.color : DEFAULT_TILE_COLOR
    return {label, color, image: await decodeTileImage(value.image), stripLoading}
}

function decodeImage(value: unknown, width: number, height: number, limit: number): Promise<Image> {
    const png = imageBytes(value, limit)
    if (png.length < 24 || !png.subarray(0, 16).equals(PNG_HEADER) ||
        png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height) {
        throw new Error(`Expected a ${width} × ${height} PNG`)
    }
    return loadImage(png)
}

async function decodeTileImage(value: unknown): Promise<Image> {
    const bytes = imageBytes(value, MAX_TILE_IMAGE_LENGTH)
    if (!bytes.subarray(0, 3).equals(JPEG_HEADER)) return decodeImage(value, KEY_SIZE, KEY_SIZE, MAX_TILE_IMAGE_LENGTH)
    const image = await loadImage(bytes)
    if (image.width !== KEY_SIZE || image.height !== KEY_SIZE) {
        throw new Error(`Expected a ${KEY_SIZE} × ${KEY_SIZE} JPEG`)
    }
    return image
}

function imageBytes(value: unknown, limit: number): Buffer {
    if (typeof value !== 'string' || value.length > limit) throw new Error('Invalid remote image')
    return Buffer.from(value, 'base64')
}
