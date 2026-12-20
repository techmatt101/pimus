import assert from 'node:assert/strict'
import test from 'node:test'
import plugin from '../dist/vorssaint-keep-awake.js'

const settle = () => new Promise((resolve) => setImmediate(resolve))

function tile(context, testContext) {
    const face = {label: 'Keep Awake'}
    const instance = plugin({
        options: {},
        isPlayground: () => false,
        ...context,
        setFace: (patch) => Object.assign(face, patch),
    })
    testContext.after(() => instance.dispose())
    return {face, press: instance.press}
}

test('the tile shows Vorssaint’s session and toggles it with the profile shortcut', async (t) => {
    t.mock.timers.enable({apis: ['setInterval', 'setTimeout', 'Date'], now: 0})
    let session = {running: true, active: false, endsAt: null}
    const shortcuts = []
    const {face, press} = tile({
        runTool: async (request) => {
            assert.deepEqual(request, {type: 'status'})
            return session
        },
        pressShortcut: async () => {
            shortcuts.push('pressed')
            session = {running: true, active: true, endsAt: 65 * 60_000}
            return true
        },
    }, t)
    await settle()
    assert.equal(face.status, 'Off')
    assert.equal(face.layout, 'caption')

    const pressing = press()
    await settle()
    t.mock.timers.tick(600)
    await pressing
    assert.deepEqual(shortcuts, ['pressed'])
    assert.equal(face.status, '1h 05m left')

    t.mock.timers.tick(5 * 60_000)
    await settle()
    assert.equal(face.status, '1h 00m left')

    session = {running: true, active: true, endsAt: null}
    t.mock.timers.tick(5000)
    await settle()
    assert.equal(face.status, 'On')
})

test('a closed Vorssaint is opened on press instead of sending the shortcut', async (t) => {
    t.mock.timers.enable({apis: ['setInterval', 'setTimeout']})
    const opened = []
    const {face, press} = tile({
        runTool: async () => ({running: false, active: false, endsAt: null}),
        pressShortcut: async () => assert.fail('Sent the shortcut to a closed Vorssaint'),
        openApplication: async (target) => { opened.push(target) },
    }, t)
    await settle()
    assert.equal(face.status, 'Vorssaint closed')
    const pressing = press()
    await settle()
    t.mock.timers.tick(600)
    await pressing
    assert.deepEqual(opened, [{macos: 'com.vorssaint.utils'}])
})

test('a missing helper or shortcut is named on the tile', async (t) => {
    const missing = tile({runTool: async () => null}, t)
    await settle()
    assert.equal(missing.face.status, 'Helper missing')
    await missing.press()
    assert.equal(missing.face.status, 'Set shortcut')
})

test('Playground simulates a session without calling the helper', async (t) => {
    const {face, press} = tile({
        isPlayground: () => true,
        runTool: () => assert.fail('Playground called the helper'),
        pressShortcut: async () => false,
    }, t)
    assert.equal(face.status, 'Off')
    await press()
    assert.equal(face.status, '1h 00m left')
    await press()
    assert.equal(face.status, 'Off')
})
