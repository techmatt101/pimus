import {Channel, invoke} from '@tauri-apps/api/core'
import {REMOTE_DIAL_COUNT, USB_LEGACY_SLOT_COUNT, type RemoteDialFace, type UsbTileFace} from '../../controller/src/remote/usb-protocol.mjs'
import {DECK_FONT, DECK_SEMIBOLD} from '../../controller/src/streamdeck/tile-geometry.mjs'
import {configuration, Deck, pluginLoader, stripFrame, TileFrames} from './deck.mjs'
import {PluginSettingsSession} from './plugin-settings.mjs'
import {type ConfigFiles, migrateLegacy, profileChoices, selectProfile, settings} from './profiles.mjs'
import {Usb} from './usb.mjs'

let revision = 0
let dialCount = 0
let slotCount = USB_LEGACY_SLOT_COUNT
let stripAvailable = false
let tileCaptions = false
let deck: Deck | undefined
let layout = ''
let activeProfile: string | undefined
let connection = 'Starting…'
let configError = ''
let pluginSettings: PluginSettingsSession | undefined
let trayMenus = Promise.resolve()
let sandbox = false
let reloads = Promise.resolve()
const tileFrames = new TileFrames()
let sentTiles: (UsbTileFace | null)[] = []
let sentDials = ''
let sentStrip = ''

const usb = new Usb({
    status(message, connected) {
        if (!connected) {
            dialCount = 0
            slotCount = USB_LEGACY_SLOT_COUNT
            stripAvailable = false
            tileCaptions = false
            if (deck?.nested || deck?.activeStrip) deck.home()
        }
        connection = message
        updateStatus()
    },
    welcome({slots, dials, strip, tileCaptions: captions}) {
        slotCount = slots
        dialCount = dials === REMOTE_DIAL_COUNT ? dials : 0
        stripAvailable = strip === true
        tileCaptions = captions === true
        if (deck) deck.home()
        else publishPage()
    },
    press(slot, pageRevision) {
        if (revision === pageRevision && Number.isInteger(slot) && slot >= 0 && slot < slotCount) {
            deck?.press(slot)
        }
    },
    back(pageRevision, stripId) {
        if (revision === pageRevision) deck?.back(stripId)
    },
    dial(index, input, pageRevision, stripId) {
        if (revision === pageRevision && Number.isInteger(index) && index >= 0 && index < dialCount) {
            deck?.dialInput(index, input, stripId)
        }
    },
})

function updateStatus(): void {
    const message = configError || [layout, connection].filter(Boolean).join(' · ')
    void invoke('tray_status', {status: message.slice(0, 150)}).catch(console.error)
}

function showError(error: unknown): void {
    console.error(error)
    configError = String(error)
    updateStatus()
}

function render(slot: number): UsbTileFace | null {
    const face = deck?.face(slot)
    if (!face) return null
    return {
        ...tileFrames.render(face, tileCaptions),
        stripLoading: stripAvailable ? face.stripLoading : undefined,
    }
}

function publishPage(): void {
    revision++
    const tiles = Array.from({length: slotCount}, (_, slot) => render(slot))
    const dials = renderDials()
    sentTiles = tiles
    sentDials = JSON.stringify(dials)
    sentStrip = JSON.stringify(null)
    usb.send({type: 'page', revision, tiles, nested: deck?.nested ?? false, dials})
    if (deck?.activeStrip) publishStrip()
}

function publishTile(slot: number): void {
    const face = render(slot)
    const sent = sentTiles[slot]
    if (face?.image === sent?.image && face?.label === sent?.label && face?.stripLoading === sent?.stripLoading) return
    sentTiles[slot] = face
    usb.send({type: 'tile', slot, revision, face})
}

function publishDials(): void {
    const dials = renderDials()
    const key = JSON.stringify(dials)
    if (key === sentDials) return
    sentDials = key
    usb.send({type: 'dials', revision, dials})
}

function publishStrip(): void {
    if (!stripAvailable) return
    const active = deck?.activeStrip
    try {
        const strip = active ? stripFrame(active) : null
        const key = JSON.stringify(strip)
        if (key === sentStrip) return
        sentStrip = key
        usb.send({type: 'strip', revision, strip})
    } catch (error) {
        showError(error)
    }
}

function renderDials(): (RemoteDialFace | null)[] {
    return Array.from({length: dialCount}, (_, index) => {
        const dial = deck?.dial(index)
        if (!dial) return null
        const {label, detail, level, color, press, turn} = dial
        return {label: label.slice(0, 80), detail: detail.slice(0, 40), level, color, canTurn: !!turn, canPress: !!press}
    })
}

async function readProfiles(): Promise<Exclude<ConfigFiles, {legacy: string}>> {
    let files = await invoke<ConfigFiles>('read_config')
    if ('legacy' in files) {
        await invoke('initialize_profiles', migrateLegacy(files.legacy))
        files = await invoke<ConfigFiles>('read_config')
    }
    if ('legacy' in files) throw new Error('Could not migrate config.yml to profiles.')
    return files
}

async function reload(requested?: string): Promise<void> {
    const {settings: yaml, profiles} = await readProfiles()
    const prefs = settings(yaml)
    const [id, source] = selectProfile(profiles, prefs.startupProfile, activeProfile, requested)
    const config = configuration(id, source)
    const choices = profileChoices(profiles)
    const [bundled, plugins] = await Promise.all([
        fetch(new URL('./plugins.json', import.meta.url)).then(async (response): Promise<[string, string][]> => {
            if (!response.ok) throw new Error('Could not read the bundled plugin catalog.')
            return response.json()
        }),
        invoke<[string, string][]>('read_plugins', {pluginsDir: prefs.pluginsDir}),
    ])
    const nextSettings = new PluginSettingsSession(prefs.pluginSettings ?? {}, {
        publish(menus) {
            const pending = trayMenus.then(() => invoke<void>('tray_plugin_menus', {menus}))
            trayMenus = pending.catch(() => {})
            return pending
        },
        openSettings: () => invoke('open_settings'),
        openUrl: (url) => invoke('open_url', {url, chrome: false}),
        readSecret: (scope, key) => invoke('read_plugin_secret', {scope, key}),
        writeSecret: (scope, key, value) => invoke('write_plugin_secret', {scope, key, value}),
        onError: showError,
    }, {
        installed: [...bundled, ...plugins].map(([name]) => name),
        active: new Set(config.tiles.flatMap((tile) => tile?.plugin ? [tile.plugin] : [])),
    })
    let next: Deck | undefined
    let pendingDialRevision: number | undefined
    let pendingStripRevision: number | undefined
    next = await Deck.create(config, pluginLoader([...bundled, ...plugins]), {
        pluginSettings: (scope, plugin) => nextSettings.scope(scope, plugin),
        disposePluginSettings: () => nextSettings.dispose(),
        readData: (plugin) => invoke<unknown[]>('read_plugin_data', {plugin}),
        readApplication: (target) => invoke('read_application', {target}),
        openApplication: (target) => invoke('open_application', {target}),
        readDiscordVoice: () => invoke('discord_voice_state'),
        toggleDiscordVoice(onOpening) {
            const opening = new Channel<null>()
            opening.onmessage = onOpening
            return invoke('toggle_discord_voice', {opening})
        },
        isPlayground: () => sandbox,
        runTool: (plugin, input) => invoke('run_plugin_tool', {plugin, input, pluginsDir: prefs.pluginsDir}),
        dialCount: () => dialCount,
        tileCount: () => slotCount,
        stripAvailable: () => stripAvailable,
        updateStrip() {
            if (!next || next !== deck || pendingStripRevision === revision || !stripAvailable) return
            const pageRevision = revision
            pendingStripRevision = pageRevision
            queueMicrotask(() => {
                if (pendingStripRevision === pageRevision) pendingStripRevision = undefined
                if (next === deck && revision === pageRevision) publishStrip()
            })
        },
        updateDials() {
            if (!next || next !== deck || pendingDialRevision === revision || !dialCount) return
            const pageRevision = revision
            pendingDialRevision = pageRevision
            queueMicrotask(() => {
                if (pendingDialRevision === pageRevision) pendingDialRevision = undefined
                if (next === deck && revision === pageRevision) publishDials()
            })
        },
        update(slot) {
            if (!next || next !== deck) return
            if (slot === undefined) publishPage()
            else if (slot < slotCount) publishTile(slot)
        },
        async openUrl(url, chrome = false) {
            if (sandbox && !url.startsWith('steam://rungameid/')) {
                await invoke('tray_status', {status: `Playground · Would open ${url}`})
            } else {
                await invoke('open_url', {url, chrome})
            }
        },
        async pressShortcut(shortcut, {app, onOpening} = {}) {
            if (sandbox && !app) {
                await invoke('tray_status', {status: `Playground · Would press ${shortcut}`})
                return false
            }
            const opening = new Channel<null>()
            opening.onmessage = () => onOpening?.()
            await invoke('press_shortcut', {shortcut, app, opening})
            return true
        },
        onError: showError,
    })
    deck?.dispose()
    deck = next
    pluginSettings = nextSettings
    pluginSettings.activate()
    activeProfile = id
    layout = choices.find((choice) => choice.id === id)?.label ?? id
    configError = ''
    publishPage()
    updateStatus()
    await invoke('tray_profiles', {profiles: choices, active: id})
}

function queueReload(profile?: string): void {
    reloads = reloads.then(() => reload(profile)).catch(showError)
}

async function loadCaptionFont(): Promise<void> {
    const response = await fetch(new URL('./fonts/BarlowCondensed-SemiBold.ttf', import.meta.url))
    if (!response.ok) throw new Error('Could not load the Stream Deck caption font.')
    const font = new FontFace(DECK_FONT, await response.arrayBuffer(), {weight: String(DECK_SEMIBOLD)})
    document.fonts.add(await font.load())
}

const events = new Channel<string>()
events.onmessage = (action) => {
    if (action === 'reload') queueReload()
    else if (action.startsWith('plugin:')) pluginSettings?.select(action.slice('plugin:'.length))
    else if (action.startsWith('profile:')) queueReload(action.slice('profile:'.length))
    else if (action === 'usb' || action === 'playground') {
        deck?.home()
        sandbox = action === 'playground'
        void usb.configure(sandbox)
    }
}
void loadCaptionFont().catch(console.error).then(() => invoke<boolean>('register_tray', {events})).then((playground) => {
    sandbox = playground
    queueReload()
    return usb.configure(playground)
}).catch(showError)
