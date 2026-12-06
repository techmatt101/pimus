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
//     [--levels 40,60] [--width 0.5] [--music song.flac]
//     [--ladder] [--only quiet|speech|wake|wake-music]
//     [--scenes quiet,stereo,wake-quiet,wake-mono,wake-music]
//     [--withhold-reference] [--no-warm-up]
//     [--voices Daniel,Samantha] [--wake "Okay Nabu"] [--wakes 6] [--follow "Never mind."]
//     [--tts elevenlabs] [--list-voices]
//     [--left 7,2] [--right 7,2] [--set AEC_ASROUTONOFF=0] [--working-copy]
//     [--no-recordings] [--force] [--dry-run] [--list-speakers]
//
// Needs macOS (say, and ffmpeg for playing to a chosen output: brew install
// ffmpeg), ssh as the inventory's ansible_user with passwordless sudo, and a
// unit provisioned since the tool was added. --tts elevenlabs speaks with
// ElevenLabs' voices instead of macOS's: the clips this repository carries
// (tools/e2e/speech/) need nothing, and a phrase or a voice it lacks needs an
// API key in ELEVENLABS_API_KEY or ~/.elevenlabs-key, sends ElevenLabs that
// phrase and nothing else, and is kept beside the others. Nothing here is
// deployed; see docs/e2e.md.

import {execFile, spawn} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {promisify} from 'node:util'

import {REPO, REPORTS, download, hosts, inventory, reportStamp, shellQuote, ssh, upload, uploadDirectory} from './fleet.mjs'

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
// ElevenLabs: the voices are whichever the account has, picked for a spread
// of English accents, the listed ones first and British more than once.
// Every clip is kept, so a phrase is paid for once and is the same recording
// in every run, which is what lets one run's quiet take serve another's.
// Without a key the voices are the premade ones below, whose clips for the
// wake phrase and its follow-up are the ones kept here.
const ELEVEN_API = 'https://api.elevenlabs.io'
const ELEVEN_MODEL = 'eleven_multilingual_v2'
const ELEVEN_KEY_FILE = path.join(os.homedir(), '.elevenlabs-key')
// The clips are part of this repository, so a run speaks with the same
// recordings on any computer and needs no key for a phrase it already has.
const ELEVEN_CLIPS = path.join(REPO, 'tools/e2e/speech/elevenlabs')
const ELEVEN_ACCENTS = ['british', 'scottish', 'irish', 'welsh', 'australian', 'american', 'canadian', 'indian']
const ELEVEN_VOICE_COUNT = 8
const ELEVEN_PER_ACCENT = {british: 3}
// ElevenLabs' premade voices, for a key that may speak but not list voices
// (it lacks voices_read). Every id spoke with such a key in November 2026;
// the accents are the ones ElevenLabs gives them, not read back from it.
const ELEVEN_PREMADE = [
    {label: 'George', eleven: 'JBFqnCBsd6RMkjVDRZzb', accent: 'british', gender: 'male'},
    {label: 'Alice', eleven: 'Xb7hH8MSUJpSbSDYk0k2', accent: 'british', gender: 'female'},
    {label: 'Daniel', eleven: 'onwK4e9ZLuTAKqWW03F9', accent: 'british', gender: 'male'},
    {label: 'Lily', eleven: 'pFZP5JQG7iQjIQuC4Bku', accent: 'british', gender: 'female'},
    {label: 'Dave', eleven: 'CYw3kZ02Hs0563khs1Fj', accent: 'british', gender: 'male'},
    {label: 'Dorothy', eleven: 'ThT5KcBeYPX3keUQqHPh', accent: 'british', gender: 'female'},
    {label: 'Fin', eleven: 'D38z5RcWu1voky8WS1ja', accent: 'irish', gender: 'male'},
    {label: 'Charlie', eleven: 'IKne3meq5aSn9XLyUdCD', accent: 'australian', gender: 'male'},
    {label: 'Joseph', eleven: 'Zlb1dXrM653N07WRdFW3', accent: 'british', gender: 'male'},
    {label: 'Callum', eleven: 'N2lVS1w4EtoT3dr4eOWO', accent: 'transatlantic', gender: 'male'},
    {label: 'Matilda', eleven: 'XrExE9yKIg1WjnnlVkGX', accent: 'american', gender: 'female'},
    {label: 'Brian', eleven: 'nPczCjzI2devNBz1zQrb', accent: 'american', gender: 'male'},
].map((voice) => ({...voice, name: voice.label}))
// Every utterance is brought to one level, so a voice is not a volume.
const SPEECH_RMS = 0.07
const SPEECH_PEAK = 0.95
const LEAD_SECONDS = 1.0
const SENTENCE_GAP_SECONDS = 1.6
// The assistant answers a wake with a chime and only then listens, and how
// long that takes is Home Assistant's: half a second after the phrase was too
// soon in November 2026, and in December a slower pipeline opened the
// microphone 1.35 s after the chime, when a fixed gap of 1.5 s after the
// phrase had already begun the words. So the words after a wake phrase are
// not part of the track: the Pi prints FOLLOW when the assistant's log says it
// is listening, and they are played then, in the voice of the phrase that
// woke it. A conversation agent that asks a question listens again on its
// own, and is answered the same way, up to this many times a phrase.
const FOLLOWS_PER_WAKE = 2
// A wake opens a conversation, which has to end before the next phrase can
// be counted.
const WAKE_SPACING_SECONDS = 14
const WAKE_TAIL_SECONDS = 10
const SPEAKER_WAKE_SECONDS = 6
const SPEAKER_WAKE_LEVEL = 0.05
// What the Pi adds around each track: a pre-roll and a tail on every scene,
// and the music's lead-in on a scene with music (selftest/listen.py).
const SCENE_OVERHEAD_SECONDS = 6
const MUSIC_LEAD_SECONDS = 16

// What the Pi adds once, to the first scene whose music starts a cold echo
// path (selftest/listen.py).
const WARM_UP_SECONDS = 45

// The scenes a run can be made of, for --scenes. The music ones are made
// once per level.
const SCENE_KINDS = ['quiet', 'quiet-again', 'mono', 'stereo', 'wake-quiet', 'wake-mono', 'wake-music']
// --ladder: the wake phrase in a quiet room, then over mono and over stereo
// music at each of these levels unless --levels names others. The steps are
// where an amp goes from waking every time to not at all.
const LADDER_LEVELS = [20, 30, 40, 50, 60]
const LADDER_SCENES = ['wake-quiet', 'wake-mono', 'wake-music']

function parseArguments(argv) {
    const options = {
        limit: [], speaker: '', levels: null, width: 0.5, music: '', only: '', voices: [],
        wake: '', wakes: 6, follow: FOLLOW_UP, recordings: true, force: false, dryRun: false, listSpeakers: false,
        left: null, right: null, writes: {}, workingCopy: false, scenes: [], tts: 'say', listVoices: false,
        ladder: false, withholdReference: false, warmUp: true,
    }
    const tap = (text) => {
        const pair = text.split(',').map(Number)
        if (pair.length !== 2 || pair.some((part) => !Number.isInteger(part) || part < 0)) {
            throw new Error(`a mux tap is category,source, as in 7,2, not ${text}`)
        }
        return pair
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
            case '--scenes': options.scenes = names(); break
            case '--ladder': options.ladder = true; break
            case '--withhold-reference': options.withholdReference = true; break
            case '--no-warm-up': options.warmUp = false; break
            case '--voices': options.voices = names(); break
            case '--wake': options.wake = value(); break
            case '--wakes': options.wakes = Number(value()); break
            case '--follow': options.follow = value(); break
            case '--left': options.left = tap(value()); break
            case '--right': options.right = tap(value()); break
            case '--set': {
                const [name, values] = value().split('=')
                if (!/^[A-Z][A-Z0-9_]+$/.test(name ?? '') || !values) throw new Error('--set takes NAME=value[,value]')
                options.writes[name] = values.split(',')
                break
            }
            case '--working-copy': options.workingCopy = true; break
            case '--tts': options.tts = value(); break
            case '--list-voices': options.listVoices = true; break
            case '--no-recordings': options.recordings = false; break
            case '--force': options.force = true; break
            case '--dry-run': options.dryRun = true; break
            case '--list-speakers': options.listSpeakers = true; break
            default: throw new Error(`unknown argument ${argument}`)
        }
    }
    if (options.ladder) {
        if (options.scenes.length || options.only) throw new Error('--ladder is its own list of scenes: leave out --scenes and --only')
        options.scenes = LADDER_SCENES
    }
    options.levels ??= options.ladder ? LADDER_LEVELS : [60]
    if (!options.levels.length || options.levels.some((level) => !Number.isInteger(level) || level < 1 || level > 100)) {
        throw new Error('--levels takes music levels in percent, 1 to 100')
    }
    if (!(options.width >= 0 && options.width <= 1)) throw new Error('--width is 0 (the same on both channels) to 1')
    if (!['', 'quiet', 'speech', 'wake', 'wake-music'].includes(options.only)) {
        throw new Error('--only takes quiet, speech, wake or wake-music')
    }
    if (!['say', 'elevenlabs'].includes(options.tts)) throw new Error('--tts takes say or elevenlabs')
    const unknown = options.scenes.filter((kind) => !SCENE_KINDS.includes(kind))
    if (unknown.length) throw new Error(`--scenes takes ${SCENE_KINDS.join(', ')}; not ${unknown.join(', ')}`)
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

// A powered loudspeaker that has sat silent goes to standby and swallows
// the first words that wake it: the first two phrases of a quiet scene, once
// (office, November 2026). A few seconds of soft noise go first.
async function wakeSpeaker(speaker, directory) {
    const samples = new Float32Array(SPEAKER_WAKE_SECONDS * RATE)
    for (let index = 0; index < samples.length; index++) samples[index] = (Math.random() * 2 - 1) * SPEAKER_WAKE_LEVEL
    const file = path.join(directory, 'wake-speaker.wav')
    writeFileSync(file, wav(samples, RATE, 2))
    await new Promise((resolve) => play(file, speaker).on('close', resolve))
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
    const voice = (name) => ({label: name.replace(/\s*\(.*$/, ''), say: name})
    if (wanted.length) {
        const missing = wanted.filter((name) => !find(name))
        if (missing.length) throw new Error(`no English voice named ${missing.join(', ')}; say -v '?' lists them`)
        return wanted.map(find).map(voice)
    }
    const voices = PREFERRED_VOICES.map(find).filter(Boolean).slice(0, VOICE_COUNT)
    if (!voices.length) throw new Error("none of the usual English voices is installed; name some with --voices")
    return voices.map(voice)
}

const elevenKeyOrNone = () => process.env.ELEVENLABS_API_KEY?.trim()
    || (existsSync(ELEVEN_KEY_FILE) ? readFileSync(ELEVEN_KEY_FILE, 'utf8').trim() : '')

function elevenKey() {
    const key = elevenKeyOrNone()
    if (!key) throw new Error(`--tts elevenlabs needs an API key in ELEVENLABS_API_KEY or ${ELEVEN_KEY_FILE}`)
    return key
}

async function elevenFetch(pathname, init = {}) {
    const response = await fetch(`${ELEVEN_API}${pathname}`, {
        ...init, headers: {'xi-api-key': elevenKey(), ...init.headers},
    })
    if (!response.ok) {
        const error = new Error(`ElevenLabs answered ${response.status} to ${pathname.split('?')[0]}: ${(await response.text()).slice(0, 300)}`)
        error.status = response.status
        throw error
    }
    return response
}

// The account's English voices, or null when the key may not list them.
async function elevenVoices() {
    if (!elevenKeyOrNone()) return null
    const voices = []
    let token = ''
    do {
        let page
        try {
            page = await (await elevenFetch(`/v2/voices?page_size=100${token ? `&next_page_token=${encodeURIComponent(token)}` : ''}`)).json()
        } catch (error) {
            if (error.status === 401 && /voices_read/.test(error.message)) return null
            throw error
        }
        for (const voice of page.voices ?? []) {
            const labels = voice.labels ?? {}
            if (labels.language && labels.language !== 'en') continue
            voices.push({
                label: String(voice.name ?? voice.voice_id).split(/\s+-\s+|,/)[0].trim(),
                eleven: voice.voice_id,
                accent: String(labels.accent ?? '').toLowerCase(),
                gender: String(labels.gender ?? '').toLowerCase(),
                name: String(voice.name ?? ''),
            })
        }
        token = page.has_more ? page.next_page_token ?? '' : ''
    } while (token)
    return voices
}

// A spread of accents, and of men and women inside each.
async function chooseElevenVoices(wanted) {
    const listed = await elevenVoices()
    const available = listed ?? ELEVEN_PREMADE
    if (wanted.length) {
        // Name=id speaks with a voice by its id, listed or not.
        const find = (name) => name.includes('=')
            ? {label: name.split('=')[0], name: name.split('=')[0], eleven: name.split('=')[1]}
            : available.find((voice) => voice.name.toLowerCase().startsWith(name.toLowerCase()))
        const missing = wanted.filter((name) => !find(name))
        if (missing.length) throw new Error(`no ElevenLabs voice named ${missing.join(', ')}; --tts elevenlabs --list-voices lists them`)
        return wanted.map(find)
    }
    if (!listed) return ELEVEN_PREMADE.slice(0, ELEVEN_VOICE_COUNT)
    const chosen = []
    for (const accent of ELEVEN_ACCENTS) {
        const pool = available.filter((voice) => voice.accent === accent)
        const men = pool.filter((voice) => voice.gender === 'male')
        const women = pool.filter((voice) => voice.gender !== 'male')
        const mixed = []
        for (let index = 0; index < pool.length; index++) {
            const next = (index % 2 ? women : men).shift() ?? (index % 2 ? men : women).shift()
            if (next) mixed.push(next)
        }
        chosen.push(...mixed.slice(0, ELEVEN_PER_ACCENT[accent] ?? 1))
    }
    if (!chosen.length) throw new Error('the ElevenLabs account lists no English voice; name some with --voices')
    return chosen.slice(0, ELEVEN_VOICE_COUNT)
}

function slug(text) {
    return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

// One folder a voice, named for it and the start of its id, and one file a
// phrase, named for its words.
const elevenClipFile = (text, voice) =>
    path.join(ELEVEN_CLIPS, `${slug(voice.label)}-${voice.eleven.slice(0, 6).toLowerCase()}`, `${slug(text)}.mp3`)

async function elevenClip(text, voice) {
    const file = elevenClipFile(text, voice)
    if (!existsSync(file)) {
        if (!elevenKeyOrNone()) {
            throw new Error(`no clip of ${voice.label} saying "${text}" in ${path.relative(REPO, ELEVEN_CLIPS)}, `
                + `and no API key to make one (ELEVENLABS_API_KEY or ${ELEVEN_KEY_FILE})`)
        }
        const response = await elevenFetch(`/v1/text-to-speech/${voice.eleven}?output_format=mp3_44100_128`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({text, model_id: ELEVEN_MODEL}),
        })
        mkdirSync(path.dirname(file), {recursive: true})
        writeFileSync(file, Buffer.from(await response.arrayBuffer()))
        console.log(`  new clip: ${path.relative(REPO, file)} (commit it to keep it)`)
    }
    return file
}

async function utter(text, voice, directory) {
    let file = path.join(directory, 'utterance.aiff')
    if (voice.eleven) file = await elevenClip(text, voice)
    else await execFileAsync('say', ['-v', voice.say, '-o', file, text])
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

const shortVoice = (voice) => voice.label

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
        placed.push({at, clip: wake, kind: 'wake', text: phrase, voice: shortVoice(voice)})
    }
    const seconds = LEAD_SECONDS + (count - 1) * WAKE_SPACING_SECONDS + WAKE_TAIL_SECONDS
    return writeTrack('wake', placed, seconds, directory)
}

// The words after a wake phrase, one file a voice, played when the Pi says
// the assistant is listening.
async function followClips(voices, followUp, directory) {
    const clips = {}
    let seconds = 0
    for (const voice of voices) {
        const clip = await utter(followUp, voice, directory)
        const file = path.join(directory, `follow-${slug(shortVoice(voice))}.wav`)
        writeFileSync(file, wav(clip, RATE, 2))
        clips[shortVoice(voice)] = file
        seconds = Math.max(seconds, clip.length / RATE)
    }
    return {text: followUp, seconds: Number(seconds.toFixed(2)), clips}
}

// Which wake phrase a FOLLOW answers: the last one the track has begun.
function followFor(track, elapsedSeconds, answered) {
    const begun = track.cues.filter((cue) => cue.kind === 'wake' && cue.start <= elapsedSeconds)
    const cue = begun.at(-1)
    if (!cue) return null
    const count = answered.get(cue.start) ?? 0
    if (count >= FOLLOWS_PER_WAKE) return null
    answered.set(cue.start, count + 1)
    return cue.voice
}

// The scenes: the quiet room twice (the second is the ceiling a repeat of
// the same words reaches), then each kind of music at each level, then the
// wake phrases alone and over the music.
function scenes(options, music) {
    const list = []
    const speech = !options.only.startsWith('wake')
    const wake = options.only === '' || options.only.startsWith('wake')
    const over = (level) => music
        ? {label: `music ${level}%`, music: {kind: 'file', file: music, level}}
        : {label: `${options.width > 0 ? 'stereo' : 'mono'} ${level}%`, music: {kind: 'synthetic', width: options.width, level}}
    if (options.scenes.length) {
        const each = (make) => options.levels.map(make)
        const made = {
            'quiet': () => [{name: 'quiet', track: 'speech', music: null}],
            'quiet-again': () => [{name: 'quiet again', track: 'speech', music: null}],
            'mono': () => each((level) => ({name: `mono ${level}%`, track: 'speech', music: {kind: 'synthetic', width: 0, level}})),
            'stereo': () => each((level) => ({name: over(level).label, track: 'speech', music: over(level).music})),
            'wake-quiet': () => [{name: 'wake quiet', track: 'wake', music: null}],
            'wake-mono': () => each((level) => ({name: `wake mono ${level}%`, track: 'wake', music: {kind: 'synthetic', width: 0, level}})),
            'wake-music': () => each((level) => ({name: `wake ${over(level).label}`, track: 'wake', music: over(level).music})),
        }
        return options.scenes.flatMap((kind) => made[kind]())
    }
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
        if (options.only !== 'wake-music') list.push({name: 'wake quiet', track: 'wake', music: null})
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
    if (options.listVoices) {
        const voices = options.tts === 'elevenlabs'
            ? await elevenVoices() ?? ELEVEN_PREMADE
            : (await installedVoices()).map((name) => ({name}))
        for (const voice of voices) console.log(`  ${voice.name}${voice.accent ? `  (${voice.accent} ${voice.gender})` : ''}`)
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
    const voices = options.tts === 'elevenlabs' ? await chooseElevenVoices(options.voices) : await chooseVoices(options.voices)

    const directory = mkdtempSync(path.join(os.tmpdir(), 'smartamp-listen-'))
    let remote = ''
    let playing = null
    let current = null
    const followers = []
    try {
        console.log(`Rendering speech (${voices.map(shortVoice).join(', ')}) and the wake phrase "${phrase}" ...`)
        const tracks = {}
        let follow = null
        const draft = scenes(options, options.music ? 'music.wav' : '')
        if (draft.some((scene) => scene.track === 'speech')) tracks.speech = await speechTrack(voices, directory)
        if (draft.some((scene) => scene.track === 'wake')) {
            tracks.wake = await wakeTrack(voices, phrase, options.wakes, directory)
            follow = await followClips(voices, options.follow, directory)
        }
        const longest = Math.max(...draft.map((scene) => sceneSeconds(scene, tracks)))
        const files = Object.values(tracks).map((track) => track.known)
        if (options.music) files.push(await convertMusic(options.music, longest + 20 + WARM_UP_SECONDS, directory))
        const plan = {
            tracks: Object.fromEntries(Object.values(tracks).map((track) =>
                [track.name, {file: path.basename(track.known), seconds: track.seconds, cues: track.cues}])),
            scenes: draft,
            warm_up: options.warmUp,
            withhold_reference: options.withholdReference,
            ...(follow ? {follow: {text: follow.text, seconds: follow.seconds}} : {}),
        }
        if (options.left || options.right || Object.keys(options.writes).length) {
            plan.array = {left: options.left, right: options.right, writes: options.writes}
        }
        const planFile = path.join(directory, 'plan.json')
        writeFileSync(planFile, JSON.stringify(plan, null, 2))
        files.push(planFile)
        const total = draft.reduce((sum, scene) => sum + sceneSeconds(scene, tracks), 0)
            + (options.warmUp && draft.some((scene) => scene.music) ? WARM_UP_SECONDS : 0)
        console.log(`${draft.length} scenes, about ${Math.ceil(total / 60)} minutes: ${draft.map((scene) => scene.name).join(', ')}`)
        if (options.withholdReference) console.log('The echo reference is withheld from the array for this run.')
        if (!options.warmUp) console.log('No warm-up: a scene whose music starts a cold echo path is recorded cold, and marked.')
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
        // Files only: the recordings folder beside them has to stay enterable.
        await ssh(unit, `find ${shellQuote(remote)} -maxdepth 1 -type f -exec chmod 644 {} +`)

        console.log(`Listening on ${name}: speech from "${speaker.name}" here, music from the amp ...`)
        await wakeSpeaker(speaker, directory)
        let scene = 0
        const flags = ['listen', '--json', '--plan', `${remote}/plan.json`,
            ...(options.recordings ? ['--save', `${remote}/recordings`] : []),
            ...(options.force ? ['--force'] : [])].map(shellQuote).join(' ')
        let command = `sudo smartamp-selftest ${flags}`
        if (options.workingCopy) {
            // The deployed launcher, with this checkout's selftest package in
            // place of the deployed one: a change to the Pi half is tried
            // without a provision. The amp is left exactly as deployed.
            const copied = await uploadDirectory(unit, path.join(REPO, 'tools/e2e/selftest'), remote)
            if (copied) throw new Error(`could not copy the selftest package to ${name}: ${copied}`)
            command = `sed 's#PYTHONPATH=[^:]*:#PYTHONPATH=${remote}:#' /usr/local/bin/smartamp-selftest | sudo sh -s -- ${flags}`
        }
        const result = await ssh(unit, command, {
            timeoutMs: (total + 300) * 1000,
            onLine: (line) => {
                if (line.trim() === 'FOLLOW') {
                    if (!follow || !current) return
                    const voice = followFor(current.track, (Date.now() - current.since) / 1000, current.answered)
                    const clip = voice ? follow.clips[voice] : null
                    if (clip) followers.push(play(clip, speaker))
                    return
                }
                const ready = /^READY (\S+)/.exec(line)
                if (!ready || !tracks[ready[1]]) return
                const named = draft[scene++]
                console.log(`  ${scene}/${draft.length} ${named?.name ?? ready[1]}`)
                playing?.kill()
                playing = play(tracks[ready[1]].played, speaker)
                current = {track: tracks[ready[1]], since: Date.now(), answered: new Map()}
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
            const failed = await download(unit, `${remote}/recordings`, base)
            const kept = failed || (existsSync(base) && readdirSync(base).length ? '' : 'nothing arrived')
            console.log(kept ? `the recordings could not be copied back: ${kept}`
                : `recordings (left: the microphone, right: what the assistant heard): ${path.relative(REPO, base)}/`)
        }
        process.exitCode = report.ok ? 0 : 1
    } finally {
        playing?.kill()
        for (const follower of followers) follower.kill()
        if (remote.startsWith('/tmp/smartamp-listen.')) await ssh(unit, `rm -rf ${shellQuote(remote)}`)
        if (!options.dryRun) rmSync(directory, {recursive: true, force: true})
    }
}

main().catch((error) => {
    console.error(error.message ?? error)
    process.exitCode = 2
})
