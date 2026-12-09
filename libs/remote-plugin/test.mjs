import assert from 'node:assert/strict'
import {setImmediate} from 'node:timers/promises'
import test from 'node:test'

import {definePlugin} from './index.mjs'

test('instances handle their own press and stop their timers on disposal', ({mock}) => {
    mock.timers.enable({apis: ['setInterval']})
    const plugin = definePlugin(({setFace, onPress, every}) => {
        let count = 0
        onPress(() => setFace({status: String(++count)}))
        every(1000, () => setFace({label: 'Tick'}))
    })
    const first = []
    const second = []
    const a = plugin({setFace: (face) => first.push(face)})
    const b = plugin({setFace: (face) => second.push(face)})
    a.press()
    a.press()
    b.press()
    a.dispose()
    mock.timers.tick(1000)
    b.dispose()
    assert.deepEqual(first, [{status: '1'}, {status: '2'}])
    assert.deepEqual(second, [{status: '1'}, {label: 'Tick'}])
})

test('JSON polling repeats after a response and aborts outstanding work on disposal', async ({mock}) => {
    mock.timers.enable({apis: ['setTimeout']})
    let request
    let requests = 0
    mock.method(globalThis, 'fetch', async (_, {signal}) => {
        if (++requests === 1) return Response.json({status: 'Ready'})
        request = signal
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    })

    const faces = []
    let error
    const plugin = definePlugin(({setFace, pollJson}) => {
        pollJson('https://example.com/status.json', {
            intervalMs: 100,
            onData: (data) => setFace(data),
            onError: (cause) => { error = cause },
        })
    })
    const instance = plugin({setFace: (face) => faces.push(face)})
    await setImmediate()
    assert.deepEqual(faces, [{status: 'Ready'}])
    mock.timers.tick(100)
    assert.equal(requests, 2)
    instance.dispose()
    assert.equal(request.aborted, true)
    await setImmediate()
    mock.timers.tick(100)
    assert.equal(requests, 2)
    assert.equal(error, undefined)
})
