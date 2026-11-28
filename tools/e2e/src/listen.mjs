// make listen: measure how well one amp hears a talker over its own music.
// This computer is the talker: it renders sentences and wake phrases with
// macOS's `say`, and plays them from a second loudspeaker placed where a
// person would stand. The amp plays stereo music as a listener would have
// it, and `sudo smartamp-selftest listen` on the Pi records a microphone
// before the echo canceller beside the output the assistant hears, counts
// the wakes, and reports what the canceller was worth. The Pi says when each
// scene is recording (READY <track>), and the track is played in answer.
//
//   node tools/e2e/src/listen.mjs --limit office-amp --speaker "External Headphones"
//     [--levels 40,60] [--width 0.5] [--music song.flac] [--only quiet|speech|wake]
//     [--voices Daniel,Samantha] [--wake "Okay Nabu"] [--wakes 6]
//     [--no-recordings] [--force] [--dry-run] [--list-speakers]
//
// Needs macOS (say, and ffmpeg for playing to a chosen output: brew install
// ffmpeg), ssh as the inventory's ansible_user with passwordless sudo, and a
// unit provisioned since the tool was added. Nothing here is deployed; see
// docs/e2e.md.

import {execFile, spawn} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {promisify} from 'node:util'

import {REPO, REPORTS, download, hosts, inventory, reportStamp, shellQuote, ssh, upload} from './fleet.mjs'

const execFileAsync = promisify(execFile)

const RATE = 48000
const PI_RATE = 16000
// Harvard sentences (IEEE, 1969): short, phonetically balanced, and nothing
// an assistant would act on.
const SENTENCES = [
    'The birch canoe slid on the smooth planks.',
    'Glue the sheet to the dark blue background.',
    'It is easy to tell the depth of a well.',
    'These days a chicken leg is a rare dish.',
    'Rice is often served in round bowls.',
    'The juice of lemons makes fine punch.',
]
// What follows each wake phrase, so the conversation it opens ends on its
// own and changes nothing in the house.
const FOLLOW_UP = 'Never mind.'
// Voices every macOS has, two men and two women first; the novelty voices
// are left out.
const PREFERRED_VOICES = ['Daniel', 'Samantha', 'Reed', 'Karen', 'Moira', 'Eddy', 'Flo', 'Sandy', 'Shelley']
const VOICE_COUNT = 4
// Every utterance is brought to one level, so a voice is not a volume.
const SPEECH_RMS = 0.07
const SPEECH_PEAK = 0.95
const LEAD_SECONDS = 1.0
const SENTENCE_GAP_SECONDS = 1.6
const FOLLOW_GAP_SECONDS = 0.5
// A wake opens a conversation, which has to end before the next phrase can
// be counted.
const WAKE_SPACING_SECONDS = 14
const WAKE_TAIL_SECONDS = 10
// What the Pi adds around each track: a pre-roll and a tail on every scene,
// and the music's lead-in on a scene with music (selftest/listen.py).
const SCENE_OVERHEAD_SECONDS = 6
const MUSIC_LEAD_SECONDS = 16

function parseArguments(argv) {
    const options = {
        limit: [], speaker: '', levels: [60], width: 0.5, music: '', only: '', voices: [],
        wake: '', wakes: 6, recordings: true, force: false, dryRun: false, listSpeakers: false,
    }
    for (let index = 0; index < argv.length; index++) {
        const argument = argv[index]
        const value = () => argv[++index] ?? ''
        const names = () => value().split(',').map((name) => name.trim()).filter(Boolean)
        switch (argument) {
            case '--limit': options.limit = names(); break
            case '--speaker': options.speaker = value(); break
            case '--levels': options.levels = names().map(Number); break
            case '--width': options.width = Number(value()); break
            case '--music': options.music = value(); break
            case '--only': options.only = value(); break
            case '--voices': options.voices = names(); break
            case '--wake': options.wake = value(); break
            case '--wakes': options.wakes = Number(value()); break
            case '--no-recordings': options.recordings = false; break
            case '--force': options.force = true; break
            case '--dry-run': options.dryRun = true; break
            case '--list-speakers': options.listSpeakers = true; break
            default: throw new Error(`unknown argument ${argument}`)
        }
    }
    if (!options.levels.length || options.levels.some((level) => !Number.isInteger(level) || level < 1 || level > 100)) {
        throw new Error('--levels takes music levels in percent, 1 to 100')
    }
    if (!(options.width >= 0 && options.width <= 1)) throw new Error('--width is 0 (the same on both channels) to 1')
    if (!['', 'quiet', 'speech', 'wake'].includes(options.only)) throw new Error('--only takes quiet, speech or wake')
    if (!Number.isInteger(options.wakes) || options.wakes < 1) throw new Error('--wakes takes a count of phrases')
    return options
}

// This computer's outputs, as ffmpeg numbers them.

async function speakers() {
    // The list is on stderr, beside a twentieth of a second of digital
    // silence played to the default output for want of a way to only list.
    let listing = ''
    try {
        listing = (await execFileAsync('ffmpeg', ['-hide_banner', '-f', 'lavfi', '-i', 'anullsrc', '-t', '0.05',
            '-f', 'audiotoolbox', '-list_devices', 'true', '-'])).stderr
    } catch (error) {
        if (error.code === 'ENOENT') throw new Error('ffmpeg is not installed: brew install ffmpeg')
        listing = String(error.stderr ?? '')
    }
    return [...listing.matchAll(/\[(\d+)\]\s+(.+?),\s+.+$/gm)]
        .map(([, index, name]) => ({index: Number(index), name: name.trim()}))
        .filter((device) => device.name !== '(null)')
}

function chooseSpeaker(devices, wanted) {
    if (/^\d+$/.test(wanted)) return devices.find((device) => device.index === Number(wanted)) ?? null
    const lowered = wanted.toLowerCase()
    return devices.find((device) => device.name.toLowerCase() === lowered)
        ?? devices.find((device) => device.name.toLowerCase().includes(lowered)) ?? null
}

function play(file, speaker) {
    return spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file,
        '-f', 'audiotoolbox', '-audio_device_index', String(speaker.index), '-'], {stdio: 'ignore'})
}

// Speech, rendered once and laid out on a track.

async function installedVoices() {
    const {stdout} = await execFileAsync('say', ['-v', '?'])
    return [...stdout.matchAll(/^(.+?)\s+(en_[A-Z]{2})\s+#/gm)].map(([, name]) => name.trim())
}

async function chooseVoices(wanted) {
    const installed = await installedVoices()
    const find = (name) => installed.find((voice) => voice.toLowerCase() === name.toLowerCase())
        ?? installed.find((voice) => voice.toLowerCase().startsWith(`${name.toLowerCase()} (`))
    if (wanted.length) {
        const missing = wanted.filter((name) => !find(name))
        if (missing.length) throw new Error(`no English voice named ${missing.join(', ')}; say -v '?' lists them`)
        return wanted.map(find)
    }
    const voices = PREFERRED_VOICES.map(find).filter(Boolean).slice(0, VOICE_COUNT)
    if (!voices.length) throw new Error("none of the usual English voices is installed; name some with --voices")
    return voices
}

async function utter(text, voice, directory) {
    const file = path.join(directory, 'utterance.aiff')
    await execFileAsync('say', ['-v', voice, '-o', file, text])
    const {stdout} = await execFileAsync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file,
        '-f', 's16le', '-ac', '1', '-ar', String(RATE), '-'], {encoding: 'buffer', maxBuffer: 64 * 1024 * 1024})
    const samples = new Float32Array(stdout.length / 2)
    for (let index = 0; index < samples.length; index++) samples[index] = stdout.readInt16LE(index * 2) / 32768
    return levelled(trimmed(samples))
}

function trimmed(samples) {
    let peak = 0
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
    const threshold = peak * 0.02
    const margin = Math.round(0.02 * RATE)
    let first = 0
    let last = samples.length - 1
    while (first < last && Math.abs(samples[first]) < threshold) first++
    while (last > first && Math.abs(samples[last]) < threshold) last--
    return samples.slice(Math.max(0, first - margin), Math.min(samples.length, last + margin))
}

function levelled(samples) {
    let energy = 0
    let peak = 0
    for (const sample of samples) {
        energy += sample * sample
        peak = Math.max(peak, Math.abs(sample))
    }
    const rms = Math.sqrt(energy / Math.max(1, samples.length))
    const gain = Math.min(SPEECH_RMS / Math.max(rms, 1e-9), SPEECH_PEAK / Math.max(peak, 1e-9))
    return samples.map((sample) => sample * gain)
}

function wav(samples, rate, channels) {
    const data = Buffer.alloc(samples.length * 2 * channels)
    for (let index = 0; index < samples.length; index++) {
        const value = Math.round(Math.max(-1, Math.min(1, samples[index])) * 32767)
        for (let channel = 0; channel < channels; channel++) data.writeInt16LE(value, (index * channels + channel) * 2)
    }
    const header = Buffer.alloc(44)
    header.write('RIFF', 0)
    header.writeUInt32LE(36 + data.length, 4)
    header.write('WAVE', 8)
    header.write('fmt ', 12)
    header.writeUInt32LE(16, 16)
    header.writeUInt16LE(1, 20)
    header.writeUInt16LE(channels, 22)
    header.writeUInt32LE(rate, 24)
    header.writeUInt32LE(rate * channels * 2, 28)
    header.writeUInt16LE(channels * 2, 32)
    header.writeUInt16LE(16, 34)
    header.write('data', 36)
    header.writeUInt32LE(data.length, 40)
    return Buffer.concat([header, data])
}

// A track is what this computer plays (48 kHz, both channels) and what the
// Pi looks for in its recording (16 kHz mono), with where each utterance is.
async function writeTrack(name, placed, seconds, directory) {
    const samples = new Float32Array(Math.round(seconds * RATE))
    for (const {at, clip} of placed) samples.set(clip, Math.round(at * RATE))
    const played = path.join(directory, `${name}-48k.wav`)
    const known = path.join(directory, `${name}.wav`)
    writeFileSync(played, wav(samples, RATE, 2))
    await execFileAsync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', played,
        '-ac', '1', '-ar', String(PI_RATE), '-c:a', 'pcm_s16le', known])
    return {
        name, played, known, seconds,
        cues: placed.map(({at, clip, kind, text, voice}) => ({
            start: Number(at.toFixed(3)), end: Number((at + clip.length / RATE).toFixed(3)), kind, text, voice,
        })),
    }
}

const shortVoice = (voice) => voice.replace(/\s*\(.*$/, '')

async function speechTrack(voices, directory) {
    const placed = []
    let at = LEAD_SECONDS
    for (const [index, text] of SENTENCES.entries()) {
        const voice = voices[index % voices.length]
        const clip = await utter(text, voice, directory)
        placed.push({at, clip, kind: 'speech', text, voice: shortVoice(voice)})
        at += clip.length / RATE + SENTENCE_GAP_SECONDS
    }
    return writeTrack('speech', placed, at, directory)
}

async function wakeTrack(voices, phrase, count, directory) {
    const placed = []
    for (let index = 0; index < count; index++) {
        const voice = voices[index % voices.length]
        const at = LEAD_SECONDS + index * WAKE_SPACING_SECONDS
        const wake = await utter(phrase, voice, directory)
        const follow = await utter(FOLLOW_UP, voice, directory)
        placed.push({at, clip: wake, kind: 'wake', text: phrase, voice: shortVoice(voice)})
        placed.push({at: at + wake.length / RATE + FOLLOW_GAP_SECONDS, clip: follow, kind: 'follow',
            text: FOLLOW_UP, voice: shortVoice(voice)})
    }
    const seconds = LEAD_SECONDS + (count - 1) * WAKE_SPACING_SECONDS + WAKE_TAIL_SECONDS
    return writeTrack('wake', placed, seconds, directory)
}

// The scenes: the quiet room twice (the second is the ceiling a repeat of
// the same words reaches), then each kind of music at each level, then the
// wake phrases alone and over the music.
function scenes(options, music) {
    const list = []
    const speech = options.only !== 'wake'
    const wake = options.only === '' || options.only === 'wake'
    const over = (level) => music
        ? {label: `music ${level}%`, music: {kind: 'file', file: music, level}}
        : {label: `stereo ${level}%`, music: {kind: 'synthetic', width: options.width, level}}
    if (speech) {
        list.push({name: 'quiet', track: 'speech', music: null})
        if (options.only !== 'quiet') {
            list.push({name: 'quiet again', track: 'speech', music: null})
            for (const level of options.levels) {
                list.push({name: `mono ${level}%`, track: 'speech', music: {kind: 'synthetic', width: 0, level}})
                list.push({name: over(level).label, track: 'speech', music: over(level).music})
            }
        }
    }
    if (wake) {
        list.push({name: 'wake quiet', track: 'wake', music: null})
        for (const level of options.levels) list.push({name: `wake ${over(level).label}`, track: 'wake', music: over(level).music})
    }
    return list
}

const sceneSeconds = (scene, tracks) =>
    tracks[scene.track].seconds + SCENE_OVERHEAD_SECONDS + (scene.music ? MUSIC_LEAD_SECONDS : 0)

async function convertMusic(source, seconds, directory) {
    const file = path.join(directory, 'music.wav')
    await execFileAsync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-stream_loop', '-1', '-i', source,
        '-t', String(Math.ceil(seconds)), '-ac', '2', '-ar', String(RATE), '-c:a', 'pcm_s16le', file])
    return file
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
    const devices = await speakers()
    const listing = devices.map((device) => `  [${device.index}] ${device.name}`).join('\n')
    if (options.listSpeakers) {
        console.log(listing)
        return
    }
    if (options.limit.length !== 1) {
        console.error('make listen plays speech and music in one room: make listen LIMIT=office-amp SPEAKER="<output>"')
        process.exitCode = 2
        return
    }
    const speaker = chooseSpeaker(devices, options.speaker)
    if (!speaker && !options.dryRun) {
        console.error(`${options.speaker ? `no output matches "${options.speaker}"` : 'name the output the second loudspeaker is on'}`
            + `: make listen LIMIT=${options.limit[0]} SPEAKER="<name or number>"\n${listing}`)
        process.exitCode = 2
        return
    }
    const [name] = await hosts(options.limit)
    const unit = await inventory(name)
    const phrase = options.wake || unit.wakeModel.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()) || 'Okay Nabu'
    const voices = await chooseVoices(options.voices)

    const directory = mkdtempSync(path.join(os.tmpdir(), 'smartamp-listen-'))
    let remote = ''
    let playing = null
    try {
        console.log(`Rendering speech (${voices.map(shortVoice).join(', ')}) and the wake phrase "${phrase}" ...`)
        const tracks = {}
        if (options.only !== 'wake') tracks.speech = await speechTrack(voices, directory)
        if (options.only === '' || options.only === 'wake') tracks.wake = await wakeTrack(voices, phrase, options.wakes, directory)
        const draft = scenes(options, options.music ? 'music.wav' : '')
        const longest = Math.max(...draft.map((scene) => sceneSeconds(scene, tracks)))
        const files = Object.values(tracks).map((track) => track.known)
        if (options.music) files.push(await convertMusic(options.music, longest + 20, directory))
        const plan = {
            tracks: Object.fromEntries(Object.values(tracks).map((track) =>
                [track.name, {file: path.basename(track.known), seconds: track.seconds, cues: track.cues}])),
            scenes: draft,
        }
        const planFile = path.join(directory, 'plan.json')
        writeFileSync(planFile, JSON.stringify(plan, null, 2))
        files.push(planFile)
        const total = draft.reduce((sum, scene) => sum + sceneSeconds(scene, tracks), 0)
        console.log(`${draft.length} scenes, about ${Math.ceil(total / 60)} minutes: ${draft.map((scene) => scene.name).join(', ')}`)
        if (options.dryRun) {
            console.log(`dry run: the tracks and the plan are in ${directory}`)
            return
        }

        const made = await ssh(unit, 'd=$(mktemp -d /tmp/smartamp-listen.XXXXXX) && chmod 755 "$d" && mkdir "$d/recordings" && echo "$d"')
        remote = made.stdout.trim()
        if (made.code !== 0 || !remote.startsWith('/tmp/smartamp-listen.')) {
            throw new Error(`could not make a directory on ${name}: ${(made.stderr || made.stdout).trim()}`)
        }
        const failed = await upload(unit, files, remote)
        if (failed) throw new Error(`could not copy the tracks to ${name}: ${failed}`)
        await ssh(unit, `chmod 644 ${shellQuote(remote)}/*`)

        console.log(`Listening on ${name}: speech from "${speaker.name}" here, music from the amp ...`)
        let scene = 0
        const command = ['sudo', 'smartamp-selftest', 'listen', '--json', '--plan', `${remote}/plan.json`,
            ...(options.recordings ? ['--save', `${remote}/recordings`] : []),
            ...(options.force ? ['--force'] : [])].map(shellQuote).join(' ')
        const result = await ssh(unit, command, {
            timeoutMs: (total + 300) * 1000,
            onLine: (line) => {
                const ready = /^READY (\S+)/.exec(line)
                if (!ready || !tracks[ready[1]]) return
                const current = draft[scene++]
                console.log(`  ${scene}/${draft.length} ${current?.name ?? ready[1]}`)
                playing?.kill()
                playing = play(tracks[ready[1]].played, speaker)
            },
        })
        const report = readReport(result)
        if (!report) {
            console.error((result.stderr || result.stdout).trim() || `smartamp-selftest listen exited ${result.code}`)
            process.exitCode = 2
            return
        }
        mkdirSync(REPORTS, {recursive: true})
        const base = path.join(REPORTS, `${name}-listen-${reportStamp()}`)
        report.plan = plan
        report.speaker = speaker.name
        writeFileSync(`${base}.json`, JSON.stringify(report, null, 2))
        writeFileSync(`${base}.txt`, `${report.text}\n`)
        console.log(`\n${report.text}`)
        console.log(`\nreport: ${path.relative(REPO, base)}.json and .txt`)
        if (options.recordings) {
            const kept = await download(unit, `${remote}/recordings`, base)
            console.log(kept ? `the recordings could not be copied back: ${kept}`
                : `recordings (left: the microphone, right: what the assistant heard): ${path.relative(REPO, base)}/`)
        }
        process.exitCode = report.ok ? 0 : 1
    } finally {
        playing?.kill()
        if (remote.startsWith('/tmp/smartamp-listen.')) await ssh(unit, `rm -rf ${shellQuote(remote)}`)
        if (!options.dryRun) rmSync(directory, {recursive: true, force: true})
    }
}

main().catch((error) => {
    console.error(error.message ?? error)
    process.exitCode = 2
})
