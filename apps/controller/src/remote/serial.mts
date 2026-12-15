import {execFile} from 'node:child_process'
import {closeSync, constants, openSync, readSync, writeSync} from 'node:fs'
import {performance} from 'node:perf_hooks'

import {logger, type Logger} from '../log.mjs'
import type {RemoteChange, RemoteTileFace, RemoteTileFeed} from '../types.mjs'
import {USB_REMOTE_FRAME_BYTES, type RemoteDialFace, type RemoteDialInput, type UsbRemoteReply} from './usb-protocol.mjs'
import {UsbRemoteSession} from './usb-session.mjs'

const DEVICE = '/dev/ttyGS0'
const POLL_MS = 25
// The tty hands over at most its 4 KiB line buffer per read, so a page of covers needs many reads in a row.
const BUSY_POLL_MS = 1
const RETRY_MS = 2000
const MAX_OUTPUT_BYTES = 8192
const TIMED_FRAME_BYTES = 32 * 1024

interface RemoteSerialOptions {
    onConnection: () => void
    logger?: Logger
}

export class RemoteSerial implements RemoteTileFeed {
    readonly #session: UsbRemoteSession
    readonly #logger: Logger
    readonly #input = Buffer.alloc(64 * 1024)
    readonly #line = Buffer.alloc(USB_REMOTE_FRAME_BYTES)
    #fd: number | null = null
    #length = 0
    #lineStarted = 0
    #discarding = false
    #output = Buffer.alloc(0)
    #started = false
    #failure: string | undefined

    constructor(options: RemoteSerialOptions) {
        this.#logger = options.logger ?? logger('remote-usb')
        this.#session = new UsbRemoteSession({...options, send: (reply) => this.#send(reply)})
    }

    start(): void {
        if (this.#started) return
        this.#started = true
        this.#connect()
    }

    connected(): boolean {
        return this.#session.connected()
    }

    watch(listener: (change: RemoteChange) => void): () => void {
        return this.#session.watch(listener)
    }

    tile(slot: number): RemoteTileFace | undefined {
        return this.#session.tile(slot)
    }

    press(slot: number): void {
        this.#session.press(slot)
    }

    back(): boolean {
        return this.#session.back()
    }

    strip(): ReturnType<NonNullable<RemoteTileFeed['strip']>> {
        return this.#session.strip()
    }

    stripLoading(): string | undefined {
        return this.#session.stripLoading()
    }

    dial(index: number): RemoteDialFace | undefined {
        return this.#session.dial(index)
    }

    dialInput(index: number, input: RemoteDialInput): void {
        this.#session.dialInput(index, input)
    }

    #connect(): void {
        // The gadget's tty keeps 9600 whatever is asked; naming a speed makes stty fail its read-back.
        execFile('/usr/bin/stty', ['-F', DEVICE, 'raw', '-echo', '-hupcl', 'clocal'], {timeout: 2000}, (error) => {
            try {
                if (error) throw error
                this.#fd = openSync(DEVICE, constants.O_RDWR | constants.O_NOCTTY | constants.O_NONBLOCK)
                this.#poll()
            } catch (failure) {
                this.#retry(failure)
            }
        })
    }

    #poll(): void {
        const fd = this.#fd
        if (fd === null) return
        const now = performance.now()
        this.#session.expire(now)
        let received = false
        try {
            for (;;) {
                const bytes = nonblocking(() => readSync(fd, this.#input, 0, this.#input.length, null))
                if (bytes === 0) throw new Error('USB serial device hung up')
                if (bytes === null) break
                received = true
                this.#failure = undefined
                this.#receive(this.#input.subarray(0, bytes), now)
            }
            this.#flush(fd)
        } catch (failure) {
            this.#retry(failure)
            return
        }
        setTimeout(() => this.#poll(), received ? BUSY_POLL_MS : POLL_MS).unref()
    }

    #receive(bytes: Buffer, now: number): void {
        for (let start = 0; start < bytes.length;) {
            const delimiter = bytes.indexOf(10, start)
            const end = delimiter < 0 ? bytes.length : delimiter
            if (!this.#discarding && this.#length + end - start <= this.#line.length) {
                if (!this.#length) this.#lineStarted = now
                this.#length += bytes.copy(this.#line, this.#length, start, end)
                if (delimiter >= 0 && this.#length) {
                    if (this.#length >= TIMED_FRAME_BYTES) {
                        this.#logger.debug(`frame ${Math.round(this.#length / 1024)} KiB in ${Math.round(now - this.#lineStarted)} ms`)
                    }
                    this.#session.receive(this.#line.toString('utf8', 0, this.#length), now)
                }
            } else {
                this.#discarding = true
            }
            if (delimiter >= 0) {
                this.#length = 0
                this.#discarding = false
            }
            start = delimiter < 0 ? end : end + 1
        }
    }

    #send(reply: UsbRemoteReply): void {
        if (reply.type === 'welcome') this.#output = Buffer.alloc(0)
        if (this.#output.length >= MAX_OUTPUT_BYTES) return
        this.#output = Buffer.concat([this.#output, Buffer.from(`${JSON.stringify(reply)}\n`)])
        if (this.#fd === null) return
        try {
            this.#flush(this.#fd)
        } catch {
            // Left queued for the poll, which owns reconnecting: a reply sent mid-read must not close its fd.
        }
    }

    #flush(fd: number): void {
        if (!this.#output.length) return
        const written = nonblocking(() => writeSync(fd, this.#output)) ?? 0
        this.#output = this.#output.subarray(written)
    }

    #retry(failure: unknown): void {
        const reason = String(failure)
        if (reason !== this.#failure) this.#logger.debug(`USB serial unavailable: ${reason}`)
        this.#failure = reason
        if (this.#fd !== null) closeSync(this.#fd)
        this.#fd = null
        this.#length = 0
        this.#discarding = false
        this.#output = Buffer.alloc(0)
        this.#session.reset()
        setTimeout(() => this.#connect(), RETRY_MS).unref()
    }
}

function nonblocking(operation: () => number): number | null {
    try {
        return operation()
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EAGAIN') return null
        throw error
    }
}
