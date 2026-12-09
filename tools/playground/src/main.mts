// The playground's composition root. It wires the same controller modules that
// apps/controller/src/index.mts wires on the Pi, but every hardware and service
// boundary is replaced by a fake:
//
//   Stream Deck+ USB      -> fake-deck.mts, drawn in the browser
//   LVA peripheral socket -> fake-lva.mts, a loopback WebSocket server
//   audio manager socket  -> fake-audio-service.mts, a real Unix socket server
//   ReSpeaker USB LEDs    -> fake-led.mts, drawn as a ring
//
// Home Assistant is the one boundary that is NOT faked: the playground runs the
// real WebSocket client against a real instance (HOME_ASSISTANT_URL /
// HOME_ASSISTANT_TOKEN, from the shell or tools/playground/.env), so the deck
// follows a real house. What the keys send back goes through
// guarded-home-assistant.mts, which can log a call instead of making it. The
// browser's notification buttons still stand in for an automation firing
// `smartamp_notify`.
//
// Everything above those boundaries — the deck lifecycle, paging, tiles and
// their mount/unmount, the action catalog, ducking, the LED state machine, the
// optimistic route cache — is the real code, unmodified. This file deliberately
// mirrors index.mts; when that wiring changes, change it here too.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawn} from 'node:child_process'

import {busLogger, PlaygroundBus, type PlaygroundSnapshot} from './bus.mjs'
import {PlaygroundCompanion} from './companion.mjs'
import {FakeAudioService} from './fake-audio-service.mjs'
import {FakeDeckHardware} from './fake-deck.mjs'
import {FakeLedRing} from './fake-led.mjs'
import {FakeLvaServer} from './fake-lva.mjs'
import {FakeVoiceSensor} from './fake-voice-sensor.mjs'
import {GuardedHomeAssistant} from './guarded-home-assistant.mjs'
import {runProvisioningSession} from './provisioning-session.mjs'
import {type PlaygroundInput, PlaygroundServer} from './server.mjs'
import type {SessionMessage} from './supervisor.mjs'

import {VoiceDucker} from '../../../apps/controller/src/audio/ducking.mjs'
import {AudioClient} from '../../../apps/controller/src/audio/client.mjs'
import {loadConfig} from '../../../apps/controller/src/config.mjs'
import {HealthMonitor} from '../../../apps/controller/src/health.mjs'
import {OFFICE_HOUSE, OFFICE_ROOM} from './office.mjs'
import {createOfflineHomeAssistant, HomeAssistantClient} from '../../../apps/controller/src/home-assistant/client.mjs'
import {NotificationCenter} from '../../../apps/controller/src/home-assistant/notifications.mjs'
import {RemoteTileServer} from '../../../apps/controller/src/remote/server.mjs'
import {ControlModel, createState} from '../../../apps/controller/src/state.mjs'
import {AutoBrightness} from '../../../apps/controller/src/streamdeck/auto-brightness.mjs'
import {runDeckLoop} from '../../../apps/controller/src/streamdeck/deck.mjs'
import {createLayout} from '../../../apps/controller/src/streamdeck/layout.mjs'
import {DeckRenderer} from '../../../apps/controller/src/streamdeck/renderer.mjs'
import {SleepController} from '../../../apps/controller/src/streamdeck/sleep.mjs'
import {LvaClient} from '../../../apps/controller/src/voice/lva-client.mjs'
import {ReSpeakerController} from '../../../apps/controller/src/voice/respeaker.mjs'

const argument = (name: string, fallback: string): string => {
    const match = process.argv.find((value) => value.startsWith(`--${name}=`))
    return match ? match.slice(name.length + 3) : fallback
}

/**
 * Fold `KEY=VALUE` lines from a `.env` file into `process.env`, without
 * overriding anything already set in the shell. The playground talks to a real
 * Home Assistant, so this is how the two credentials are supplied: drop them in
 * tools/playground/.env (git-ignored) rather than exporting them by hand. A
 * missing file is fine — the shell environment is then the only source.
 */
function loadEnvFile(file: string): void {
    let contents: string
    try {
        contents = fs.readFileSync(file, 'utf8')
    } catch {
        return
    }
    for (const line of contents.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) continue
        const eq = trimmed.indexOf('=')
        if (eq <= 0) continue
        const key = trimmed.slice(0, eq).trim()
        if (process.env[key] !== undefined) continue
        const value = trimmed.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2')
        process.env[key] = value
    }
}

// pnpm runs this script with the package directory as the working directory, so
// the credentials file sits beside package.json at tools/playground/.env.
loadEnvFile(path.join(process.cwd(), '.env'))
const offline = process.env.PLAYGROUND_OFFLINE === '1'
const haUrl = offline ? undefined : process.env.HOME_ASSISTANT_URL
const haToken = offline ? undefined : process.env.HOME_ASSISTANT_TOKEN
if (!offline && (!haUrl || !haToken)) {
    console.error(
        'The playground drives a real Home Assistant, so it needs one to connect to.\n' +
        'Set HOME_ASSISTANT_URL (e.g. http://homeassistant.local:8123) and a long-lived\n' +
        'HOME_ASSISTANT_TOKEN — in your shell or in tools/playground/.env (see .env.example).',
    )
    process.exit(1)
}

// Dry run logs what the keys would send to the house instead of sending it:
// `--dry-run`, or PLAYGROUND_DRY_RUN=1 where the flag cannot be passed (`make dev`).
const startDry = offline || process.argv.includes('--dry-run') || process.env.PLAYGROUND_DRY_RUN === '1'
// The amp dims after three idle minutes; here it is long enough to work
// between clicks and short enough to watch happen.
const standbySeconds = Number(argument('standby', '30'))

// `--boot` plays a cold start, which is how the supervisor starts the session
// the page's boot button asks for. On an amp the controller is up long before
// what it talks to: the network arrives, then PipeWire and the audio manager,
// and the voice assistant last, once the graph it records from exists. Each
// fake stays away for its share of that, so the start-up face, the keys and
// the ring are seen coming to life in the order they do on a Pi.
const booting = process.argv.includes('--boot')
// `--provision` runs the controller's provisioning mode instead of the app, as
// an amp does while `make provision` holds its flag (provisioning-session.mts).
const provisioning = process.argv.includes('--provision')
const BOOT_MILLISECONDS = {network: 4000, audio: 9000, voice: 14000} as const

// Asked of the environment rather than of `process.send`: under `node --watch`
// that channel exists too, and belongs to the watcher.
const supervised = process.env.PLAYGROUND_SUPERVISED === '1'

const tellSupervisor = (message: SessionMessage): void => {
    if (supervised) process.send?.(message)
}

const bus = new PlaygroundBus()
const temporary = (suffix: string): string => path.join(os.tmpdir(), `pimus-playground-${process.pid}.${suffix}`)
const socketPath = temporary('sock')
const configPath = temporary('json')

const audioManager = new FakeAudioService({bus, socketPath})
const lvaServer = new FakeLvaServer({bus})
const ledRing = new FakeLedRing(bus)
const hardware = new FakeDeckHardware(bus)

if (provisioning) {
    await runProvisioningSession({
        bus,
        hardware,
        ledRing,
        port: Number(argument('port', '8787')),
        flag: temporary('provisioning'),
        stallSeconds: Number(argument('stall', '30')),
        dryRun: startDry,
        restart: supervised ? tellSupervisor : null,
    })
}

let networkUp = !booting
if (booting) {
    lvaServer.available = false
    bus.log('system', 'note', 'cold boot: no network, no audio manager, no voice assistant yet')
} else {
    await audioManager.start()
}
const lvaUri = await lvaServer.start()

// Round-tripping the configuration through the real loader means the playground
// also proves the shape controller.json.j2 renders is one the controller accepts.
await fs.promises.writeFile(configPath, JSON.stringify({
    voice_enabled: true,
    lva_uri: lvaUri,
    audio_socket: socketPath,
    ducking: {enabled: true},
    home_assistant: {
        enabled: Boolean(haUrl),
        url: haUrl ?? '',
        house: OFFICE_HOUSE,
        room: OFFICE_ROOM,
    },
    streamdeck: {enabled: true, wifi_switch: true},
    remote: {enabled: true, port: 8470},
    respeaker: {
        enabled: true,
        array: 'xvf3800',
        vendor_id: 0x2886,
        product_id: 0x001a,
        brightness: 64,
    },
}, null, 2))
// On the Pi systemd loads these from /etc/smartamp/secrets.env; here they stand
// in for that file, so the playground exercises the same two-source loader.
const config = loadConfig(configPath, {REMOTE_TILES_TOKEN: 'playground', HOME_ASSISTANT_TOKEN: haToken})
const room = config.home_assistant?.room ?? {}

// --- the same wiring as apps/controller/src/index.mts ------------------------

const state = createState()

const audio = new AudioClient({
    socketPath: config.audio_socket,
    onStateChange: () => {
        // The deck refuses audio changes while the manager is away; say so now, not at the next sample.
        if (audio.connected !== state.health.audio) health.sample()
        else model.notify()
    },
    logger: busLogger(bus, 'audio'),
})

const model = new ControlModel(state, () => audio.state)

// The real Home Assistant client, pointed at the instance the credentials name.
// This is the one boundary the playground does not fake: the deck follows a real
// house, and the same WebSocket client the Pi runs proves the connection here.
const haClient = haUrl && haToken ? new HomeAssistantClient({
    url: haUrl,
    token: haToken,
    onStateChange: () => model.notify(),
    reconnectMilliseconds: 1000,
    logger: busLogger(bus, 'home-assistant'),
}) : null
const homeAssistant = haClient ?? createOfflineHomeAssistant()

// What the keys are handed: the same house, with its outgoing calls behind the
// dry-run switch. The policies below only read, so they keep the client itself.
const house = new GuardedHomeAssistant(homeAssistant, bus, startDry)

const ducker = config.ducking?.enabled
    ? new VoiceDucker({setDuck: (active) => audio.setDuck(active)})
    : null

const respeaker = config.respeaker?.enabled
    ? new ReSpeakerController({
        config: config.respeaker,
        voiceEnabled: config.voice_enabled,
        device: ledRing,
        sensor: new FakeVoiceSensor(),
        speechLevel: () => audio.voiceLevel,
        onSpeechMeter: (active) => audio.setVoiceMeter(active),
        logger: busLogger(bus, 'led'),
    })
    : null

const lva = new LvaClient({
    uri: config.lva_uri,
    state,
    onStateChange: () => model.notify(),
    onEvent: async (message) => {
        ducker?.handleEvent(message)
        await respeaker?.handleEvent(message)
    },
    onDisconnect: async () => {
        ducker?.release()
        await respeaker?.setDisconnected()
    },
    reconnectMilliseconds: 1000,
    logger: busLogger(bus, 'lva'),
})

// The same push channel a real automation uses; the browser's notify buttons
// fire the event on the fake Home Assistant and nothing below this line knows
// the difference.
const notifications = new NotificationCenter({
    ha: homeAssistant,
    onChange: () => model.notify(),
    logger: busLogger(bus, 'home-assistant'),
})

// The real remote-tile server, bound to the loopback with a fixed token, so a
// client can put keys on the browser deck without a Pi:
//
//   pnpm --filter pimus-remote-demo start -- --url=ws://127.0.0.1:8470 --token=playground
const remote = config.remote?.enabled
    ? new RemoteTileServer({
        port: config.remote.port,
        token: config.remote.token,
        host: '127.0.0.1',
        onChange: () => model.notify(),
        postNotification: (data) => notifications.post(data),
        logger: busLogger(bus, 'remote'),
    })
    : null
const companion = new PlaygroundCompanion(remote, () => model.notify(), bus)

// The real sleep policy, on timings short enough to watch: the panel is meant
// to outstay you by minutes, which is no way to develop against it.
const sleep = new SleepController({
    model,
    ha: homeAssistant,
    presenceEntity: room.presence ?? '',
    standbyMilliseconds: standbySeconds * 1000,
    sleepMilliseconds: standbySeconds * 1000 + 5000,
})

// The real auto-brightness policy against the real sensor, settling in seconds
// rather than the minute the amp holds a drifting reading for.
const brightness = new AutoBrightness({
    model,
    ha: homeAssistant,
    illuminanceEntity: room.illuminance ?? '',
    settleMilliseconds: 5000,
})

const wifi = {
    enabled: false,
    refresh() {},
    toggle() {
        this.enabled = !this.enabled
        model.notify()
    },
}

const layout = createLayout({
    house: config.home_assistant?.house ?? {},
    room,
    model,
    clock: Date.now,
    lva,
    power: {
        forceSleep: () => sleep.forceSleep(),
        // The development machine is not the amp: say it and stay running.
        shutdown: () => console.log('[power] shutdown requested'),
        reboot: () => console.log('[power] reboot requested'),
    },
    brightness,
    wifi: config.streamdeck?.wifi_switch ? wifi : undefined,
    notifications,
    remote: companion,
    audio,
    ha: house,
})

const renderer = new DeckRenderer({layout, model, logger: busLogger(bus, 'deck')})

// The real health monitor, as index.mts wires it; only the network is a
// stand-in, since this computer's own route says nothing about an amp's.
const health = new HealthMonitor({
    model,
    notifications,
    // A cold boot keeps the amp's own pace, where a subsystem reads as ready at
    // the next five-second sample. Any other start settles at once, so the
    // start-up face does not sit on the strip after every rebuild.
    ...(booting ? {} : {intervalMilliseconds: 250}),
    sources: {
        network: () => networkUp,
        ha: () => homeAssistant.connected,
        audio: () => audio.connected,
        usbPlayback: () => audio.state.sources.usb?.available === true,
    },
})

respeaker?.start()
audio.connect()
notifications.start()
health.start()
if (booting) {
    const later = (milliseconds: number, what: string, arrive: () => void): void => {
        setTimeout(() => {
            bus.log('system', 'note', `cold boot: ${what}`)
            arrive()
        }, milliseconds).unref()
    }
    later(BOOT_MILLISECONDS.network, 'the network is up', () => {
        networkUp = true
        haClient?.connect()
    })
    later(BOOT_MILLISECONDS.audio, 'the audio manager is up', () => void audioManager.start())
    later(BOOT_MILLISECONDS.voice, 'the voice assistant is up', () => {
        lvaServer.available = true
    })
} else {
    haClient?.connect()
}
remote?.start()
lva.connect()
sleep.start()
brightness.start()

void runDeckLoop({
    layout,
    renderer,
    onActivity: (input) => {
        const woke = sleep.touch()
        // The deck swallows this touch in silence; say so, or a first click
        // after a pause looks like a key that does nothing.
        if (woke && input !== 'dial') bus.log('deck', 'note', 'that touch only woke the panel')
        return woke
    },
    listDevices: hardware.listDevices,
    openDevice: hardware.openDevice,
    retryMilliseconds: 500,
    logger: busLogger(bus, 'deck'),
})

// --- the browser side --------------------------------------------------------

function handleInput(input: PlaygroundInput): void {
    if (input.kind === 'key') hardware.pressKey(Number(input.index))
    else if (input.kind === 'lcd') hardware.pressLcd(Number(input.x))
    else if (input.kind === 'dial') {
        const index = Number(input.index)
        const detents = Math.max(1, Math.min(20, Math.round(Number(input.amount ?? 1))))
        if (input.direction === 'press') hardware.pressDial(index)
        else hardware.rotateDial(index, input.direction === 'left' ? -detents : detents)
    } else if (input.kind === 'event') {
        if (input.event === 'start_pipeline') lvaServer.runPipeline()
        else lvaServer.send(input.event, input.data ?? {})
    } else if (input.kind === 'deck') hardware.setPlugged(Boolean(input.plugged))
    else if (input.kind === 'drop') {
        if (input.target === 'lva') lvaServer.dropConnections()
        else audioManager.dropConnections()
    } else if (input.kind === 'notify') {
        // Stands in for an automation firing `smartamp_notify`: the browser hands
        // the payload straight to the same queue the event listener feeds.
        notifications.post(input.data ?? {})
    } else if (input.kind === 'simulate') {
        lvaServer.simulate = Boolean(input.enabled)
        bus.log('system', 'note', `pipeline simulation ${lvaServer.simulate ? 'on' : 'off'}`)
    } else if (input.kind === 'dry-run') {
        house.dryRun = Boolean(input.enabled)
        tellSupervisor({dryRun: house.dryRun})
        bus.log('home-assistant', 'note', house.dryRun ? 'dry run on: calls are logged, not sent' : 'dry run off: keys act on the real house')
    } else if (input.kind === 'entity') {
        house.show(String(input.entity), String(input.state), input.attributes ?? {})
        bus.log('home-assistant', 'note', `showing ${input.entity} as ${input.state}`, input.attributes ? JSON.stringify(input.attributes) : undefined)
    } else if (input.kind === 'boot') {
        if (!supervised) {
            bus.log('system', 'note', 'a cold boot needs the supervisor: restart the playground with make dev or make playground')
            return
        }
        tellSupervisor({restartWith: ['--boot'], dryRun: house.dryRun})
        // After this turn, so the page's request is answered before the process goes.
        setTimeout(shutdown, 50)
    } else if (input.kind === 'provision') {
        if (input.step !== 'start') {
            bus.log('system', 'note', 'no provision is running: start one first')
        } else if (!supervised) {
            bus.log('system', 'note', 'a provision needs the supervisor: restart the playground with make dev or make playground')
        } else {
            tellSupervisor({restartWith: ['--provision'], dryRun: house.dryRun})
            setTimeout(shutdown, 50)
        }
    }
}

const server = new PlaygroundServer({bus, onInput: handleInput, port: Number(argument('port', '8787'))})
const url = await server.start()

// The panel is polled rather than pushed on change: several of these live in
// modules that have no reason to know the playground exists.
let lastSnapshot = ''
const snapshotTimer = setInterval(() => {
    const snapshot: PlaygroundSnapshot = {
        deckAttached: hardware.attached,
        deckBrightness: hardware.brightness,
        panel: state.panel,
        page: renderer.currentName(),
        dryRun: house.dryRun,
        lvaConnected: lvaServer.connected,
        audioConnected: audio.connected,
        assist: state.assist,
        micMuted: state.micMuted,
        volMuted: audio.state.volMuted === true,
        musicVolume: audio.state.musicVolume,
        voiceVolume: audio.state.voiceVolume,
        media: state.media,
        sources: audio.state.sources,
        ducked: audioManager.ducked,
        homeAssistant: homeAssistant.connected,
        provisioning: null,
    }
    const serialized = JSON.stringify(snapshot)
    if (serialized === lastSnapshot) return
    lastSnapshot = serialized
    bus.state(snapshot)
}, 200)
snapshotTimer.unref()

bus.log('system', 'note', `playground ready at ${url}`)

// Open a browser only when nobody is watching yet. Under `pnpm dev` the process
// restarts on every rebuild, and an already-open page reconnects within the
// stream's retry window — so this opens one tab on the first run and never
// piles up tabs afterwards.
if (!process.argv.includes('--no-open') && (process.platform === 'darwin' || process.platform === 'linux')) {
    const opener = setTimeout(() => {
        if (server.clients > 0) return
        spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], {stdio: 'ignore', detached: true}).unref()
    }, 1500)
    opener.unref()
}

// Every step here is synchronous: process.exit does not wait for a promise, so
// an async unlink would leave the socket and config file behind on every run.
function shutdown(): void {
    server.close()
    companion.close()
    lvaServer.close()
    audioManager.close()
    fs.rmSync(configPath, {force: true})
    process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
