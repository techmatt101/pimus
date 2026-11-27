import WebSocket, {type RawData} from 'ws'

import {applyLvaEvent, changesPipeline} from '../state.mjs'
import {logger as componentLogger, type Logger} from '../log.mjs'
import type {ControlState, LvaMessage, LvaSender} from '../types.mjs'

// mpv's 0.8s output buffer keeps a reply audible ~0.6s after LVA reports it
// finished (measured), so the event is held back to land with the audio.
const PLAYOUT_MILLISECONDS = 1000

export interface LvaClientOptions {
    uri: string
    state: ControlState
    onStateChange?: () => void
    onEvent?: (message: LvaMessage) => unknown
    onDisconnect?: () => unknown
    reconnectMilliseconds?: number
    playoutMilliseconds?: number
    WebSocketImpl?: typeof WebSocket
    logger?: Logger
}

export class LvaClient implements LvaSender {
    readonly uri: string
    readonly state: ControlState
    readonly #onStateChange: () => void
    readonly #onEvent: (message: LvaMessage) => unknown
    readonly #onDisconnect: () => unknown
    readonly #reconnectMilliseconds: number
    readonly #playoutMilliseconds: number
    readonly #WebSocketImpl: typeof WebSocket
    readonly #logger: Logger
    #socket: WebSocket | null = null
    #reconnectTimer: NodeJS.Timeout | null = null
    #playoutTimer: NodeJS.Timeout | null = null

    constructor({
                    uri,
                    state,
                    onStateChange = () => {
                    },
                    onEvent = () => {
                    },
                    onDisconnect = () => {
                    },
                    reconnectMilliseconds = 3000,
                    playoutMilliseconds = PLAYOUT_MILLISECONDS,
                    WebSocketImpl = WebSocket,
                    logger = componentLogger('voice'),
                }: LvaClientOptions) {
        this.uri = uri
        this.state = state
        this.#onStateChange = onStateChange
        this.#onEvent = onEvent
        this.#onDisconnect = onDisconnect
        this.#reconnectMilliseconds = reconnectMilliseconds
        this.#playoutMilliseconds = playoutMilliseconds
        this.#WebSocketImpl = WebSocketImpl
        this.#logger = logger
    }

    connect(): void {
        const socket = new this.#WebSocketImpl(this.uri)
        this.#socket = socket
        socket.on('open', () => this.#logger.info('connected to voice assistant'))
        socket.on('message', (raw: RawData) => this.#receive(raw))
        socket.on('close', () => {
            if (this.#socket !== socket) return
            this.#socket = null
            this.#dropHeldEvent()
            this.state.assist = 'DISCONNECTED'
            Promise.resolve(this.#onDisconnect()).catch((error: unknown) => this.#logger.error('voice disconnect hook failed', error))
            this.#onStateChange()
            this.#scheduleReconnect()
        })
        socket.on('error', () => {
        })
    }

    #receive(raw: RawData): void {
        const message = this.#parse(raw)
        if (!message) return
        if (changesPipeline(message.event)) this.#dropHeldEvent()
        if (this.#awaitsPlayout(message)) this.#holdForPlayout(message)
        else this.#apply(message)
    }

    #parse(raw: RawData): LvaMessage | null {
        try {
            return JSON.parse(raw.toString()) as LvaMessage
        } catch (error) {
            this.#logger.error('invalid voice event', error)
            return null
        }
    }

    // A cancelled ending (marked by the launcher adapter) is not held: stopping
    // mpv discards its buffer.
    #awaitsPlayout(message: LvaMessage): boolean {
        if (message.event !== 'tts_finished' && message.event !== 'idle') return false
        return this.state.assist === 'TTS_SPEAKING' && !message.data?.cancelled
    }

    #holdForPlayout(message: LvaMessage): void {
        this.#playoutTimer = setTimeout(() => {
            this.#playoutTimer = null
            this.#apply(message)
        }, this.#playoutMilliseconds)
        this.#playoutTimer.unref()
    }

    #dropHeldEvent(): void {
        if (this.#playoutTimer) clearTimeout(this.#playoutTimer)
        this.#playoutTimer = null
    }

    #apply(message: LvaMessage): void {
        applyLvaEvent(this.state, message)
        Promise.resolve(this.#onEvent(message)).catch((error: unknown) => this.#logger.error('voice event hook failed', error))
        this.#onStateChange()
    }

    send(command: string, data?: Record<string, unknown>): boolean {
        const socket = this.#socket
        if (socket?.readyState !== this.#WebSocketImpl.OPEN) return false
        this.#logger.debug('send', command, data ? JSON.stringify(data) : '')
        socket.send(JSON.stringify({command, ...(data ? {data} : {})}))
        return true
    }

    #scheduleReconnect(): void {
        if (this.#reconnectTimer) return
        this.#reconnectTimer = setTimeout(() => {
            this.#reconnectTimer = null
            this.connect()
        }, this.#reconnectMilliseconds)
    }
}
