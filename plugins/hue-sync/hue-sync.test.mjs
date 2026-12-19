import assert from 'node:assert/strict'
import test from 'node:test'
import {setImmediate} from 'node:timers/promises'

import plugin from '../dist/hue-sync.js'

const ON = '#8a4bb0'
const OFF = '#3d3346'

function start(runTool, extra = {}) {
    const face = {}
    const instance = plugin({
        options: {},
        runTool,
        setFace(patch) { Object.assign(face, patch) },
        ...extra,
    })
    return {instance, face}
}

test('Hue Sync lights the tile while syncing and toggles it with a press', async (t) => {
    let state = 'bridge_connected'
    const requests = []
    const {instance, face} = start(async ({type}) => {
        requests.push(type)
        if (type === 'start') state = 'syncing'
        if (type === 'stop') state = 'bridge_connected'
        return {app: 'open', state}
    })
    t.after(() => instance.dispose())
    await setImmediate()
    assert.equal(face.color, OFF)
    assert.equal(face.label, undefined)
    assert.equal(face.status, undefined)
    await instance.press()
    assert.equal(face.color, ON)
    await instance.press()
    assert.equal(face.color, OFF)
    assert.deepEqual(requests, ['state', 'start', 'stop'])
})

test('Hue Sync boots the app when it is closed or its remote control is off', async (t) => {
    for (const app of ['closed', 'remote-off']) {
        for (const found of [true, false]) {
            const requests = []
            const fallback = []
            const {instance, face} = start(async ({type}) => {
                requests.push(type)
                return type === 'open' ? {opened: found} : {app}
            }, {async openApplication(target) { fallback.push(target) }})
            t.after(() => instance.dispose())
            await setImmediate()
            assert.equal(face.color, OFF)
            await instance.press()
            assert.deepEqual(requests, ['state', 'open'])
            assert.deepEqual(fallback, found ? [] : [{windows: 'HueSync.exe'}])
        }
    }
})
