import assert from 'node:assert/strict'
import test from 'node:test'
import tile from '../dist/profile-switch.js'

const ids = ['dev', 'gaming', 'work']

function setup(active, switchProfile, available = ids) {
    const face = {label: 'Profile'}
    const instance = tile({
        setFace: (patch) => Object.assign(face, patch),
        profiles: () => available.map((id) => ({id, label: id.toUpperCase(), active: id === active})),
        switchProfile,
    })
    return {face, press: instance.press}
}

test('a press opens the next profile and wraps after the last', async () => {
    const requests = []
    const request = async (id) => { requests.push(id) }
    const {face, press} = setup('dev', request)
    assert.equal(face.status, undefined)
    await press()
    assert.equal(face.status, undefined)
    await setup('work', request).press()
    assert.deepEqual(requests, ['gaming', 'dev'])
})

test('presses during a switch are ignored and a failure can be retried', async () => {
    const error = new Error('broken profile')
    let calls = 0
    const {face, press} = setup('dev', async () => { calls++; throw error })
    const first = press()
    await press()
    assert.equal(calls, 1)
    await assert.rejects(first, error)
    assert.equal(face.status, 'Switch failed')
    await assert.rejects(press(), error)
    assert.equal(calls, 2)
})

test('a lone profile stays put and an older companion asks for an update', async () => {
    await setup('dev', () => assert.fail('Nothing to switch to'), ['dev']).press()
    const face = {}
    await tile({setFace: (patch) => Object.assign(face, patch)}).press()
    assert.equal(face.status, 'Update Pimus Remote')
})
