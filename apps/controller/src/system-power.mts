import {spawn} from 'node:child_process'

import {logger as componentLogger, type Logger} from './log.mjs'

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
    logger?: Logger
}

// Runs under NoNewPrivileges: systemctl asks logind over D-Bus, and Ansible's polkit rule allows it.
export class SystemPower {
    #ending = false
    readonly #run: Run
    readonly #logger: Logger

    constructor({run = runCommand, logger = componentLogger('system-power')}: SystemPowerOptions = {}) {
        this.#run = run
        this.#logger = logger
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
        this.#logger.info(message)
        void this.#run('systemctl', [command]).catch((error: unknown) => {
            this.#ending = false
            this.#logger.error(`${command} failed`, error)
        })
    }
}
