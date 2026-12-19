import assert from 'node:assert/strict'
import test from 'node:test'
import {setImmediate} from 'node:timers/promises'

import plugin from '../dist/audio.js'

const DEVICES = [
    {id: 'fiio', name: 'Speakers (FiiO K11 R2R)', device: 'FiiO K11 R2R', kind: 'speakers'},
    {id: 'amp', name: 'Speakers (Office Amp USB)', device: 'Office Amp USB', kind: 'speakers'},
    {id: 'steam', name: 'Speakers (Steam Streaming Speakers)', device: 'Steam Streaming Speakers', kind: 'speakers'},
]

function start(t, options, helper) {
    const deck = {face: {}, tiles: undefined, dials: undefined}
    const instance = plugin({
        options,
        isPlayground: () => false,
        runTool: helper,
        setFace(patch) { Object.assign(deck.face, patch) },
        dialCount: () => 3,
        tileCount: () => 7,
        showPage(tiles, dials) { Object.assign(deck, {tiles, dials}) },
        isPageVisible: (tiles) => deck.tiles === tiles,
        updateTile: Object.assign,
        updateDial: Object.assign,
    })
    t.after(() => instance.dispose())
    return Object.assign(deck, {press: instance.press})
}

test('one page switches the output and turns a loud game down', async (t) => {
    let current = 'amp'
    let volume = 100
    const devices = () => DEVICES.map((device) => ({...device, default: device.id === current}))
    const game = () => ({id: 'game', name: 'Game', volume, muted: false, active: true})
    const deck = start(t, {outputs: [
        {match: 'fiio', label: 'Headphones', icon: 'headphones'},
        {match: 'Steam Streaming', hide: true},
    ]}, async (request) => {
        if (request.type === 'output') {
            current = request.id
            return devices()
        }
        if (request.type === 'app') {
            volume += request.delta
            return game()
        }
        return {outputs: devices(), apps: [game()]}
    })
    await setImmediate()
    assert.equal(deck.face.label, undefined)
    await deck.press()
    const page = deck.tiles
    assert.deepEqual(page.map((tile) => tile.label), ['Headphones', 'Office Amp USB'])
    const lit = page[1].color

    page[0].press()
    deck.dials[0].turn(-4)
    await setImmediate()
    assert.equal(current, 'fiio')
    assert.equal(deck.tiles, page)
    assert.equal(page[0].color, lit)
    assert.notEqual(page[1].color, lit)
    assert.equal(deck.dials[0].detail, '80%')
})

test('Audio says it is unavailable without its helper', async (t) => {
    const deck = start(t, {}, async () => null)
    await setImmediate()
    assert.equal(deck.face.status, 'Unavailable')
})
