import {Channel, invoke} from '@tauri-apps/api/core'
import {
    REMOTE_SLOT_COUNT,
    USB_LEGACY_SLOT_COUNT,
    USB_REMOTE_VERSION,
    type RemoteDialInput,
    type UsbRemoteReply,
    type UsbRemoteRequest,
} from '../../controller/src/remote/usb-protocol.mjs'

type UsbEvent = {type: 'line' | 'closed'; data: string}

interface Options {
    status: (message: string, connected?: boolean) => void
    welcome: (slotCount: number, dialCount: number, strip: boolean) => void
    press: (slot: number, revision: number) => void
    back: (revision: number, stripId?: number) => void
    dial: (index: number, input: RemoteDialInput, revision: number, stripId?: number) => void
}

export class Usb {
    #sandbox = false
    #socket: WebSocket | undefined
    #heartbeat: ReturnType<typeof setInterval> | undefined
    #id = 0
    #port: string | null = null
    #ready = false
    #retry: ReturnType<typeof setTimeout> | undefined
    #writes = Promise.resolve()

    constructor(private options: Options) {}

    async configure(sandbox: boolean): Promise<void> {
        this.#sandbox = sandbox
        const closed = this.#close()
        const id = this.#id
        await closed
        if (id === this.#id) await this.#connect(id)
    }

    send(message: UsbRemoteRequest): void {
        if (this.#ready) this.#write(this.#id, message)
    }

    async #connect(id: number): Promise<void> {
        if (this.#sandbox) {
            this.#connectSandbox(id)
            return
        }
        try {
            const [port] = await invoke<string[]>('ports')
            if (id !== this.#id) return
            if (!port) {
                this.options.status('Waiting for Pimus over USB')
                this.#schedule(id)
                return
            }
            const events = new Channel<UsbEvent>()
            events.onmessage = (event) => this.#receive(id, event)
            this.#port = port
            this.options.status('Connecting to Pimus…')
            await invoke('connect', {port, id, events})
            if (id !== this.#id) {
                await invoke('disconnect', {id})
                return
            }
            this.#write(id, {type: 'hello', version: USB_REMOTE_VERSION, slots: REMOTE_SLOT_COUNT})
        } catch (error) {
            this.#failed(id, String(error), true)
        }
    }

    #connectSandbox(id: number): void {
        this.options.status('Waiting for playground')
        const socket = new WebSocket('ws://127.0.0.1:8471')
        this.#socket = socket
        socket.onopen = () => {
            if (id !== this.#id) return
            this.#write(id, {type: 'hello', version: USB_REMOTE_VERSION, slots: REMOTE_SLOT_COUNT})
            this.#heartbeat = setInterval(() => this.#write(id, {type: 'ping'}), 2000)
        }
        socket.onmessage = (event: MessageEvent<string>) => this.#receive(id, {type: 'line', data: event.data})
        socket.onclose = () => this.#failed(id, 'Playground disconnected', true)
    }

    #receive(id: number, event: UsbEvent): void {
        if (id !== this.#id) return
        if (event.type === 'closed') {
            this.#failed(id, event.data, true)
            return
        }
        let reply: UsbRemoteReply
        try {
            reply = JSON.parse(event.data) as UsbRemoteReply
        } catch {
            return
        }
        if (reply?.type === 'welcome' && reply.version === USB_REMOTE_VERSION &&
            (reply.slots === REMOTE_SLOT_COUNT || reply.slots === USB_LEGACY_SLOT_COUNT)) {
            this.#ready = true
            this.options.status(this.#sandbox ? 'Playground connected' : `USB connected · ${this.#port}`, true)
            this.options.welcome(reply.slots, reply.dials ?? 0, reply.strip === true)
        } else if (reply?.type === 'press' && this.#ready) {
            this.options.press(reply.slot, reply.revision)
        } else if (reply?.type === 'back' && this.#ready) {
            this.options.back(reply.revision, reply.stripId)
        } else if (reply?.type === 'dial' && this.#ready) {
            this.options.dial(reply.index, reply.input, reply.revision, reply.stripId)
        } else if (reply?.type === 'error') {
            if (reply.code === 'version') this.#failed(id, 'Update Pimus and the companion to matching versions.', false)
            if (reply.code === 'message') this.#failed(id, 'Pimus rejected a deck update.', true)
        }
    }

    #write(id: number, message: UsbRemoteRequest): void {
        this.#writes = this.#writes.then(async () => {
            if (id !== this.#id) return
            const line = JSON.stringify(message)
            if (this.#socket) this.#socket.send(line)
            else await invoke('send', {id, line})
        }).catch((error: unknown) => this.#failed(id, String(error), true))
    }

    #failed(id: number, reason: string, retry: boolean): void {
        if (id !== this.#id) return
        void this.#close()
        this.options.status(reason)
        if (retry) this.#schedule(this.#id)
    }

    #schedule(id: number): void {
        this.#retry = setTimeout(() => void this.#connect(id), 2000)
    }

    async #close(): Promise<void> {
        const previous = this.#id++
        clearTimeout(this.#retry)
        clearInterval(this.#heartbeat)
        this.#socket?.close()
        this.#socket = undefined
        this.#port = null
        this.#ready = false
        await invoke('disconnect', {id: previous}).catch(() => {})
    }
}
