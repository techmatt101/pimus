#!/usr/bin/env node
// Refreshes every upstream version pin to the latest release. Run it with
// `make update-versions`, review the diff, then `make test` and provision.
//
// Four upstreams are pinned:
//   - linux-voice-assistant: voice_assistant_version in the inventory, from
//     the latest GitHub release tag.
//   - sendspin: sendspin_version in the inventory, from the latest PyPI
//     release.
//   - inky and gpiodevice (the e-paper panel's driver): epaper_inky_version
//     and epaper_gpiodevice_version in the inventory, from PyPI. They install
//     without dependencies over apt's (tasks/epaper.yml), so read a new
//     release's requirements before provisioning it.
//   - xvf_host (reSpeaker XVF3800 host control): that repository publishes no
//     releases or tags, so the pin is the latest master commit plus per-file
//     sha256 checksums, generated into ansible/roles/smartamp/vars/main.yml.
//
// The microphone arrays' firmware images are checksummed into the same file,
// by array: the XVF3800's from that same repository and commit, the ReSpeaker
// Lite's from its own repository's latest master commit. Which one each array
// should run is its entry in respeaker_firmware_versions in the inventory, and
// that is deliberately not moved here: flashing an array (make firmware) means
// measuring its echo canceller again (make tune), so the version changes by
// hand. A newer image is reported, not adopted.
//
// Controller npm dependencies are not touched: they follow the pnpm flow in
// CLAUDE.md (pin in both package.json files, pnpm install, audit). The tool
// ends with `pnpm outdated` so those show up in the same place.

import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdir, readFile, writeFile} from 'node:fs/promises'
import {dirname} from 'node:path'
import {fileURLToPath} from 'node:url'

const INVENTORY = fileURLToPath(new URL('../ansible/inventory/group_vars/all.yml', import.meta.url))
const GENERATED_VARS = fileURLToPath(new URL('../ansible/roles/smartamp/vars/main.yml', import.meta.url))

const RESPEAKER_REPO = 'respeaker/reSpeaker_XVF3800_USB_4MIC_ARRAY'
// The rpi_64bit host-control set: the binary and the companion files it loads
// beside itself. The separate xvf_i2c_dfu firmware-update binary is excluded.
const RESPEAKER_FILES = [
    'xvf_host',
    'libcommand_map.so',
    'libdevice_usb.so',
    'libdevice_i2c.so',
    'transport_config.yaml',
    'dfu_cmds.yaml',
]
// The firmware a Pi can use, by the array's name in roles/smartamp/vars/boards.yml:
// the USB build at 16 kHz with two capture channels, which is what the capture
// channel map and the echo reference assume. Variants carry a suffix after the
// version (the XVF3800's 48 kHz and six-channel builds) or a different prefix
// (the Lite's I2S builds, which are no sound card at all) and are left out.
const FIRMWARE_SOURCES = [
    {
        board: 'xvf3800',
        repository: RESPEAKER_REPO,
        image: /^xmos_firmwares\/usb\/(?:old_firmwares\/)?respeaker_xvf3800_usb_dfu_firmware_v(\d+\.\d+\.\d+)\.bin$/,
    },
    {
        board: 'lite',
        repository: 'respeaker/ReSpeaker_Lite',
        image: /^xmos_firmwares\/respeaker_lite_usb_dfu_firmware_v(\d+\.\d+\.\d+)\.bin$/,
    },
]

async function fetchOk(url, accept) {
    const response = await fetch(url, {headers: {accept, 'user-agent': 'pimus-update-versions'}})
    if (!response.ok) throw new Error(`${url} answered ${response.status} ${response.statusText}`)
    return response
}

const fetchJson = async (url) => (await fetchOk(url, 'application/vnd.github+json')).json()

async function latestGithubRelease(repository) {
    const release = await fetchJson(`https://api.github.com/repos/${repository}/releases/latest`)
    return String(release.tag_name).replace(/^v/, '')
}

async function latestPypiRelease(project) {
    const listing = await fetchJson(`https://pypi.org/pypi/${project}/json`)
    return String(listing.info.version)
}

/** Updates one `key: "value"` line in the inventory, reporting the change. */
async function pinInventory(key, version) {
    const inventory = await readFile(INVENTORY, 'utf8')
    const line = new RegExp(`^${key}: "([^"]*)"$`, 'm')
    const current = inventory.match(line)?.[1]
    if (current === undefined) throw new Error(`${key} not found in ${INVENTORY}`)
    if (current === version) {
        console.log(`${key}: ${current} is already the latest`)
        return false
    }
    await writeFile(INVENTORY, inventory.replace(line, `${key}: "${version}"`))
    console.log(`${key}: ${current} -> ${version}`)
    return true
}

const rawFile = async (repository, commit, path) =>
    Buffer.from(await (await fetchOk(`https://raw.githubusercontent.com/${repository}/${commit}/${path}`, '*/*')).arrayBuffer())

const sha256 = (body) => createHash('sha256').update(body).digest('hex')

const compareVersions = (left, right) =>
    left.localeCompare(right, undefined, {numeric: true})

const masterCommit = async (repository) =>
    (await fetchJson(`https://api.github.com/repos/${repository}/commits/master`)).sha

/** Every image a source publishes at a commit, oldest first, each with the commit-pinned URL it is fetched from. */
async function firmwareImages({repository, image}, commit) {
    const tree = await fetchJson(`https://api.github.com/repos/${repository}/git/trees/${commit}?recursive=1`)
    const images = []
    for (const {path} of tree.tree) {
        const version = path.match(image)?.[1]
        if (!version) continue
        images.push({
            version,
            url: `https://raw.githubusercontent.com/${repository}/${commit}/${path}`,
            sha256: sha256(await rawFile(repository, commit, path)),
        })
    }
    return images.sort((left, right) => compareVersions(left.version, right.version))
}

/** The generated file is a pure function of the commits, so it is rebuilt and compared rather than patched. */
async function pinRespeaker() {
    const commit = await masterCommit(RESPEAKER_REPO)
    const checksums = []
    for (const name of RESPEAKER_FILES) {
        checksums.push(`  ${name}: "${sha256(await rawFile(RESPEAKER_REPO, commit, `host_control/rpi_64bit/${name}`))}"`)
    }
    const firmware = []
    for (const source of FIRMWARE_SOURCES) {
        const sourceCommit = source.repository === RESPEAKER_REPO ? commit : await masterCommit(source.repository)
        firmware.push({board: source.board, images: await firmwareImages(source, sourceCommit)})
    }
    const generated = [
        '---',
        '# Generated by tools/update-versions.mjs (make update-versions); do not edit.',
        '# The reSpeaker repository publishes no releases or tags, so the xvf_host',
        '# tool is pinned to a master commit with per-file sha256 checksums.',
        `respeaker_host_control_commit: "${commit}"`,
        'respeaker_host_control_checksums:',
        ...checksums,
        '# Every USB firmware image (16 kHz, two capture channels) each array\'s',
        '# repository publishes, keyed by respeaker_board and then by version, at a',
        '# pinned commit. respeaker_firmware_version in the inventory names the one',
        '# a unit should run, and make firmware flashes it.',
        'respeaker_firmware_images:',
        ...firmware.flatMap(({board, images}) => [
            `  ${board}:`,
            ...images.flatMap((image) => [
                `    "${image.version}":`,
                `      url: "${image.url}"`,
                `      sha256: "${image.sha256}"`,
            ]),
        ]),
        '',
    ].join('\n')
    const count = firmware.reduce((total, {images}) => total + images.length, 0)
    const current = await readFile(GENERATED_VARS, 'utf8').catch(() => '')
    if (current === generated) {
        console.log(`respeaker_host_control_commit: ${commit.slice(0, 12)} is already the latest`)
    } else {
        await mkdir(dirname(GENERATED_VARS), {recursive: true})
        await writeFile(GENERATED_VARS, generated)
        console.log(`respeaker_host_control_commit: -> ${commit.slice(0, 12)} (${RESPEAKER_FILES.length} checksums, ${count} firmware images)`)
    }
    return firmware
}

/** Reports each array's firmware pin without moving it: a flash is followed by a loud re-measurement. */
async function reportRespeakerFirmware(firmware) {
    const inventory = await readFile(INVENTORY, 'utf8')
    const block = inventory.match(/^respeaker_firmware_versions:\n((?: {2}[a-z0-9]+: "[^"]*"\n)+)/m)?.[1]
    if (block === undefined) {
        throw new Error(`respeaker_firmware_versions not found in ${INVENTORY}`)
    }
    const pins = new Map([...block.matchAll(/^ {2}([a-z0-9]+): "([^"]*)"$/gm)].map(([, board, version]) => [board, version]))
    for (const {board, images} of firmware) {
        const latest = images.at(-1)?.version ?? 'nothing'
        const pinned = pins.get(board)
        const name = `respeaker_firmware_versions.${board}`
        if (pinned === undefined) {
            console.log(`${name}: not pinned, and ${latest} is published; preflight will refuse a ${board} unit`)
        } else if (!images.some((image) => image.version === pinned)) {
            console.log(`${name}: ${pinned} is not published at the pinned commit; preflight will refuse it`)
        } else if (latest === pinned) {
            console.log(`${name}: ${pinned} is already the latest`)
        } else {
            console.log(`${name}: ${pinned} is pinned and ${latest} is published`)
            console.log('  (not changed here: set it by hand, then make firmware on each unit, and make tune on an XVF3800)')
        }
    }
}

if (await pinInventory('voice_assistant_version', await latestGithubRelease('OHF-Voice/linux-voice-assistant'))) {
    console.log('  (review the wake-model list commented above it; models ship with the release)')
}
await pinInventory('sendspin_version', await latestPypiRelease('sendspin'))
if (await pinInventory('epaper_inky_version', await latestPypiRelease('inky'))) {
    console.log('  (installed --no-deps: check its requirements against the apt list in tasks/epaper.yml)')
}
await pinInventory('epaper_gpiodevice_version', await latestPypiRelease('gpiodevice'))
await reportRespeakerFirmware(await pinRespeaker())

console.log('\nnpm dependencies follow the pnpm flow in CLAUDE.md; currently outdated:')
try {
    console.log(execFileSync('pnpm', ['outdated', '--recursive'], {encoding: 'utf8'}))
} catch (error) {
    // pnpm exits non-zero when anything is outdated; that listing is the point.
    console.log(error.stdout || `  (pnpm outdated failed: ${error.message})`)
}
