import net from 'node:net'

import {logger as componentLogger, type Logger} from '../log.mjs'
import {isRecord} from '../json.mjs'
import {AMP_CEILING_FLOOR, type AudioState, type SourceState} from '../types.mjs'

const ECHO_HOLD_MILLISECONDS = 2000
const IN_FLIGHT_MILLISECONDS = 1000

interface PendingLevel {
    level: number
    until: number
}

interface Flight {
    until: number
    deferred: Record<string, unknown> | null
}

interface AudioEvent {
    event?: string
    error?: string
    sources?: unknown
    music_bus?: unknown
    voice_bus?: unknown
    output_volume?: unknown
    level?: unknown
}

export interface AudioClientOptions {
    socketPath: string
    onStateChange?: () => void
    reconnectMilliseconds?: number
    connectSocket?: (path: string) => net.Socket
    clock?: () => number
    logger?: Logger
}

const VOLUME_STEP = 5

export class AudioClient {
    state: AudioState = {sources: {}, routesKnown: false, connected: false}
    /** 0..1; zero unless metering is on. */
    voiceLevel = 0

    #duckActive = false
    #voiceMeterActive = false
    #buffer = ''
    #lastErrorMessage: string | null = null
    #socket: net.Socket | null = null
    #closed = false
    #reconnectTimer: NodeJS.Timeout | null = null
    readonly #pending = new Map<string, PendingLevel>()
    readonly #flights = new Map<string, Flight>()
    readonly #socketPath: string
    readonly #onStateChange: () => void
    readonly #reconnectMilliseconds: number
    readonly #connectSocket: (path: string) => net.Socket
    readonly #clock: () => number
    readonly #logger: Logger

    constructor({
                    socketPath,
                    onStateChange = () => {
                    },
                    reconnectMilliseconds = 1000,
                    connectSocket = (path) => net.createConnection(path),
                    clock = Date.now,
                    logger = componentLogger('audio'),
                }: AudioClientOptions) {
        this.#socketPath = socketPath
        this.#onStateChange = onStateChange
        this.#reconnectMilliseconds = reconnectMilliseconds
        this.#connectSocket = connectSocket
        this.#clock = clock
        this.#logger = logger
    }

    connect(): void {
        if (this.#closed || this.#socket) return
        const socket = this.#connectSocket(this.#socketPath)
        this.#socket = socket
        this.#buffer = ''
        socket.on('connect', () => {
            this.state = {...this.state, connected: true}
            this.#lastErrorMessage = null
            this.#flights.clear()
            this.#pending.clear()
            // The manager restores its own snapshot on restart, so its state wins over this cache.
            this.#write({command: 'get-state'})
            // The manager ties duck and meter requests to the connection that made them.
            if (this.#duckActive) this.#write({command: 'set-duck', active: true})
            if (this.#voiceMeterActive) this.#write({command: 'set-voice-meter', active: true})
            this.#onStateChange()
        })
        socket.on('data', (chunk) => this.#receive(String(chunk)))
        // The retry loop would otherwise flood the journal with the same refusal.
        socket.on('error', (error: Error) => {
            if (error.message !== this.#lastErrorMessage) {
                this.#lastErrorMessage = error.message
                this.#logger.error(`audio service ${this.#socketPath} socket error: ${error.message}`)
            }
        })
        socket.on('close', () => {
            if (this.#socket !== socket) return
            this.#socket = null
            const wasConnected = this.connected
            this.state = {...this.state, connected: false}
            this.voiceLevel = 0
            if (wasConnected) this.#onStateChange()
            if (this.#closed) return
            this.#reconnectTimer = setTimeout(() => {
                this.#reconnectTimer = null
                this.connect()
            }, this.#reconnectMilliseconds)
        })
    }

    // Forwards the resolved state so a replayed message cannot invert a toggle;
    // before the first state event the manager resolves the raw command itself.
    setSourceState(name: string, command: string): void {
        if (!this.connected) return
        if (!this.state.routesKnown) {
            this.#write({command: 'set-source-state', name, state: command})
            return
        }
        const source = this.state.sources[name]
        const enabled = command === 'toggle' ? !source?.enabled : command === 'on'
        if (source?.enabled !== enabled) {
            this.state = {...this.state, sources: {...this.state.sources, [name]: {...source, enabled}}}
            this.#onStateChange()
        }
        this.#write({command: 'set-source-state', name, state: enabled ? 'on' : 'off'})
    }

    setVoiceVolume(percent: number): void {
        this.#setLevel('voice', percent, 0, this.state.voiceVolume,
            (voiceVolume) => ({...this.state, voiceVolume}), {command: 'set-voice-volume'})
    }

    // Forwards the resolved state so a replayed message cannot invert a toggle.
    setMusicMute(muted: boolean): void {
        if (!this.connected) return
        if (this.state.volMuted !== muted) {
            this.state = {...this.state, volMuted: muted}
            this.#onStateChange()
        }
        this.#write({command: 'set-music-mute', muted})
    }

    // The output sink stays pinned at 100%; loudness lives on the music and voice gains.
    setVolume(command: string): void {
        if (command === 'vol_mute') return this.setMusicMute(this.state.volMuted !== true)
        const current = this.state.musicVolume
        if (current === undefined) return
        this.setMusicVolume(current + (command === 'up' ? VOLUME_STEP : -VOLUME_STEP))
    }

    setMusicVolume(percent: number): void {
        this.#setLevel('music', percent, 0, this.state.musicVolume,
            (musicVolume) => ({...this.state, musicVolume}), {command: 'set-music-volume'})
    }

    // The card keeps the ceiling across a manager restart; the next boot restores the inventory value.
    setAmpCeiling(percent: number): void {
        this.#setLevel('ceiling', percent, AMP_CEILING_FLOOR, this.state.ampCeiling,
            (ampCeiling) => ({...this.state, ampCeiling}), {command: 'set-output-ceiling'})
    }

    setSourceTrim(name: string, percent: number): void {
        const source = this.state.sources[name]
        this.#setLevel(`trim:${name}`, percent, 0, source?.trim,
            (trim) => ({...this.state, sources: {...this.state.sources, [name]: {...source, trim}}}),
            {command: 'set-source-trim', name})
    }

    setDuck(active: boolean): void {
        if (this.#duckActive === active) return
        this.#duckActive = active
        this.#write({command: 'set-duck', active})
    }

    setVoiceMeter(active: boolean): void {
        if (this.#voiceMeterActive === active) return
        this.#voiceMeterActive = active
        // A level left standing would freeze the ring at the last syllable measured.
        if (!active) this.voiceLevel = 0
        this.#write({command: 'set-voice-meter', active})
    }

    get connected(): boolean {
        return this.state.connected
    }

    close(): void {
        this.#closed = true
        if (this.#reconnectTimer) clearTimeout(this.#reconnectTimer)
        this.#reconnectTimer = null
        this.#socket?.destroy()
    }

    #setLevel(
        key: string,
        percent: number,
        floor: number,
        current: number | undefined,
        adopt: (level: number) => AudioState,
        command: Record<string, unknown>,
    ): void {
        if (!this.connected) return
        const level = Math.round(Math.max(floor, Math.min(100, percent)))
        if (current !== level) {
            this.state = adopt(level)
            this.#onStateChange()
        }
        this.#pending.set(key, {level, until: this.#clock() + ECHO_HOLD_MILLISECONDS})
        this.#writeLevel(key, {...command, percent: level})
    }

    // The manager's reconciles broadcast state while later commands are in flight,
    // so a stale level is ignored until it matches the target or the hold lapses.
    #settleLevel(key: string, reported: unknown, cached: number | undefined): number | undefined {
        if (typeof reported !== 'number') return cached
        const pending = this.#pending.get(key)
        if (pending && this.#clock() < pending.until && reported !== pending.level) return cached
        this.#pending.delete(key)
        return reported
    }

    #settleSources(reported: Record<string, unknown>): AudioState['sources'] {
        const sources: AudioState['sources'] = {}
        for (const [name, entry] of Object.entries(reported)) {
            if (!isRecord(entry)) continue
            const trim = this.#settleLevel(`trim:${name}`, entry.trim, this.state.sources[name]?.trim)
            const source: SourceState = {}
            if (typeof entry.enabled === 'boolean') source.enabled = entry.enabled
            if (typeof entry.available === 'boolean') source.available = entry.available
            if (trim !== undefined) source.trim = trim
            sources[name] = source
        }
        return sources
    }

    // The manager answers each level command in turn after a run of pactl calls,
    // so a fast dial would queue every detent; only the newest waits to be sent.
    #writeLevel(kind: string, message: Record<string, unknown>): void {
        const flight = this.#flights.get(kind)
        if (flight && this.#clock() < flight.until) {
            flight.deferred = message
            return
        }
        this.#flights.set(kind, {until: this.#clock() + IN_FLIGHT_MILLISECONDS, deferred: null})
        this.#write(message)
    }

    #landFlights(): void {
        const landed = [...this.#flights]
        this.#flights.clear()
        for (const [kind, flight] of landed) {
            if (flight.deferred) this.#writeLevel(kind, flight.deferred)
        }
    }

    #write(message: Record<string, unknown>): void {
        if (!this.connected || !this.#socket) return
        this.#logger.debug('send', JSON.stringify(message))
        this.#socket.write(`${JSON.stringify(message)}\n`)
    }

    #receive(chunk: string): void {
        this.#buffer += chunk
        for (let index = this.#buffer.indexOf('\n'); index >= 0; index = this.#buffer.indexOf('\n')) {
            const line = this.#buffer.slice(0, index).trim()
            this.#buffer = this.#buffer.slice(index + 1)
            if (!line) continue
            let message: AudioEvent
            try {
                message = JSON.parse(line) as AudioEvent
            } catch {
                continue
            }
            if (message.event === 'state' || message.event === 'error') this.#landFlights()
            if (message.event === 'state' && isRecord(message.sources)) {
                const musicBus = isRecord(message.music_bus) ? message.music_bus : null
                const voiceBus = isRecord(message.voice_bus) ? message.voice_bus : null
                const music = this.#settleLevel('music', musicBus?.volume, this.state.musicVolume)
                const voice = this.#settleLevel('voice', voiceBus?.volume, this.state.voiceVolume)
                const ceiling = this.#settleLevel('ceiling', message.output_volume, this.state.ampCeiling)
                this.state = {
                    sources: this.#settleSources(message.sources),
                    routesKnown: true,
                    connected: this.connected,
                    ...(music !== undefined ? {musicVolume: music} : {}),
                    ...(voice !== undefined ? {voiceVolume: voice} : {}),
                    ...(typeof musicBus?.muted === 'boolean' ? {volMuted: musicBus.muted} : {}),
                    ...(ceiling !== undefined ? {ampCeiling: ceiling} : {}),
                }
                this.#onStateChange()
            } else if (message.event === 'voice_level' && typeof message.level === 'number') {
                this.voiceLevel = Math.max(0, Math.min(1, message.level))
            } else if (message.event === 'error') {
                this.#logger.error(`audio service ${this.#socketPath} rejected a command: ${message.error ?? 'unknown error'}`)
            }
        }
    }
}
