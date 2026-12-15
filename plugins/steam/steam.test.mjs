import assert from 'node:assert/strict'
import test from 'node:test'
import {setImmediate} from 'node:timers/promises'

import plugin from '../dist/steam.js'

function games(count) {
    return Array.from({length: count}, (_, index) => ({
        id: String(index + 1),
        name: 'Game ' + (index + 1),
        lastPlayed: 1000 + index,
    }))
}

function start(runTool, extra = {}) {
    let page
    const statuses = []
    const instance = plugin({
        options: {},
        runTool,
        setFace(face) { if ('status' in face) statuses.push(face.status) },
        showPage(tiles) { page = tiles },
        isPageVisible(tiles) { return tiles === page },
        updateTile(tile, patch) { Object.assign(tile, patch) },
        async openUrl() {},
        ...extra,
    })
    return {instance, statuses, page: () => page}
}

test('Steam fills all six slots from the helper and shows launch feedback on the pressed game', async (t) => {
    const addresses = []
    const requests = []
    const {instance, statuses, page} = start(async (input) => {
        requests.push(input)
        return input.type === 'games' ? {installed: true, games: games(7)} : {jpeg: null}
    }, {async openUrl(url) { addresses.push(url) }})
    t.after(() => instance.dispose())
    await setImmediate()
    assert.deepEqual(statuses, ['Loading…', undefined])
    assert.deepEqual(requests.filter(({type}) => type === 'cover').map(({id}) => id), ['7', '6', '5', '4', '3', '2'])
    const opening = instance.press()
    assert.equal(page()?.length, 6)
    assert.ok(page().every((tile) => tile.image === undefined))
    await opening
    assert.deepEqual(page().map(({label}) => label), ['Game 7', 'Game 6', 'Game 5', 'Game 4', 'Game 3', 'Game 2'])
    const game = page()[5]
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

test('Steam says why it has no games', async (t) => {
    for (const [response, status] of [
        [null, 'Helper missing'],
        [{installed: false}, 'Steam not found'],
        [{installed: true, games: []}, 'No recent games'],
    ]) {
        const {instance, statuses, page} = start(async () => response)
        t.after(() => instance.dispose())
        await setImmediate()
        assert.equal(statuses.at(-1), status)
        instance.press()
        assert.deepEqual(page().map(({label}) => label), ['Steam'])
    }
    const {instance, statuses} = start(undefined)
    t.after(() => instance.dispose())
    await setImmediate()
    assert.equal(statuses.at(-1), 'Update Pimus Remote')
})
