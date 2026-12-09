import assert from 'node:assert/strict'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'

import plugin from '../dist/steam.js'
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

test('Steam plugin shows recently played games and opens a launch URL from a second page', async (t) => {
    let page
    let status
    const addresses = []
    const games = Array.from({length: 7}, (_, index) => ({
        id: String(index + 1),
        name: 'Game ' + (index + 1),
        lastPlayed: 1000 + index,
    }))
    const instance = plugin({
        options: {},
        async readData() { return [{games}] },
        setFace(face) { status = face.status },
        showPage(tiles) { page = tiles },
        pushPage(tiles) { page = tiles },
        async openUrl(url) { addresses.push(url) },
    })
    t.after(() => instance.dispose())
    await Promise.resolve()
    assert.equal(status, 'Recent games')
    instance.press()
    assert.equal(page[0].label, 'Game 7')
    assert.equal(page[5].label, 'More games')
    page[5].press()
    assert.equal(page.length, 2)
    await page[0].press()
    assert.deepEqual(addresses, ['steam://rungameid/2'])
})
