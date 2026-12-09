import assert from 'node:assert/strict'
import test from 'node:test'
import plugin from '../dist/discord.js'

function tile(context, testContext) {
    const face = {}
    const instance = plugin({options: {}, ...context, setFace: (patch) => Object.assign(face, patch)})
    testContext.after(() => instance.dispose())
    return {face, press: instance.press}
}

test('Discord shows its logo when closed and reflects the current microphone state', async (t) => {
    t.mock.timers.enable({apis: ['setInterval']})
    let state = 'closed'
    const {face, press} = tile({
        async readDiscordVoice() { return state },
        async toggleDiscordVoice(onOpening) {
            onOpening()
            assert.equal(face.status, 'Opening Discord…')
            state = 'muted'
        },
    }, t)
    await Promise.resolve()
    assert.equal(face.label, 'Discord')
    assert.equal(face.status, undefined)

    await press()
    assert.equal(face.label, 'Muted')
    assert.equal(face.status, undefined)

    state = 'unmuted'
    t.mock.timers.tick(1000)
    await Promise.resolve()
    assert.equal(face.label, 'Unmuted')

    state = 'closed'
    t.mock.timers.tick(1000)
    await Promise.resolve()
    assert.equal(face.label, 'Discord')
})

test('Discord keeps its logo if the open app’s microphone state is unavailable', async (t) => {
    const {face} = tile({
        async readDiscordVoice() { return 'permission' },
        async toggleDiscordVoice() {},
    }, t)
    await Promise.resolve()
    assert.equal(face.label, 'Discord')
    assert.equal(face.status, 'Allow Accessibility')
})

test('Discord demo toggles sample states without contacting the desktop', (t) => {
    const {face, press} = tile({
        options: {demo: true},
        async toggleDiscordVoice() { assert.fail('Demo contacted Discord') },
    }, t)
    assert.equal(face.label, 'Discord')
    press()
    assert.equal(face.label, 'Muted')
    press()
    assert.equal(face.label, 'Unmuted')
})

test('an older companion can still send a keybind without inventing a mute state', async (t) => {
    const {face, press} = tile({
        async pressShortcut({app}) { assert.equal(app, 'discord'); return true },
    }, t)
    await press()
    assert.equal(face.label, 'Discord')
    assert.equal(face.status, undefined)
})
