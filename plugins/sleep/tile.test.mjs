import assert from 'node:assert/strict'
import test from 'node:test'
import tile from '../dist/sleep.js'

function setup({playground = false, runTool} = {}) {
    const face = {label: 'Sleep'}
    const instance = tile({
        setFace: (patch) => Object.assign(face, patch),
        isPlayground: () => playground,
        runTool,
    })
    return {face, press: instance.press}
}

test('Playground previews the Sleep tile without calling the host helper', async () => {
    const {face, press} = setup({playground: true, runTool() { assert.fail('Unexpected sleep request') }})
    assert.equal(face.label, 'Sleep')
    assert.equal(face.layout, 'caption')
    await press()
    assert.equal(face.status, 'Would sleep')
})

test('a key press requests sleep once while the helper is running', async () => {
    const requests = []
    let finish
    const {face, press} = setup({runTool(request) {
        requests.push(request)
        return new Promise((resolve) => { finish = resolve })
    }})
    assert.deepEqual(requests, [])
    const first = press()
    assert.equal(face.status, 'Sleeping…')
    await press()
    assert.deepEqual(requests, [{type: 'sleep'}])
    finish({ok: true})
    await first
    assert.equal(face.status, undefined)
})

test('a missing or failing helper reports the result on the tile', async () => {
    const missing = setup({runTool: async () => null})
    await missing.press()
    assert.equal(missing.face.status, 'Helper missing')

    const error = new Error('Sleep request denied')
    const denied = setup({async runTool() { throw error }})
    await assert.rejects(denied.press(), error)
    assert.equal(denied.face.status, 'Sleep failed')
})
