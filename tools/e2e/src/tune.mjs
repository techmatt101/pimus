// make tune: measure one amp's echo canceller and recommend its tuning. It
// runs `sudo smartamp-selftest tune --json` on the unit over SSH, prints the
// report the Pi rendered, saves it as JSON and text in tools/e2e/reports/,
// and ends with the host_vars lines to paste. Every run plays bursts of loud
// noise in that room over about six minutes and reboots the array's DSP (two
// minutes and no reboot on a ReSpeaker Lite), so it takes exactly one unit.
//
//   node tools/e2e/src/tune.mjs --limit office-amp [--level 60] [--amplitude 0.3]
//     [--mics 0,2] [--skip-verify] [--apply] [--force] [--headrooms 480,3840]
//     [--working-copy]
//
// Needs ssh as the inventory's ansible_user with passwordless sudo, as
// Ansible uses, on a unit provisioned since the tool was added. Nothing here
// is deployed; see docs/e2e.md.

import {mkdirSync, writeFileSync} from 'node:fs'
import path from 'node:path'

import {REPO, REPORTS, hosts, inventory, reportStamp, shellQuote, ssh, uploadDirectory} from './fleet.mjs'

// The Pi's own phases take about six minutes; the rest is slack for a slow
// chip reboot or session restart.
const TIMEOUT_MS = 15 * 60_000

function parseArguments(argv) {
    const options = {limit: [], pi: [], workingCopy: false, headrooms: 0}
    for (let index = 0; index < argv.length; index++) {
        const argument = argv[index]
        const value = () => argv[++index] ?? ''
        switch (argument) {
            case '--limit': options.limit = value().split(',').map((h) => h.trim()).filter(Boolean); break
            case '--level': case '--amplitude': case '--mics': options.pi.push(argument, value()); break
            case '--headrooms': {
                const frames = value()
                options.headrooms = frames.split(',').filter((entry) => entry.trim()).length
                options.pi.push(argument, frames)
                break
            }
            case '--skip-verify': case '--apply': case '--force': options.pi.push(argument); break
            case '--working-copy': options.workingCopy = true; break
            default: throw new Error(`unknown argument ${argument}`)
        }
    }
    return options
}

function readReport(result) {
    const start = result.stdout.indexOf('{')
    if (start < 0) return null
    try {
        return JSON.parse(result.stdout.slice(start))
    } catch {
        return null
    }
}

async function main() {
    const options = parseArguments(process.argv.slice(2))
    if (options.limit.length !== 1) {
        console.error('make tune plays loud noise in the room and reboots the microphone array, '
            + 'so it tunes one amp at a time: make tune LIMIT=office-amp')
        process.exitCode = 2
        return
    }
    const [name] = await hosts(options.limit)
    const unit = await inventory(name)
    const minutes = 6 + 2 * options.headrooms
    console.log(`Tuning ${name}: up to ${minutes} minutes, with bursts of loud noise from its speaker ...`)
    const flags = ['tune', '--json', ...options.pi].map(shellQuote).join(' ')
    let command = `sudo smartamp-selftest ${flags}`
    let remote = ''
    if (options.workingCopy) {
        // The deployed launcher, with this checkout's selftest package in
        // place of the deployed one, as make listen does: a change to the Pi
        // half is tried without a provision.
        const made = await ssh(unit, 'mktemp -d /tmp/smartamp-tune.XXXXXX', {timeoutMs: 20_000})
        remote = made.stdout.trim()
        if (made.code !== 0 || !remote.startsWith('/tmp/smartamp-tune.')) {
            throw new Error(`could not make a directory on ${name}: ${(made.stderr || made.stdout).trim()}`)
        }
        await ssh(unit, `chmod 755 ${shellQuote(remote)}`, {timeoutMs: 20_000})
        const copied = await uploadDirectory(unit, path.join(REPO, 'tools/e2e/selftest'), remote)
        if (copied) throw new Error(`could not copy the selftest package to ${name}: ${copied}`)
        command = `sed 's#PYTHONPATH=[^:]*:#PYTHONPATH=${remote}:#' /usr/local/bin/smartamp-selftest | sudo sh -s -- ${flags}`
    }
    let result
    try {
        result = await ssh(unit, command, {timeoutMs: TIMEOUT_MS + options.headrooms * 3 * 60_000})
    } finally {
        if (remote) await ssh(unit, `rm -rf ${shellQuote(remote)}`, {timeoutMs: 20_000})
    }
    const report = readReport(result)
    if (!report) {
        console.error((result.stderr || result.stdout).trim() || `smartamp-selftest tune exited ${result.code}`)
        process.exitCode = 2
        return
    }
    mkdirSync(REPORTS, {recursive: true})
    const base = path.join(REPORTS, `${name}-tune-${reportStamp()}`)
    writeFileSync(`${base}.json`, JSON.stringify(report, null, 2))
    writeFileSync(`${base}.txt`, `${report.text}\n`)
    console.log(report.text.replace(report.snippet, '').trimEnd())
    console.log(`\nreport: ${path.relative(REPO, base)}.json and .txt\n`)
    console.log(report.snippet)
    process.exitCode = report.ok ? 0 : 1
}

main().catch((error) => {
    console.error(error.message ?? error)
    process.exitCode = 2
})
