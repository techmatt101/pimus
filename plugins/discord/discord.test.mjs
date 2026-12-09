import assert from 'node:assert/strict'
import test from 'node:test'
import plugin from '../dist/discord.js'

function tile(options, pressShortcut) {
    const face = {}
    const instance = plugin({options, pressShortcut, setFace: (patch) => Object.assign(face, patch)})
    return {face, press: instance.press}
}

test('Discord sends its configured shortcut and reports the handoff', async () => {
    let sent = 0
    const {face, press} = tile({}, async ({app}) => {
        assert.equal(app, 'discord')
        sent++
        return true
    })
    await press()
    assert.equal(sent, 1)
    assert.equal(face.status, 'Shortcut sent')
})

test('Discord shows startup feedback and ignores another tap while waiting to send mute', async () => {
    let finishOpening
    const ready = new Promise((resolve) => { finishOpening = resolve })
    let requests = 0
    const {face, press} = tile({}, async ({onOpening}) => {
        requests++
        onOpening()
        await ready
        return true
    })
    const launch = press()
    assert.equal(face.status, 'Opening Discord…')
    await press()
    assert.equal(requests, 1)
    finishOpening()
    await launch
    assert.equal(face.status, 'Shortcut sent')
})

test('Playground reports a preview and demo toggles without sending a shortcut', async () => {
    const preview = tile({}, async () => false)
    await preview.press()
    assert.equal(preview.face.status, 'Shortcut preview')

    const demo = tile({demo: true}, async () => assert.fail('Demo sent a shortcut'))
    assert.equal(demo.face.status, 'Unmuted')
    demo.press()
    assert.equal(demo.face.status, 'Muted')
    demo.press()
    assert.equal(demo.face.status, 'Unmuted')
})

test('Discord without a configured shortcut has a setup message', () => {
    const {face, press} = tile({})
    assert.equal(face.status, 'Set up keybind')
    assert.equal(press, undefined)
})
