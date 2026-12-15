// Runs one command inside the control computer's Linux toolbox image, building
// the image first when its Dockerfile or pins have changed. The Makefile sends
// Ansible and the Linux-only checks through here on macOS and Windows alike.
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {lookup} from 'node:dns/promises'
import {existsSync, readFileSync} from 'node:fs'
import {homedir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const REPO = fileURLToPath(new URL('../..', import.meta.url))
const IMAGE = 'pimus-toolbox'
const INPUTS = [
    'tools/toolbox/Dockerfile',
    'tools/toolbox/entrypoint.sh',
    'tools/toolbox/requirements.txt',
    'tools/e2e/requirements.txt',
    'ansible/requirements.yml',
]
// An amp that is switched off must not hold up a run that never contacts it.
const LOOKUP_MS = 2000
const PASSED_ENV = ['HOME_ASSISTANT_TOKEN', 'ANSIBLE_FORCE_COLOR']

function docker(args, options = {}) {
    return spawnSync('docker', args, {stdio: 'inherit', ...options})
}

function fail(message) {
    console.error(message)
    process.exit(1)
}

function tag() {
    const hash = createHash('sha256')
    for (const file of INPUTS) hash.update(file).update(readFileSync(path.join(REPO, file)))
    return `${IMAGE}:${hash.digest('hex').slice(0, 12)}`
}

function ensureImage(image) {
    const running = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], {stdio: 'pipe'})
    if (running.error || running.status !== 0) {
        fail('Docker is not running. Start Docker Desktop, then run this again.')
    }
    if (docker(['image', 'inspect', image], {stdio: 'ignore'}).status === 0) return
    console.error(`Building the toolbox image ${image}…`)
    // Build output goes to stderr: callers such as the e2e tools read a command's stdout.
    const built = docker(['build', '--file', 'tools/toolbox/Dockerfile', '--tag', image, '.'], {cwd: REPO, stdio: [0, 2, 2]})
    if (built.status !== 0) fail('The toolbox image did not build.')
}

// Containers cannot resolve mDNS names such as office-amp.local, so each amp's
// address is looked up here and handed in.
async function hostEntries() {
    const inventory = readFileSync(path.join(REPO, 'ansible/inventory/hosts.yml'), 'utf8')
    const names = [...inventory.matchAll(/^\s*ansible_host:\s*['"]?([^\s'"#]+)/gm)].map((match) => match[1])
    const entries = await Promise.all(names.map(async (name) => {
        const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), LOOKUP_MS).unref())
        try {
            const {address} = await Promise.race([lookup(name, {family: 4}), timeout])
            return ['--add-host', `${name}:${address}`]
        } catch {
            return []
        }
    }))
    return entries.flat()
}

function sshMounts() {
    const mounts = []
    const directory = path.join(homedir(), '.ssh')
    if (existsSync(directory)) mounts.push('--volume', `${directory}:/host-ssh`)
    // Docker Desktop on macOS forwards the host's agent, so a key with a passphrase still works.
    if (process.platform === 'darwin' && process.env.SSH_AUTH_SOCK) {
        mounts.push(
            '--volume', '/run/host-services/ssh-auth.sock:/run/host-services/ssh-auth.sock',
            '--env', 'SSH_AUTH_SOCK=/run/host-services/ssh-auth.sock',
        )
    }
    return mounts
}

const command = process.argv.slice(2)
if (!command.length) fail('Usage: node tools/toolbox/run.mjs <command> [arguments…]')

const image = tag()
ensureImage(image)
const environment = PASSED_ENV.filter((name) => process.env[name] !== undefined).flatMap((name) => ['--env', name])
const result = docker([
    'run', '--rm', ...(process.stdin.isTTY ? ['--interactive', '--tty'] : []),
    '--volume', `${REPO}:/work`,
    '--env', 'ANSIBLE_CONFIG=/work/ansible/ansible.cfg',
    ...environment,
    ...sshMounts(),
    ...await hostEntries(),
    image, ...command,
])
process.exit(result.status ?? 1)
