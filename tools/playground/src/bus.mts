// The playground's event bus: everything the fakes observe funnels through
// here, and the browser page is just a view of it. Keeping the transport in one
// place means a fake only has to describe what happened, not how it is drawn.

import {EventEmitter} from 'node:events'

import {type Logger, logger} from '../../../apps/controller/src/log.mjs'
import type {SourceState} from '../../../apps/controller/src/types.mjs'

/** Which part of the controller a log line came from. Drives the UI colours. */
export type LogCategory =
    | 'system'
    | 'deck'
    | 'tile'
    | 'lva'
    | 'voice'
    | 'audio'
    | 'led'
    | 'duck'
    | 'home-assistant'
    | 'remote'

export interface LogEntry {
    time: number
    category: LogCategory
    /** Direction marker: what the controller sent, received, or did locally. */
    direction: 'out' | 'in' | 'note'
    message: string
    detail?: string
}

/** Everything the state panel shows, sampled from the live controller. */
export interface PlaygroundSnapshot {
    deckAttached: boolean
    /** Panel brightness, 0 while the deck is asleep because the room is empty. */
    deckBrightness: number
    /** The sleep policy's own word for the panel: lit, dim, or off. */
    panel: string
    /** The page of keys showing, and where it sits among them. */
    page: string
    /** Whether Home Assistant calls are being logged instead of sent. */
    dryRun: boolean
    lvaConnected: boolean
    audioConnected: boolean
    assist: string
    micMuted: boolean
    volMuted: boolean
    /** The fake manager's music level, undefined until the controller syncs. */
    musicVolume: number | undefined
    /** The fake manager's voice bus level, undefined until the controller syncs. */
    voiceVolume: number | undefined
    media: boolean
    sources: Record<string, SourceState | undefined>
    ducked: boolean
    /** Whether the real Home Assistant WebSocket is connected and authenticated. */
    homeAssistant: boolean
    /** What provisioning mode shows, or null while the controller runs the app. */
    provisioning: string | null
}

/**
 * One frame written to the ring. These are streamed as the controller produces
 * them rather than sampled with the panel: an animation asking for 25 frames a
 * second is only debuggable if the browser sees all of them.
 */
export interface LedSnapshot {
    effect: string
    /** One `#rrggbb` per LED, or null for the dark face. */
    colors: string[] | null
    brightness: number
}

export type Message =
/** Identifies this process, so a page can tell a restart from a reconnect. */
    | { type: 'hello'; bootId: string }
    /** Asks the page to reload itself; sent when the page source changes. */
    | { type: 'reload' }
    | { type: 'log'; entry: LogEntry }
    | { type: 'keys'; keys: Record<string, string>; lcd?: string }
    | { type: 'state'; state: PlaygroundSnapshot }
    | { type: 'led'; led: LedSnapshot }

const LOG_HISTORY = 300

/**
 * Run-length encodes a raw RGBA face for the browser. The controller draws on a
 * canvas and hands the deck RGBA, so that is what arrives here; the alpha is
 * dropped rather than sent, since every face is painted opaque.
 *
 * Key faces are washes with a little text and one icon, so this turns a 57 KB
 * key into a few hundred bytes — small enough that the MediaTile pulse streams
 * without any compression dependency.
 */
export function encodeRle(rgba: Buffer): string {
    const out: number[] = []
    let index = 0
    while (index + 3 < rgba.length) {
        const r = rgba[index] ?? 0
        const g = rgba[index + 1] ?? 0
        const b = rgba[index + 2] ?? 0
        let run = 1
        while (
            run < 255
            && index + run * 4 + 3 < rgba.length
            && rgba[index + run * 4] === r
            && rgba[index + run * 4 + 1] === g
            && rgba[index + run * 4 + 2] === b
            ) run += 1
        out.push(run, r, g, b)
        index += run * 4
    }
    return Buffer.from(out).toString('base64')
}

/**
 * Fan-out point between the fakes and every connected browser. It also retains
 * the last frame and a slice of log history so a page opened (or reloaded)
 * mid-session immediately shows the current deck rather than a blank grid.
 */
export class PlaygroundBus extends EventEmitter {
    private readonly history: LogEntry[] = []
    private readonly keyImages = new Map<number, string>()
    private lcdImage: string | undefined
    private snapshot: PlaygroundSnapshot | null = null
    private led: LedSnapshot | null = null

    log(category: LogCategory, direction: LogEntry['direction'], message: string, detail?: string): void {
        const entry: LogEntry = {time: Date.now(), category, direction, message, ...(detail ? {detail} : {})}
        this.history.push(entry)
        if (this.history.length > LOG_HISTORY) this.history.shift()
        // Mirror to the terminal so the playground is still usable over SSH or
        // with the browser closed.
        process.stdout.write(`${category.padEnd(7)} ${message}${detail ? ` ${detail}` : ''}\n`)
        this.publish({type: 'log', entry})
    }

    frame(keys: Record<string, string>, lcd?: string): void {
        for (const [index, image] of Object.entries(keys)) this.keyImages.set(Number(index), image)
        if (lcd) this.lcdImage = lcd
        this.publish({type: 'keys', keys, ...(lcd ? {lcd} : {})})
    }

    state(snapshot: PlaygroundSnapshot): void {
        this.snapshot = snapshot
        this.publish({type: 'state', state: snapshot})
    }

    /** The last state published, for a driver that asks rather than listens. */
    current(): PlaygroundSnapshot | null {
        return this.snapshot
    }

    ledFrame(led: LedSnapshot): void {
        this.led = led
        this.publish({type: 'led', led})
    }

    /** Everything a newly connected page needs to catch up, in display order. */
    replay(): Message[] {
        const messages: Message[] = []
        if (this.snapshot) messages.push({type: 'state', state: this.snapshot})
        if (this.led) messages.push({type: 'led', led: this.led})
        const keys = Object.fromEntries([...this.keyImages].map(([index, image]) => [String(index), image]))
        if (Object.keys(keys).length || this.lcdImage) {
            messages.push({type: 'keys', keys, ...(this.lcdImage ? {lcd: this.lcdImage} : {})})
        }
        for (const entry of this.history) messages.push({type: 'log', entry})
        return messages
    }

    /** The deck went away; forget its face so a reload does not show a stale one. */
    clearFrame(): void {
        this.keyImages.clear()
        this.lcdImage = undefined
    }

    private publish(message: Message): void {
        this.emit('message', message)
    }
}

/**
 * A logger that routes a module's own info/warn/error output into the
 * playground log instead of only the terminal. Debug lines stay on the
 * terminal behind SMARTAMP_LOG_LEVEL, exactly as on a Pi, so a busy socket
 * does not bury the page. It also answers to `log`, the console shape the
 * deck's modules still take.
 */
export function busLogger(bus: PlaygroundBus, category: LogCategory): Logger & Pick<Console, 'log' | 'warn' | 'error'> {
    const write = (message: unknown, ...detail: unknown[]): void => {
        bus.log(category, 'note', String(message), detail.length ? detail.map(String).join(' ') : undefined)
    }
    return {
        debug: logger(category).debug,
        info: write,
        log: write,
        warn: write,
        error: write,
    }
}
