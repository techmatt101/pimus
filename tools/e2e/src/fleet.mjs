// What the control computer's tools share about the amps: the inventory as
// Ansible resolves it, which hosts a run covers, SSH to one of them, and where
// reports go. Nothing here is deployed; see docs/e2e.md.

import {execFile, spawn} from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'

const execFileAsync = promisify(execFile)

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
export const REPORTS = path.join(REPO, 'tools/e2e/reports')
// Ansible runs in the toolbox image on every control computer (tools/toolbox).
const TOOLBOX = path.join(REPO, 'tools/toolbox/run.mjs')

const SSH_OPTIONS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10']

export async function ansibleInventory(...args) {
    const {stdout} = await execFileAsync(process.execPath, [TOOLBOX, 'ansible-inventory', ...args], {maxBuffer: 16 * 1024 * 1024})
    return JSON.parse(stdout)
}

// Inventory, as Ansible resolves it. A handful of names default to Jinja
// expressions of the hostname, which ansible-inventory hands back unrendered.
export async function inventory(host) {
    const raw = await ansibleInventory('--host', host)
    const render = (value) => String(value ?? '')
        .replace(/\{\{\s*smartamp_hostname\s*\}\}/g, host)
        .replace(/\{\{\s*inventory_hostname\s*\}\}/g, host)
    return {
        name: host,
        address: raw.ansible_host ?? host,
        user: raw.ansible_user ?? os.userInfo().username,
        usbGadget: Boolean(raw.usb_audio_gadget_enabled),
        usbProduct: render(raw.usb_audio_product || '{{ smartamp_hostname }} USB'),
        controllerUsesHomeAssistant: Boolean(render(raw.home_assistant_url)),
        deck: Boolean(raw.streamdeck_enabled),
        voice: Boolean(raw.voice_assistant_enabled),
        voiceName: render(raw.voice_assistant_name || '{{ smartamp_hostname }} Voice'),
        ducking: Boolean(raw.voice_assistant_enabled) && raw.smartamp_voice_ducking_enabled !== false,
        sendspin: Boolean(raw.sendspin_enabled),
        sendspinName: render(raw.sendspin_name || '{{ smartamp_hostname }}'),
        player: String(raw.room?.player ?? ''),
        wakeModel: String(raw.voice_assistant_wake_model ?? ''),
    }
}

export async function hosts(limit) {
    const listed = (await ansibleInventory('--list')).smartamp?.hosts ?? []
    if (!limit.length) return listed
    const unknown = limit.filter((name) => !listed.includes(name))
    if (unknown.length) throw new Error(`not in the inventory: ${unknown.join(', ')}`)
    return limit
}

// SSH. The remote shell re-splits the command, so every argument is quoted.

export const shellQuote = (argument) => `'${String(argument).replace(/'/g, `'\\''`)}'`

const target = (unit) => `${unit.user}@${unit.address}`

// `onLine` is handed each whole line of stdout as it arrives, for a remote
// command that says when it is ready for something to happen here.
export function ssh(unit, command, {timeoutMs = 600_000, onLine = null} = {}) {
    return new Promise((resolve) => {
        const child = spawn('ssh', [...SSH_OPTIONS, target(unit), command], {stdio: ['ignore', 'pipe', 'pipe']})
        let stdout = ''
        let stderr = ''
        let pending = ''
        child.stdout.on('data', (chunk) => {
            stdout += chunk
            if (!onLine) return
            const lines = (pending + chunk).split('\n')
            pending = lines.pop() ?? ''
            for (const line of lines) onLine(line)
        })
        child.stderr.on('data', (chunk) => { stderr += chunk })
        const timer = setTimeout(() => child.kill(), timeoutMs)
        child.on('close', (code) => {
            clearTimeout(timer)
            resolve({code, stdout, stderr})
        })
    })
}

async function scp(args) {
    try {
        await execFileAsync('scp', ['-q', ...SSH_OPTIONS, ...args])
        return ''
    } catch (error) {
        return String(error.stderr || error.message || error).trim()
    }
}

// Both answer with what went wrong, or an empty string.
export const upload = (unit, files, directory) => scp([...files, `${target(unit)}:${directory}/`])

export const download = (unit, directory, into) => scp(['-r', `${target(unit)}:${directory}`, into])

// A whole local directory, placed inside `directory` on the unit under its own name.
export const uploadDirectory = (unit, local, directory) => scp(['-r', local, `${target(unit)}:${directory}/`])

// When a report was made, in a form any filesystem takes as part of a name.
export const reportStamp = () => new Date().toISOString().replace(/[:.]/g, '-')
