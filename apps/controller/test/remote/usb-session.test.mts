import assert from 'node:assert/strict'
import {EventEmitter, once} from 'node:events'
import test from 'node:test'
import {createCanvas} from '@napi-rs/canvas'

import {USB_REMOTE_TIMEOUT_MS, USB_REMOTE_VERSION, type UsbRemoteReply} from '../../src/remote/usb-protocol.mjs'
import {UsbRemoteSession} from '../../src/remote/usb-session.mjs'

const face = {image: createCanvas(120, 120).toBuffer('image/png').toString('base64')}
const page = {type: 'page', revision: 1, tiles: [face, null, null, null, null, null]}

function connect() {
    const replies: UsbRemoteReply[] = []
    const events = new EventEmitter()
    const session = new UsbRemoteSession({
        onChange: () => events.emit('change'),
        send: (reply) => {
            replies.push(reply)
            if (reply.type === 'error') events.emit('protocol-error')
        },
    })
    const hello = {type: 'hello', version: USB_REMOTE_VERSION}
    const send = (message: unknown, now = 0) => session.receive(JSON.stringify(message), now)
    return {session, replies, send, hello, events}
}

test('USB requires hello and routes presses only to the displayed page revision', {timeout: 2000}, async () => {
    const {session, replies, send, hello, events} = connect()
    send(page)
    session.press(0)
    assert.deepEqual(replies, [])

    send({...hello, version: 1})
    assert.deepEqual(replies.pop(), {type: 'error', code: 'version'})
    send(hello)
    assert.deepEqual(replies.pop(), {type: 'welcome', version: USB_REMOTE_VERSION, slots: 6})

    send(page)
    await once(events, 'change')
    send({type: 'tile', revision: 1, slot: 1, face})
    await once(events, 'change')
    session.press(1)
    assert.deepEqual(replies.pop(), {type: 'press', revision: 1, slot: 1})

    send({...page, revision: 2})
    send({type: 'tile', revision: 1, slot: 1, face})
    send({type: 'tile', revision: 2, slot: 2, face})
    await once(events, 'change')
    await once(events, 'change')
    assert.equal(session.tile(1), undefined)
    session.press(0)
    assert.deepEqual(replies.pop(), {type: 'press', revision: 2, slot: 0})
})

test('heartbeat expiry and a new host clear faces and invalidate older updates', {timeout: 2000}, async () => {
    const {session, replies, send, hello, events} = connect()
    send(hello)
    send(page)
    await once(events, 'change')
    assert.ok(session.tile(0)?.image)
    send({type: 'ping'}, 100)
    assert.deepEqual(replies.pop(), {type: 'pong'})
    session.expire(USB_REMOTE_TIMEOUT_MS)
    assert.ok(session.tile(0))
    session.expire(USB_REMOTE_TIMEOUT_MS + 100)
    assert.equal(session.tile(0), undefined)

    send(hello)
    send(page)
    send(hello)
    send({...page, tiles: [{image: 'abc'}, null, null, null, null, null]})
    await once(events, 'protocol-error')
    assert.deepEqual(replies.pop(), {type: 'error', code: 'message'})
    assert.equal(session.tile(0), undefined)
})
