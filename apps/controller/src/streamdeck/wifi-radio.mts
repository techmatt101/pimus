import {execFile} from 'node:child_process'
import {promisify} from 'node:util'

import {logger as componentLogger, type Logger} from '../log.mjs'
import type {WifiControls} from '../types.mjs'

const exec = promisify(execFile)

async function nmcli(...args: string[]): Promise<string> {
    const {stdout} = await exec('/usr/bin/nmcli', args, {
        env: {...process.env, LC_ALL: 'C'},
        timeout: 5000,
    })
    return stdout.trim()
}

async function readRadio(): Promise<boolean> {
    const state = await nmcli('--terse', '--fields', 'WIFI', 'radio')
    if (state === 'enabled') return true
    if (state === 'disabled') return false
    throw new Error(`Unexpected Wi-Fi radio state: ${state}`)
}

export class WifiRadio implements WifiControls {
    #enabled: boolean | undefined
    #updating = false

    constructor(
        private readonly onChange: () => void,
        private readonly logger: Logger = componentLogger('wifi'),
    ) {}

    get enabled(): boolean | undefined {
        return this.#enabled
    }

    refresh(): void {
        void this.#update(false)
    }

    toggle(): void {
        void this.#update(true)
    }

    async #update(toggle: boolean): Promise<void> {
        if (this.#updating) return
        this.#updating = true
        try {
            if (toggle) {
                const enabled = await readRadio()
                await nmcli('radio', 'wifi', enabled ? 'off' : 'on')
            }
        } catch (error) {
            this.logger.error('Could not switch Wi-Fi', error)
        }
        try {
            this.#enabled = await readRadio()
        } catch (error) {
            this.#enabled = undefined
            this.logger.error('Could not read Wi-Fi state', error)
        } finally {
            this.#updating = false
            this.onChange()
        }
    }
}
