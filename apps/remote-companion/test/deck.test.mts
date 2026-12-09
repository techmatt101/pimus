import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'

import cycle from '../examples/plugins/cycle.js'
import steam from '../examples/plugins/steam.js'
import {configuration, Deck} from '../src/deck.mts'

const yaml = readFileSync('examples/config.yml', 'utf8')
const plugins = {cycle, steam}

test('YAML selects the local layout and rejects malformed tiles', () => {
    assert.equal(configuration(yaml).tiles[0]?.label, 'CI')
    assert.equal(configuration(yaml.replace('layout: work', 'layout: gaming')).tiles[0]?.label, 'Chrome')
    assert.throws(() => configuration('layout: work\nlayouts: {work: [{plugin: cycle}]}'), /needs a label/)
})

test('plugins publish faces, handle presses and open subpages', async () => {
    const config = configuration(yaml.replace('layout: work', 'layout: gaming'))
    const updates: (number | string | undefined)[] = []
    const deck = await Deck.create(config, async (name) => plugins[name], {
        update: (slot) => updates.push(slot),
        openUrl: async (url, chrome) => { updates.push(`${chrome}:${url}`) },
        onError: (error) => { throw error },
    })
    updates.length = 0
    deck.press(1)
    await Promise.resolve()
    assert.equal(deck.face(1)?.label, 'Hades')
    deck.press(1)
    await Promise.resolve()
    assert.equal(deck.face(1)?.status, 'Selected')
    deck.press(0)
    await Promise.resolve()
    assert.equal(deck.face(1)?.label, 'Steam')
    deck.press(2)
    await Promise.resolve()
    assert.equal(deck.face(2)?.status, 'Muted')
    deck.press(0)
    await Promise.resolve()
    assert.deepEqual(updates, [undefined, undefined, undefined, 2, 'true:https://www.google.com/'])
})

test('disposing a layout stops the old plugin lifecycle and face updates', async () => {
    let update = () => {}
    let stopped = false
    const deck = await Deck.create({name: 'test', tiles: [{label: 'Clock', plugin: 'test'}]}, async () => ({setFace}) => {
        update = () => setFace({status: 'tick'})
        return {dispose: () => { stopped = true }}
    }, {update() {}, async openUrl() {}, onError(error) { throw error }})
    deck.dispose()
    update()
    assert.equal(stopped, true)
    assert.equal(deck.face(0)?.status, undefined)
})
