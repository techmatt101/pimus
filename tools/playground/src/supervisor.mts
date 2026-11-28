// The playground's entry point. The session (main.mts) is the controller with
// its fakes, and nothing in the controller can be torn down and built again in
// one process — its deck loop never returns and its sockets have no close — so
// starting afresh means a new process. This runs the session as a child and
// starts another when the page asks for a cold start or a provision, or, with
// `--watch`, when a rebuild lands in dist/.
//
// It also carries dry run across those restarts: a session that came back
// sending real calls to the house, after the last one was only logging them,
// is the one surprise this tool must not spring.

import {type ChildProcess, fork} from 'node:child_process'
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'

/** What a session tells its supervisor over the fork's channel. */
export interface SessionMessage {
    /** The house switch moved; the next session starts the same way. */
    dryRun?: boolean
    /** Start the next session with these arguments, once this one has exited: `--boot`, `--provision`. */
    restartWith?: string[]
}

const SESSION = fileURLToPath(new URL('./main.mjs', import.meta.url))
// dist/tools/playground/src/ -> dist/, which also holds the compiled controller.
const BUILD = fileURLToPath(new URL('../../../', import.meta.url))

/** Coalesces the many files one tsc emit writes into a single restart. */
const REBUILD_SETTLE_MILLISECONDS = 250

const watching = process.argv.includes('--watch')
const passed = process.argv.slice(2).filter((argument) => argument !== '--watch' && argument !== '--dry-run')

let dryRun = process.argv.includes('--dry-run') || process.env.PLAYGROUND_DRY_RUN === '1'
let session: ChildProcess | null = null
/** Arguments for the session that replaces this one, or null when its exit ends the playground. */
let next: string[] | null = null
let stopping = false

function start(extra: string[]): void {
    const child = fork(SESSION, [...passed, ...extra], {
        stdio: 'inherit',
        env: {...process.env, PLAYGROUND_SUPERVISED: '1', PLAYGROUND_DRY_RUN: dryRun ? '1' : '0'},
    })
    session = child
    child.on('message', (message: SessionMessage) => {
        if (typeof message.dryRun === 'boolean') dryRun = message.dryRun
        if (message.restartWith) next = message.restartWith
    })
    child.on('exit', (code) => {
        session = null
        if (stopping) process.exit(0)
        if (next) {
            const extra = next
            next = null
            start(extra)
        } else if (watching) {
            // As `node --watch` does: a session that died on a bad build waits
            // for the next one rather than taking the watcher down with it.
            console.log('playground session exited; waiting for a rebuild')
        } else {
            process.exit(code ?? 0)
        }
    })
}

function restart(): void {
    if (stopping) return
    if (!session) {
        start([])
        return
    }
    next ??= []
    session.kill('SIGTERM')
}

if (watching) {
    let settle: NodeJS.Timeout | null = null
    fs.watch(BUILD, {recursive: true}, (_event, changed) => {
        if (!changed?.endsWith('.mjs')) return
        if (settle) clearTimeout(settle)
        settle = setTimeout(restart, REBUILD_SETTLE_MILLISECONDS)
    })
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
        stopping = true
        if (session) session.kill(signal)
        else process.exit(0)
    })
}

start([])
