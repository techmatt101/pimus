import {performance} from 'node:perf_hooks'
import {WebSocket, WebSocketServer} from 'ws'

import {USB_REMOTE_FRAME_BYTES, type RemoteDialFace, type RemoteDialInput} from '../../../apps/controller/src/remote/usb-protocol.mjs'
import {UsbRemoteSession} from '../../../apps/controller/src/remote/usb-session.mjs'
import {RemoteChanges} from '../../../apps/controller/src/remote/changes.mjs'
import type {RemoteChange, RemoteTileFace, RemoteTileFeed} from '../../../apps/controller/src/types.mjs'
import type {PlaygroundBus} from './bus.mjs'

const ORIGINS = new Set(['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost'])

export class PlaygroundCompanion implements RemoteTileFeed {
    readonly #server: WebSocketServer
    readonly #session: UsbRemoteSession
    readonly #changes = new RemoteChanges()
    #socket: WebSocket | undefined

    constructor(private fallback: RemoteTileFeed | null, onConnection: () => void, bus: PlaygroundBus) {
        this.#session = new UsbRemoteSession({
            onConnection,
            send: (reply) => {
                if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(reply))
            },
        })
        this.#session.watch((change) => {
            if (this.#socket) this.#changes.emit(change)
        })
        fallback?.watch((change) => {
            if (!this.#socket) this.#changes.emit(change)
        })
        this.#server = new WebSocketServer({
            host: '127.0.0.1',
            port: 8471,
            maxPayload: USB_REMOTE_FRAME_BYTES,
            verifyClient: ({origin}: {origin: string}) => ORIGINS.has(origin),
        })
        this.#server.on('error', (error) => bus.log('remote', 'note', String(error)))
        this.#server.on('connection', (socket) => {
            const previous = this.#socket
            this.#socket = socket
            previous?.close()
            this.#session.reset()
            this.#changes.emit('page')
            onConnection()
            bus.log('remote', 'note', 'companion connected to the playground')
            const timeout = setInterval(() => this.#session.expire(performance.now()), 500)
            timeout.unref()
            socket.on('message', (raw, binary) => {
                if (!binary && socket === this.#socket) this.#session.receive(String(raw), performance.now())
            })
            socket.on('error', () => socket.terminate())
            socket.on('close', () => {
                clearInterval(timeout)
                if (socket !== this.#socket) return
                this.#socket = undefined
                this.#session.reset()
                this.#changes.emit('page')
                onConnection()
            })
        })
    }

    connected(): boolean {
        return this.#feed()?.connected() ?? false
    }

    watch(listener: (change: RemoteChange) => void): () => void {
        return this.#changes.watch(listener)
    }

    tile(slot: number): RemoteTileFace | undefined {
        return this.#feed()?.tile(slot)
    }

    press(slot: number): void {
        this.#feed()?.press(slot)
    }

    back(): boolean {
        return this.#feed()?.back?.() ?? false
    }

    strip(): ReturnType<NonNullable<RemoteTileFeed['strip']>> {
        return this.#feed()?.strip?.()
    }

    stripLoading(): string | undefined {
        return this.#feed()?.stripLoading?.()
    }

    dial(index: number): RemoteDialFace | undefined {
        return this.#feed()?.dial?.(index)
    }

    dialInput(index: number, input: RemoteDialInput): void {
        this.#feed()?.dialInput?.(index, input)
    }

    close(): void {
        this.#socket?.terminate()
        this.#server.close()
    }

    #feed(): RemoteTileFeed | null {
        return this.#socket ? this.#session : this.fallback
    }
}
