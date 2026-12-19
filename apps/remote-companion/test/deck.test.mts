import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'

import appShortcut from '../../../plugins/app-shortcut/tile.js'
import audio from '../../../plugins/audio/tile.mts'
import discord from '../../../plugins/discord/tile.mts'
import hueSync from '../../../plugins/hue-sync/tile.mts'
import octocleCi from '../../../plugins/octocle-ci/tile.mts'
import octocleProblems from '../../../plugins/octocle-problems/tile.mts'
import steam from '../../../plugins/steam/tile.mts'
import cycle from '../examples/plugins/cycle.js'
import {configuration, Deck, TileFrames, tileFrame} from '../src/deck.mts'
import {migrateLegacy, profileChoices, selectProfile, settings} from '../src/profiles.mts'

const work = readFileSync('examples/profiles/work.yml', 'utf8')
const gaming = readFileSync('examples/profiles/gaming.yml', 'utf8')
const plugins = {audio, cycle, discord, steam, 'app-shortcut': appShortcut, 'hue-sync': hueSync}

test('separate profiles load and malformed tiles are rejected', () => {
    assert.equal(configuration('work', work).tiles[0]?.label, 'Your CI')
    assert.equal(configuration('gaming', gaming).tiles[0]?.label, 'Chrome')
    assert.throws(() => configuration('work', 'tiles: [{plugin: cycle}]'), /needs a label/)
})

test('the tray can switch profiles without changing the next startup choice', () => {
    const profiles = [['work', work], ['gaming', gaming]] as [string, string][]
    const startup = settings('startup_profile: work').startupProfile
    const [active] = selectProfile(profiles, startup)
    assert.equal(active, 'work')
    const [switched] = selectProfile(profiles, startup, active, 'gaming')
    assert.equal(switched, 'gaming')
    assert.equal(selectProfile(profiles, startup, switched)[0], 'gaming')
    assert.equal(selectProfile(profiles, startup)[0], 'work')
})

test('legacy migration preserves startup choice, plugin path and tiles', () => {
    const legacy = [
        'layout: Gaming Night',
        'plugins_dir: /tmp/plugins',
        'layouts:',
        '  work: [{label: CI, plugin: cycle}]',
        '  Gaming Night: [{label: Steam, plugin: steam}]',
    ].join('\n')
    const migrated = migrateLegacy(legacy)
    assert.deepEqual(settings(migrated.settings), {startupProfile: 'gaming-night', pluginsDir: '/tmp/plugins'})
    assert.deepEqual(profileChoices(migrated.profiles), [
        {id: 'work', label: 'Work'},
        {id: 'gaming-night', label: 'Gaming Night'},
    ])
    const [id, yaml] = migrated.profiles[1] ?? []
    assert.equal(configuration(id, yaml).tiles[0]?.plugin, 'steam')
})

test('plugins publish faces, handle presses and open subpages', async () => {
    const config = configuration('gaming', gaming)
    const updates: (number | string | undefined)[] = []
    let muted = false
    const deck = await Deck.create(config, async (name) => plugins[name], {
        update: (slot) => updates.push(slot),
        openUrl: async (url, chrome) => { updates.push(`${chrome}:${url}`) },
        async openApplication(target) { updates.push(target.macos) },
        readDiscordVoice: async () => muted ? 'muted' : 'unmuted',
        async toggleDiscordVoice() { muted = !muted },
        async runTool(plugin, input) {
            if (plugin === 'hue-sync') return {app: 'open', state: 'bridge_connected'}
            if (plugin === 'audio') return {outputs: [], apps: []}
            assert.equal(plugin, 'steam')
            return (input as {type: string}).type === 'games'
                ? {installed: true, games: [{id: '1145360', name: 'Hades', lastPlayed: 1000}]}
                : {jpeg: null}
        },
        onError: (error) => { throw error },
    })
    await new Promise((resolve) => setTimeout(resolve))
    updates.length = 0
    deck.press(2)
    await Promise.resolve()
    assert.ok(deck.nested)
    assert.equal(deck.face(0)?.label, 'Hades')
    assert.equal(deck.face(1), null)
    deck.back()
    assert.equal(deck.face(1)?.label, 'Lightroom')
    assert.equal(deck.face(2)?.label, 'Steam')
    assert.equal(deck.face(3)?.label, 'Unmuted')
    assert.equal(deck.face(4)?.label, 'Hue Sync')
    assert.equal(deck.face(5)?.label, 'Audio')
    deck.press(3)
    await new Promise((resolve) => setTimeout(resolve))
    assert.equal(deck.face(3)?.label, 'Muted')
    deck.press(0)
    await Promise.resolve()
    assert.deepEqual(updates, [undefined, undefined, 3, 'com.google.Chrome'])
    deck.dispose()
})

test('disposing a layout stops the old plugin lifecycle and face updates', async () => {
    let update = () => {}
    let stopped = false
    const deck = await Deck.create({tiles: [{label: 'Clock', plugin: 'test'}]}, async () => ({setFace}) => {
        update = () => setFace({status: 'tick'})
        return {dispose: () => { stopped = true }}
    }, {update() {}, async openUrl() {}, onError(error) { throw error }})
    deck.dispose()
    update()
    assert.equal(stopped, true)
    assert.equal(deck.face(0)?.status, undefined)
})

test('Back pops one Remote page and showPage replaces the current subpage', async () => {
    const deck = await Deck.create({tiles: [{label: 'Steam', plugin: 'test'}]}, async () => ({showPage, pushPage}) => ({
        press: () => showPage([{label: 'Recent games', press: () => pushPage([{
            label: 'More games', press: () => showPage([{label: 'Refreshed games'}]),
        }])}]),
    }), {update() {}, async openUrl() {}, onError(error) { throw error }})
    assert.equal(deck.nested, false)
    deck.press(0)
    await Promise.resolve()
    assert.equal(deck.face(0)?.label, 'Recent games')
    deck.press(0)
    await Promise.resolve()
    deck.press(0)
    await Promise.resolve()
    assert.equal(deck.face(0)?.label, 'Refreshed games')
    deck.back()
    assert.equal(deck.nested, true)
    assert.equal(deck.face(0)?.label, 'Recent games')
    deck.back()
    assert.equal(deck.nested, false)
    assert.equal(deck.face(0)?.label, 'Steam')
})

test('plugin updates redraw one visible tile without reopening its page after Back', async () => {
    let updateGame = () => {}
    const updates: (number | undefined)[] = []
    const game = {label: 'Game'}
    const deck = await Deck.create({tiles: [{label: 'Steam', plugin: 'test'}]}, async () => ({showPage, updateTile}) => {
        updateGame = () => updateTile(game, {status: 'Launching…'})
        return {press: () => showPage([null, game])}
    }, {update: (slot) => updates.push(slot), async openUrl() {}, onError(error) { throw error }})
    deck.press(0)
    await Promise.resolve()
    updateGame()
    assert.equal(deck.face(1)?.status, 'Launching…')
    assert.deepEqual(updates, [undefined, 1])
    deck.back()
    updateGame()
    assert.equal(deck.face(0)?.label, 'Steam')
    assert.deepEqual(updates, [undefined, 1, undefined])
})

test('a plugin can only send the shortcut configured on its tile', async () => {
    const config = configuration('gaming', 'tiles: [{label: Discord, plugin: test, shortcut: Ctrl+Alt+Shift+M}, {label: Other, plugin: test}]')
    const configured: string[] = []
    const available: boolean[] = []
    const deck = await Deck.create(config, async () => ({pressShortcut}) => {
        available.push(!!pressShortcut)
        return {press: async () => { await pressShortcut?.() }}
    }, {
        update() {},
        async openUrl() {},
        async pressShortcut(shortcut) { configured.push(shortcut); return true },
        onError(error) { throw error },
    })
    deck.press(0)
    deck.press(1)
    await Promise.resolve()
    assert.deepEqual(available, [true, false])
    assert.deepEqual(configured, ['Ctrl+Alt+Shift+M'])
    assert.throws(() => configuration('gaming', 'tiles: [{label: Other, shortcut: Ctrl+M}]'), /Check the options/)
})

test('status-list faces show three rows and count the remaining entries', () => {
    const text: string[] = []
    const context = {
        createLinearGradient: () => ({addColorStop() {}}),
        fillRect() {},
        measureText: () => ({width: 10}),
        fillText: (content: string) => text.push(content),
    }
    const canvas = {getContext: () => context, toDataURL: () => 'data:image/png;base64,PNG'}
    const original = globalThis.document
    Object.defineProperty(globalThis, 'document', {configurable: true, value: {createElement: () => canvas}})
    try {
        tileFrame({
            label: 'AI Agents',
            rows: ['One', 'Two', 'Three', 'Four', 'Five'].map((label) => ({
                label, detail: 'Claude · Working', color: '#fd9865',
            })),
        })
        assert.deepEqual(text, [
            'One', 'Claude · Working', 'Two', 'Claude · Working',
            'Three', 'Claude · Working', '+2 more',
        ])
    } finally {
        if (original === undefined) Reflect.deleteProperty(globalThis, 'document')
        else Object.defineProperty(globalThis, 'document', {configurable: true, value: original})
    }
})

test('Pimus captions every face, so a tile sends its label and colour rather than drawing them', async (t) => {
    const deck = await Deck.create({tiles: [{label: 'AI Agents', plugin: 'test'}]}, async () => ({tileContentSize}) => {
        assert.deepEqual(tileContentSize?.('full'), {width: 120, height: 120})
        assert.deepEqual(tileContentSize?.('caption'), {width: 120, height: 92})
    }, {update() {}, async openUrl() {}, onError(error) { throw error }})
    t.after(() => deck.dispose())

    const text: [string, number][] = []
    const images: number[][] = []
    const context = {
        font: '',
        save() {},
        restore() {},
        fillRect() {},
        drawImage: (_image: unknown, ...bounds: number[]) => images.push(bounds),
        measureText: () => ({width: 10}),
        fillText: (content: string, _x: number, y: number) => text.push([content, y]),
    }
    const canvas = {getContext: () => context, toDataURL: () => 'data:image/png;base64,PNG'}
    Object.defineProperty(globalThis, 'document', {configurable: true, value: {createElement: () => canvas}})
    t.after(() => Reflect.deleteProperty(globalThis, 'document'))

    const image = {width: 120, height: 120} as ImageBitmap
    const face = {layout: 'caption', label: 'AI Agents', image, status: 'Working'} as const
    assert.deepEqual(tileFrame(face), {label: 'AI Agents', image: 'PNG', color: '#38455e'})
    assert.deepEqual(text.splice(0), [['Working', 82]])
    assert.deepEqual(images.pop(), [25, 0, 70, 70])

    assert.deepEqual(tileFrame({...face, layout: 'full', color: '#214a65'}), {label: 'AI Agents', image: 'PNG', color: '#214a65'})
    assert.deepEqual(text, [['Working', 82]])
    assert.deepEqual(images.pop(), [0, 0, 120, 120, 0, 0, 120, 120])
})

test('a Pi that accepts JPEG is sent opaque covers as JPEG and everything else as PNG', (t) => {
    let alpha = 255
    const context = {
        save() {},
        restore() {},
        fillRect() {},
        drawImage() {},
        measureText: () => ({width: 10}),
        fillText() {},
        getImageData: () => ({data: new Uint8ClampedArray(120 * 120 * 4).fill(alpha)}),
    }
    const canvas = {getContext: () => context, toDataURL: (type: string) => `data:${type};base64,${type}`}
    Object.defineProperty(globalThis, 'document', {configurable: true, value: {createElement: () => canvas}})
    t.after(() => Reflect.deleteProperty(globalThis, 'document'))

    const image = {width: 600, height: 900} as ImageBitmap
    const cover = {layout: 'full', label: 'Hades', image} as const
    assert.equal(tileFrame(cover, true).image, 'image/jpeg')
    assert.equal(tileFrame(cover).image, 'image/png')
    assert.equal(tileFrame({...cover, layout: 'caption'}, true).image, 'image/png')
    alpha = 0
    assert.equal(tileFrame(cover, true).image, 'image/png')
})

test('tile frames are encoded once per distinct face, except while a spinner turns', (t) => {
    let encoded = 0
    const context = {
        save() {},
        restore() {},
        fillRect() {},
        drawImage() {},
        measureText: () => ({width: 10}),
        fillText() {},
        beginPath() {},
        arc() {},
        stroke() {},
    }
    const canvas = {getContext: () => context, toDataURL: () => `data:image/png;base64,PNG${++encoded}`}
    Object.defineProperty(globalThis, 'document', {configurable: true, value: {createElement: () => canvas}})
    t.after(() => Reflect.deleteProperty(globalThis, 'document'))

    const frames = new TileFrames()
    const image = {width: 120, height: 120} as ImageBitmap
    const face = {layout: 'caption', label: 'Steam', image, status: 'Today'} as const
    const first = frames.render(face)
    assert.equal(frames.render({...face}), first)
    assert.notEqual(frames.render({...face, status: 'Yesterday'}), first)
    assert.notEqual(frames.render({...face, image: {width: 120, height: 120} as ImageBitmap}), first)
    assert.equal(encoded, 3)
    frames.render({...face, spinner: 1})
    frames.render({...face, spinner: 1})
    assert.equal(encoded, 5)
})

test('Playground audio switches outputs, routes three app dials, cycles banks and preserves levels', async (t) => {
    const settle = () => new Promise<void>((resolve) => setImmediate(resolve))
    let dialUpdates = 0
    const deck = await Deck.create(
        {tiles: [null, {label: 'Audio', plugin: 'audio'}]},
        async () => audio,
        {
            isPlayground: () => true,
            runTool: () => { throw new Error('Playground must not call the native helper') },
            update() {},
            updateDials() { dialUpdates++ },
            async openUrl() {},
            onError(error) { throw error },
        },
    )
    t.after(() => deck.dispose())
    await settle()
    deck.press(1)
    await settle()
    assert.deepEqual([0, 1, 2, 3, 6].map((index) => deck.face(index)?.label), ['Amp', 'Headphones', 'Monitor', undefined, 'More apps'])
    assert.deepEqual([0, 1, 2].map((index) => deck.dial(index)?.label), ['Hades II', 'Discord', 'Spotify'])

    const lit = deck.face(0)?.color
    deck.press(1)
    await settle()
    assert.equal(deck.face(1)?.color, lit)
    assert.notEqual(deck.face(0)?.color, lit)

    deck.dialInput(0, -5)
    deck.dialInput(1, 'press')
    await settle()
    assert.equal(deck.dial(0)?.detail, '65%')
    assert.equal(deck.dial(1)?.detail, 'MUTED')
    assert.equal(dialUpdates, 2)

    deck.press(6)
    await settle()
    assert.deepEqual([0, 1, 2].map((index) => deck.dial(index)?.label), ['Chrome', 'Steam', 'OBS Studio'])
    deck.press(6)
    await settle()
    assert.equal(deck.dial(0)?.label, 'VLC')
    assert.equal(deck.dial(1), null)
    deck.press(6)
    await settle()
    assert.equal(deck.dial(0)?.detail, '65%')
    deck.back()
    assert.equal(deck.dial(0), null)
    assert.equal(deck.nested, false)
})

test('an audio app scan that finishes after Back cannot reopen the page', async (t) => {
    let finishScan: (result: unknown) => void = () => {}
    const deck = await Deck.create({tiles: [{label: 'Audio', plugin: 'audio'}]}, async () => audio, {
        runTool: (plugin, input) => {
            assert.equal(plugin, 'audio')
            assert.deepEqual(input, {type: 'read'})
            return new Promise((resolve) => { finishScan = resolve })
        },
        update() {},
        async openUrl() {},
        onError(error) { throw error },
    })
    t.after(() => deck.dispose())
    deck.press(0)
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(deck.nested, true)
    deck.back()
    finishScan({outputs: [], apps: [{id: 'game', name: 'Game', volume: 80, muted: false, active: true}]})
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(deck.nested, false)
    assert.equal(deck.dial(0), null)
})

test('Octocle paints one wide strip while the layout stays active', async (t) => {
    const updates: string[] = []
    const deck = await Deck.create(
        configuration('work', 'tiles: [{plugin: octocle-ci, label: CI, options: {demo: true}}, {plugin: octocle-problems, label: Logs, options: {demo: true}}]'),
        async (name) => name === 'octocle-ci' ? octocleCi : octocleProblems,
        {
            update() { updates.push('tile') },
            updateStrip() { updates.push('strip') },
            async openUrl() {},
            onError(error) { throw error },
        },
    )
    t.after(() => deck.dispose())
    const home = [deck.face(0), deck.face(1)]
    assert.equal(home[0]?.rows?.[0]?.detail, '3/5 · Building')
    assert.equal(home[1]?.rows?.[0]?.detail, '12× · payments')
    updates.length = 0

    function visibleText(): string[] {
        const text: string[] = []
        const canvas = {
            canvas: {width: 600, height: 100},
            fillRect() {},
            fillText(next: string) { text.push(next) },
            measureText(next: string) { return {width: next.length * 9} },
        }
        deck.activeStrip?.view.draw(canvas as unknown as CanvasRenderingContext2D)
        return text
    }

    deck.press(1)
    await Promise.resolve()
    assert.equal(deck.nested, false)
    assert.deepEqual([deck.face(0), deck.face(1)], home)
    assert.deepEqual(updates, ['strip'])
    assert.match(visibleText().join(' '), /2 open 1 unassigned.*Payment gateway timed out during checkout/)

    const first = deck.activeStrip?.id
    deck.dialInput(0, 1, first)
    await Promise.resolve()
    assert.match(visibleText().join(' '), /Unable to load customer preferences/)
    deck.dialInput(2, 1, first)
    await Promise.resolve()
    assert.match(visibleText().join(' '), /Building 3\/5 jobs.*Remember dashboard filters/)

    deck.press(0)
    await Promise.resolve()
    const second = deck.activeStrip?.id
    assert.notEqual(first, second)
    deck.dialInput(0, 1, first)
    await Promise.resolve()
    assert.match(visibleText().join(' '), /Remember dashboard filters/)
    deck.back(first)
    assert.equal(deck.activeStrip?.id, second)
    deck.back(second)
    assert.equal(deck.activeStrip, undefined)
    assert.deepEqual([deck.face(0), deck.face(1)], home)
})
