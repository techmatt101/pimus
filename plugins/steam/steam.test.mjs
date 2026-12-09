import assert from 'node:assert/strict'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {setImmediate} from 'node:timers/promises'
import {createCanvas} from '@napi-rs/canvas'

import plugin from '../dist/steam.js'
import {cachedCover} from './art.mjs'
import {recentGames} from './library.mjs'

test('Steam sync sorts played games from installed libraries and ignores stale manifests', (t) => {
    const root = mkdtempSync(join(tmpdir(), 'pimus-steam-'))
    t.after(() => rmSync(root, {recursive: true, force: true}))
    const steam = join(root, 'Steam')
    const extra = join(root, 'Extra Steam')
    mkdirSync(join(steam, 'steamapps'), {recursive: true})
    mkdirSync(join(extra, 'steamapps'), {recursive: true})
    writeFileSync(join(steam, 'steamapps', 'libraryfolders.vdf'), '"libraryfolders" {\n' +
        '"0" { "path" ' + JSON.stringify(steam) + ' }\n' +
        '"1" { "path" ' + JSON.stringify(extra) + ' }\n' +
        '"2" { "path" ' + JSON.stringify(join(root, 'unmounted')) + ' }\n}')

    function manifest(library, id, name, lastPlayed, flags) {
        writeFileSync(join(library, 'steamapps', 'appmanifest_' + id + '.acf'),
            '"AppState" { "appid" "' + id + '" "name" ' + JSON.stringify(name) +
            ' "LastPlayed" "' + lastPlayed + '" "StateFlags" "' + flags + '" }')
    }
    manifest(steam, '10', 'First game', 100, 4)
    manifest(extra, '10', 'First game', 200, 6)
    manifest(steam, '20', 'Game with "quotes"', 300, 4)
    manifest(steam, '30', 'Never played', 0, 4)
    manifest(extra, '40', 'Uninstalled', 400, 1)
    assert.deepEqual(recentGames(steam), [
        {id: '20', name: 'Game with "quotes"', lastPlayed: 300},
        {id: '10', name: 'First game', lastPlayed: 200},
    ])
})

test('Steam reads artwork from a hashed library cache folder', async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'pimus-steam-art-'))
    t.after(() => rmSync(root, {recursive: true, force: true}))
    const folder = join(root, 'appcache', 'librarycache', '42', 'hash')
    mkdirSync(folder, {recursive: true})
    writeFileSync(join(folder, 'library_600x900.jpg'), createCanvas(300, 450).toBuffer('image/jpeg'))
    const cover = await cachedCover(root, '42')
    assert.equal(Buffer.from(cover, 'base64').readUInt16BE(0), 0xffd8)
    assert.equal(await cachedCover(root, '43'), undefined)
})

test('Steam fills all six slots and shows launch feedback on the pressed game', async (t) => {
    let page
    const statuses = []
    const addresses = []
    const games = Array.from({length: 7}, (_, index) => ({
        id: String(index + 1),
        name: 'Game ' + (index + 1),
        lastPlayed: 1000 + index,
    }))
    const instance = plugin({
        options: {},
        async readData() { return [{games}] },
        setFace(face) { statuses.push(face.status) },
        showPage(tiles) { page = tiles },
        updateTile(tile, patch) { Object.assign(tile, patch) },
        async openUrl(url) { addresses.push(url) },
    })
    t.after(() => instance.dispose())
    await setImmediate()
    assert.deepEqual(statuses, ['Sync Steam', undefined])
    instance.press()
    assert.deepEqual(page.map(({label}) => label), ['Game 7', 'Game 6', 'Game 5', 'Game 4', 'Game 3', 'Game 2'])
    const game = page[5]
    const initialStatus = game.status
    const launch = game.press()
    assert.equal(game.status, 'Launching…')
    assert.equal(game.spinner, 0)
    await game.press()
    await launch
    assert.deepEqual(addresses, ['steam://rungameid/2'])
    assert.equal(game.status, initialStatus)
    assert.equal(game.spinner, undefined)
})

test('Steam sample games show feedback without opening the Steam client', async () => {
    let page
    const addresses = []
    const instance = plugin({
        options: {demo: true},
        setFace() {},
        showPage(tiles) { page = tiles },
        updateTile(tile, patch) { Object.assign(tile, patch) },
        async openUrl(url) { addresses.push(url) },
    })
    instance.press()
    const launch = page[0].press()
    assert.equal(page[0].status, 'Launching…')
    assert.deepEqual(addresses, [])
    await launch
    assert.equal(page[0].status, 'Sample game')
    assert.deepEqual(addresses, [])
    instance.dispose()
})
