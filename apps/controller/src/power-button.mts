import fs from 'node:fs'
import path from 'node:path'

import {logger as componentLogger, type Logger} from './log.mjs'

// struct input_event on a 64-bit kernel: sixteen bytes of timestamp, then
// type, code, and value.
const EVENT_BYTES = 24
const EV_KEY = 1
const KEY_POWER = 116
const KEY_PRESSED = 1

// The Pi 5's power button. logind must ignore it (HandlePowerKey=ignore, set by
// Ansible), or every press here would also shut the Pi down.
const DEVICE_NAME = 'pwr_button'
const RETRY_MILLISECONDS = 60_000

export interface PowerButtonOptions {
    onPress: () => void
    inputDir?: string
    sysDir?: string
    logger?: Logger
}

export class PowerButton {
    #stream: fs.ReadStream | null = null
    #timer: NodeJS.Timeout | null = null
    #pending: Buffer = Buffer.alloc(0)
    readonly #onPress: () => void
    readonly #inputDir: string
    readonly #sysDir: string
    readonly #logger: Logger

    constructor({
        onPress,
        inputDir = '/dev/input',
        sysDir = '/sys/class/input',
        logger = componentLogger('power-button'),
    }: PowerButtonOptions) {
        this.#onPress = onPress
        this.#inputDir = inputDir
        this.#sysDir = sysDir
        this.#logger = logger
    }

    start(): void {
        const device = this.#find()
        if (!device) {
            this.#logger.info('no power button input device; button wake is unavailable')
            return
        }
        const stream = fs.createReadStream(device)
        this.#stream = stream
        stream.on('data', (chunk) => this.#consume(chunk))
        stream.on('error', (error) => {
            this.#logger.error('power button read failed', error)
            this.#retry(stream)
        })
        stream.on('close', () => this.#retry(stream))
        this.#logger.info(`watching power button at ${device}`)
    }

    #find(): string | null {
        try {
            for (const entry of fs.readdirSync(this.#sysDir)) {
                if (!entry.startsWith('event')) continue
                const name = fs
                    .readFileSync(path.join(this.#sysDir, entry, 'device', 'name'), 'utf8')
                    .trim()
                if (name === DEVICE_NAME) return path.join(this.#inputDir, entry)
            }
        } catch {
            return null
        }
        return null
    }

    #consume(chunk: Buffer | string): void {
        const data = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
        this.#pending = this.#pending.length ? Buffer.concat([this.#pending, data]) : data
        let offset = 0
        for (; offset + EVENT_BYTES <= this.#pending.length; offset += EVENT_BYTES) {
            const type = this.#pending.readUInt16LE(offset + 16)
            const code = this.#pending.readUInt16LE(offset + 18)
            const value = this.#pending.readInt32LE(offset + 20)
            if (type === EV_KEY && code === KEY_POWER && value === KEY_PRESSED) this.#onPress()
        }
        this.#pending = this.#pending.subarray(offset)
    }

    #retry(stream: fs.ReadStream): void {
        if (this.#stream !== stream) return
        this.#stream.destroy()
        this.#stream = null
        this.#pending = Buffer.alloc(0)
        if (this.#timer) return
        this.#timer = setTimeout(() => {
            this.#timer = null
            this.start()
        }, RETRY_MILLISECONDS)
        this.#timer.unref()
    }
}
