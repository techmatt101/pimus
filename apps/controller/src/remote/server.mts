// The protocol is documented in docs/controls.md, "Remote tiles from another computer".

import {loadImage} from '@napi-rs/canvas'
import {createHash, timingSafeEqual} from 'node:crypto'
import {type RawData, type WebSocket, WebSocketServer} from 'ws'

import {isRecord} from '../json.mjs'
import {logger as componentLogger, type Logger} from '../log.mjs'
import type {RemoteChange, RemoteTileFace, RemoteTileFeed} from '../types.mjs'
import {RemoteChanges} from './changes.mjs'

const LAN_SLOT_COUNT = 6
const MAX_PAYLOAD = 512 * 1024
const HELLO_TIMEOUT_MS = 5000
const MAX_LABEL = 16
const DEFAULT_COLOR = '#263238'

export interface RemoteTileServerOptions {
    port: number
    token: string
    host?: string
    onConnection?: () => void
    postNotification?: (data: Record<string, unknown>) => void
    logger?: Logger
}

export class RemoteTileServer implements RemoteTileFeed {
    readonly #options: RemoteTileServerOptions
    readonly #onConnection: () => void
    readonly #changes = new RemoteChanges()
    readonly #logger: Logger
    readonly #tiles = new Map<number, { face: RemoteTileFace; owner: WebSocket }>()
    readonly #clients = new Set<WebSocket>()
    #server: WebSocketServer | null = null

    constructor(options: RemoteTileServerOptions) {
        this.#options = options
        this.#onConnection = options.onConnection ?? (() => {
        })
        this.#logger = options.logger ?? componentLogger('remote')
    }

    start(): void {
        if (this.#server) return
        this.#server = new WebSocketServer({
            port: this.#options.port,
            host: this.#options.host ?? '0.0.0.0',
            maxPayload: MAX_PAYLOAD,
        })
        this.#server.on('connection', (socket) => this.#accept(socket))
        this.#server.on('error', (error) => this.#logger.error(`remote-tile server error: ${String(error)}`))
    }

    get port(): number {
        const address = this.#server?.address()
        return typeof address === 'object' && address ? address.port : this.#options.port
    }

    connected(): boolean {
        return this.#clients.size > 0
    }

    watch(listener: (change: RemoteChange) => void): () => void {
        return this.#changes.watch(listener)
    }

    tile(slot: number): RemoteTileFace | undefined {
        return this.#tiles.get(slot)?.face
    }

    press(slot: number): void {
        const owner = this.#tiles.get(slot)?.owner
        if (owner && owner.readyState === owner.OPEN) owner.send(JSON.stringify({type: 'press', slot}))
    }

    #accept(socket: WebSocket): void {
        let welcomed = false
        const deadline = setTimeout(() => {
            if (!welcomed) socket.close(4001, 'hello timeout')
        }, HELLO_TIMEOUT_MS)
        deadline.unref()

        socket.on('message', (raw) => {
            const message = parse(raw)
            if (!message) {
                socket.close(4002, 'not JSON')
                return
            }
            if (!welcomed) {
                if (message.type !== 'hello' || !tokenMatches(message.token, this.#options.token)) {
                    socket.close(4003, 'bad hello')
                    return
                }
                welcomed = true
                clearTimeout(deadline)
                this.#logger.info('remote-tile client connected')
                this.#clients.add(socket)
                this.#onConnection()
                socket.send(JSON.stringify({type: 'welcome', slots: LAN_SLOT_COUNT}))
                return
            }
            void this.#handle(socket, message)
        })

        socket.on('close', () => {
            clearTimeout(deadline)
            if (!welcomed) return
            this.#logger.info('remote-tile client disconnected')
            this.#clients.delete(socket)
            this.#dropOwnedBy(socket)
            this.#onConnection()
        })
        socket.on('error', () => {
        })
    }

    async #handle(socket: WebSocket, message: Record<string, unknown>): Promise<void> {
        const complain = (text: string): void => {
            socket.send(JSON.stringify({type: 'error', message: text}))
        }

        if (message.type === 'tile') {
            const slot = slotOf(message)
            if (slot === undefined) return complain(`tile needs a slot from 0 to ${LAN_SLOT_COUNT - 1}`)
            const face: RemoteTileFace = {
                label: typeof message.label === 'string' ? message.label.slice(0, MAX_LABEL) : '',
                color: typeof message.color === 'string' && /^#[0-9a-f]{6}$/i.test(message.color)
                    ? message.color
                    : DEFAULT_COLOR,
            }
            if (typeof message.image === 'string' && message.image.length > 0) {
                try {
                    face.image = await loadImage(Buffer.from(message.image, 'base64'))
                } catch {
                    return complain(`tile ${slot} image is not a decodable PNG`)
                }
            }
            // The client may have disconnected while its PNG was decoding.
            if (socket.readyState !== socket.OPEN) return
            this.#tiles.set(slot, {face, owner: socket})
            this.#changes.emit(slot)
            return
        }

        if (message.type === 'clear') {
            const slot = slotOf(message)
            if (slot === undefined) return complain(`clear needs a slot from 0 to ${LAN_SLOT_COUNT - 1}`)
            if (this.#tiles.delete(slot)) this.#changes.emit(slot)
            return
        }

        if (message.type === 'notify') {
            this.#options.postNotification?.(message)
            return
        }

        complain(`unknown message type ${JSON.stringify(message.type ?? null)}`)
    }

    #dropOwnedBy(socket: WebSocket): void {
        for (const [slot, entry] of this.#tiles) {
            if (entry.owner === socket && this.#tiles.delete(slot)) this.#changes.emit(slot)
        }
    }
}

function parse(raw: RawData): Record<string, unknown> | null {
    try {
        const value: unknown = JSON.parse(String(raw))
        return isRecord(value) ? value : null
    } catch {
        return null
    }
}

function slotOf(message: Record<string, unknown>): number | undefined {
    const slot = message.slot
    return typeof slot === 'number' && Number.isInteger(slot) && slot >= 0 && slot < LAN_SLOT_COUNT
        ? slot
        : undefined
}

/** Constant-time compare, so the token cannot be guessed letter by letter. */
function tokenMatches(presented: unknown, expected: string): boolean {
    if (typeof presented !== 'string') return false
    const digest = (value: string): Buffer => createHash('sha256').update(value).digest()
    return timingSafeEqual(digest(presented), digest(expected))
}
