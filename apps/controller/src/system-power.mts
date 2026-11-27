import {spawn} from 'node:child_process'

import {logger} from './log.mjs'

const log = logger('system-power')

type Run = (command: string, args: readonly string[]) => Promise<void>

const runCommand: Run = (command, args) =>
    new Promise((resolve, reject) => {
        const child = spawn(command, args, {stdio: 'ignore'})
        child.on('error', reject)
        child.on('exit', (code) => {
            if (code === 0) resolve()
            else reject(new Error(`${command} ${args.join(' ')} exited with ${String(code)}`))
        })
    })

export interface SystemPowerOptions {
    run?: Run
    errors?: Pick<Console, 'error'>
}

// Runs under NoNewPrivileges: systemctl asks logind over D-Bus, and Ansible's polkit rule allows it.
export class SystemPower {
    #ending = false
    readonly #run: Run
    readonly #errors: Pick<Console, 'error'>

    constructor({run = runCommand, errors = console}: SystemPowerOptions = {}) {
        this.#run = run
        this.#errors = errors
    }

    shutdown(): void {
        this.#end('poweroff', 'halting the system')
    }

    reboot(): void {
        this.#end('reboot', 'rebooting the system')
    }

    #end(command: string, message: string): void {
        if (this.#ending) return
        this.#ending = true
        log.info(message)
        void this.#run('systemctl', [command]).catch((error: unknown) => {
            this.#ending = false
            this.#errors.error(`${command} failed`, error)
        })
    }
}
