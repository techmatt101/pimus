import {VoiceDucker} from './audio/ducking.mjs'
import {AudioClient} from './audio/client.mjs'
import {loadConfig} from './config.mjs'
import {defaultRouteExists, HealthMonitor} from './health.mjs'
import {createOfflineHomeAssistant, HomeAssistantClient} from './home-assistant/client.mjs'
import {NotificationCenter} from './home-assistant/notifications.mjs'
import {keepAlive} from './keep-alive.mjs'
import {logger} from './log.mjs'
import {readProvisioning, runProvisioning} from './provisioning.mjs'
import {ControlModel, createState} from './state.mjs'
import {SystemPower} from './system-power.mjs'
import {LvaClient} from './voice/lva-client.mjs'
import {ReSpeakerController} from './voice/respeaker.mjs'

const log = logger('main')

// Exit rather than leave a half-alive daemon holding the deck's last image.
process.on('uncaughtException', (error) => {
    log.error('uncaught exception', error)
    process.exit(1)
})
process.on('unhandledRejection', (reason) => {
    log.error('unhandled rejection', reason)
    process.exit(1)
})

const config = loadConfig()

const provisioning = readProvisioning()
if (provisioning) {
    const deck = config.streamdeck?.enabled ? await import('./streamdeck/control-surface.mjs') : null
    await runProvisioning(config, provisioning, deck?.createProvisioningSurface(provisioning) ?? null)
}

const state = createState()

const audio = new AudioClient({
    socketPath: config.audio_socket,
    onStateChange: () => {
        state.volMuted = audio.state.volMuted === true
        // The deck refuses audio changes while the manager is away; say so now, not at the next sample.
        if (audio.connected !== state.health.audio) health.sample()
        model.notify()
    },
})

const model = new ControlModel(state, () => audio.state)

// No exit handler releases the duck: the manager ties it to this socket, so closing it restores the music.
const ducker = config.ducking?.enabled
    ? new VoiceDucker({setDuck: (active) => audio.setDuck(active)})
    : null

const respeaker = config.respeaker?.enabled
    ? new ReSpeakerController({
        config: config.respeaker,
        voiceEnabled: config.voice_enabled,
        speechLevel: () => audio.voiceLevel,
        onSpeechMeter: (active) => audio.setVoiceMeter(active),
    })
    : null

const homeAssistant = config.home_assistant?.enabled
    ? new HomeAssistantClient({
        url: config.home_assistant.url,
        token: config.home_assistant.token,
        onStateChange: () => model.notify(),
    })
    : createOfflineHomeAssistant()

// Only the deck's strip drains the queue, so a unit without one must not fill it.
const notifications = config.streamdeck?.enabled
    ? new NotificationCenter({
        ha: homeAssistant,
        onChange: () => model.notify(),
    })
    : undefined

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
})

const systemPower = new SystemPower()

// Dynamic: a unit without a deck is never sent the packages this module needs.
const surface = config.streamdeck?.enabled && notifications
    ? (await import('./streamdeck/control-surface.mjs')).createControlSurface({
        model,
        clock: Date.now,
        lva,
        audio,
        ha: homeAssistant,
        notifications,
        postNotification: (data) => notifications.post(data),
        shutdown: () => systemPower.shutdown(),
        reboot: () => systemPower.reboot(),
        reattachRespeaker: () => void respeaker?.reattach(),
        ...(config.sleep ? {sleep: config.sleep} : {}),
        ...(config.remote ? {remote: config.remote} : {}),
        ...(config.home_assistant?.house ? {house: config.home_assistant.house} : {}),
        ...(config.home_assistant?.room ? {room: config.home_assistant.room} : {}),
    })
    : null

// The deck and ring keep their last image, so blank both, but never let a stuck USB write hold up the stop.
const shutdown = (): void => {
    void Promise.race([
        Promise.all([surface?.releasePanel(), respeaker?.release()]),
        new Promise((resolve) => setTimeout(resolve, 1500)),
    ]).finally(() => process.exit(0))
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)

const health = new HealthMonitor({
    model,
    notifications,
    sources: {
        network: () => defaultRouteExists(),
        ha: config.home_assistant?.enabled ? () => homeAssistant.connected : () => true,
        audio: () => audio.connected,
        usbPlayback: () => audio.state.sources.usb?.available === true,
    },
})

respeaker?.start()
audio.connect()
notifications?.start()
health.start()
if (homeAssistant instanceof HomeAssistantClient) homeAssistant.connect()
if (config.voice_enabled) lva.connect()

await (surface ? surface.run() : keepAlive())
