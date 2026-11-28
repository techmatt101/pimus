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
const ANSIBLE_ENV = {...process.env, ANSIBLE_CONFIG: path.join(REPO, 'ansible/ansible.cfg')}

const SSH_OPTIONS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10']

export async function ansibleInventory(...args) {
    const {stdout} = await execFileAsync('ansible-inventory', args, {env: ANSIBLE_ENV})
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

export function ssh(unit, command, {timeoutMs = 600_000} = {}) {
    return new Promise((resolve) => {
        const child = spawn('ssh', [...SSH_OPTIONS, `${unit.user}@${unit.address}`, command], {stdio: ['ignore', 'pipe', 'pipe']})
        let stdout = ''
        let stderr = ''
        child.stdout.on('data', (chunk) => { stdout += chunk })
        child.stderr.on('data', (chunk) => { stderr += chunk })
        const timer = setTimeout(() => child.kill(), timeoutMs)
        child.on('close', (code) => {
            clearTimeout(timer)
            resolve({code, stdout, stderr})
        })
    })
}

// When a report was made, in a form any filesystem takes as part of a name.
export const reportStamp = () => new Date().toISOString().replace(/[:.]/g, '-')
