import assert from 'node:assert/strict'
import {EventEmitter, once} from 'node:events'
import test from 'node:test'
import {createCanvas} from '@napi-rs/canvas'

import {REMOTE_SLOT_COUNT, REMOTE_STRIP_HEIGHT, REMOTE_STRIP_WIDTH, USB_REMOTE_TIMEOUT_MS, USB_REMOTE_VERSION, type UsbRemoteReply} from '../../src/remote/usb-protocol.mjs'
import {UsbRemoteSession} from '../../src/remote/usb-session.mjs'
import {createOfflineHomeAssistant} from '../../src/home-assistant/client.mjs'
import {remoteTiles} from '../../src/streamdeck/features/remote.mjs'
import {tileAt} from '../../src/streamdeck/grid.mjs'
import {BackTile} from '../../src/streamdeck/tiles/back-tile.mjs'

const face = {image: createCanvas(120, 120).toBuffer('image/png').toString('base64')}
const page = {type: 'page', revision: 1, tiles: [face, null, null, null, null, null]}

function connect() {
    const replies: UsbRemoteReply[] = []
    const events = new EventEmitter()
    const session = new UsbRemoteSession({
        onConnection: () => events.emit('connection'),
        send: (reply) => {
            replies.push(reply)
            if (reply.type === 'error') events.emit('protocol-error')
        },
    })
    session.watch((change) => events.emit('change', change))
    const hello = {type: 'hello', version: USB_REMOTE_VERSION}
    const send = (message: unknown, now = 0) => session.receive(JSON.stringify(message), now)
    return {session, replies, send, hello, events}
}

test('a companion that supports seven slots can use physical key eight', {timeout: 2000}, async () => {
    const {session, replies, send, hello, events} = connect()
    send({...hello, slots: REMOTE_SLOT_COUNT})
    const welcome = replies.at(-1)
    assert.equal(welcome?.type === 'welcome' && welcome.slots, 7)
    send({...page, tiles: [...page.tiles, face]})
    await once(events, 'change')
    assert.ok(session.tile(6)?.image)

    const feature = remoteTiles({ha: createOfflineHomeAssistant(), remote: session})
    const grid = feature?.pages[0]?.grid
    assert.ok(grid)
    tileAt(grid, 7)?.press?.()
    assert.deepEqual(replies.pop(), {type: 'press', slot: 6, revision: 1})

    send(hello)
    assert.deepEqual(replies.pop(), {type: 'welcome', version: USB_REMOTE_VERSION, slots: 6, dials: 3, strip: true, jpeg: true})
    send(page)
    await once(events, 'change')
    assert.equal(session.tile(6), undefined)
})

test('USB requires hello and routes presses only to the displayed page revision', {timeout: 2000}, async () => {
    const {session, replies, send, hello, events} = connect()
    send(page)
    session.press(0)
    assert.deepEqual(replies, [])

    send({...hello, version: 1})
    assert.deepEqual(replies.pop(), {type: 'error', code: 'version'})
    send(hello)
    assert.deepEqual(replies.pop(), {type: 'welcome', version: USB_REMOTE_VERSION, slots: 6, dials: 3, strip: true, jpeg: true})

    send(page)
    await once(events, 'change')
    assert.equal(session.tile(0)?.label, '')
    send({type: 'tile', revision: 1, slot: 1, face: {...face, label: ' AI Agents '}})
    assert.deepEqual(await once(events, 'change'), [1])
    assert.equal(session.tile(1)?.label, 'AI Agents')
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

test('dial input follows the current USB page and stops after Back or disconnect', {timeout: 2000}, async () => {
    const {session, replies, send, hello, events} = connect()
    const game = {label: 'Game', detail: '90%', level: 0.9, canTurn: true, canPress: true}
    send(hello)
    send({...page, nested: true, dials: [game, null]})
    await once(events, 'change')
    session.dialInput(0, -5)
    assert.deepEqual(replies.pop(), {type: 'dial', index: 0, input: -5, revision: 1})
    session.dialInput(0, 'press')
    assert.deepEqual(replies.pop(), {type: 'dial', index: 0, input: 'press', revision: 1})

    send({type: 'dials', revision: 1, dials: [{...game, detail: '65%', level: 0.65}]})
    await once(events, 'change')
    assert.equal(session.dial(0)?.level, 0.65)
    session.dialInput(1, 1)
    assert.equal(replies.at(-1)?.type, 'welcome')

    send({...page, revision: 2})
    send({type: 'dials', revision: 1, dials: [game]})
    await once(events, 'change')
    assert.equal(session.dial(0), undefined)
    session.dialInput(0, 1)
    assert.equal(replies.at(-1)?.type, 'welcome')

    send({...page, revision: 3, dials: [game]})
    await once(events, 'change')
    session.reset()
    assert.equal(session.dial(0), undefined)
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

    const jpeg = (size: number) => ({image: createCanvas(size, size).toBuffer('image/jpeg').toString('base64')})
    send(hello)
    send({...page, tiles: [jpeg(120), null, null, null, null, null]})
    await once(events, 'change')
    assert.ok(session.tile(0)?.image)
    send({...page, revision: 2, tiles: [jpeg(240), null, null, null, null, null]})
    await once(events, 'protocol-error')
    assert.deepEqual(replies.pop(), {type: 'error', code: 'message'})
})

test('Back targets the displayed nested page and falls through on Remote home or disconnect', {timeout: 2000}, async () => {
    const {session, replies, send, hello, events} = connect()
    const opened: string[] = []
    const back = new BackTile('HOME', () => session.back(), 'BACK')
    back.mount({openPage: (name) => opened.push(name), invalidate() {}})
    send(hello)
    send(page)
    await once(events, 'change')
    back.press()
    assert.deepEqual(opened, ['HOME'])

    send({...page, revision: 2, nested: true})
    await once(events, 'change')
    back.press()
    assert.deepEqual(replies.pop(), {type: 'back', revision: 2})
    assert.deepEqual(opened, ['HOME'])

    send({...page, revision: 3})
    await once(events, 'change')
    back.press()
    send({...page, revision: 4, nested: true})
    await once(events, 'change')
    session.reset()
    back.press()
    assert.deepEqual(opened, ['HOME', 'HOME', 'HOME'])
})

test('strip frames leave the Remote keys in place and scope dial and Back replies', {timeout: 2000}, async () => {
    const {session, replies, send, hello, events} = connect()
    const image = createCanvas(REMOTE_STRIP_WIDTH, REMOTE_STRIP_HEIGHT).toBuffer('image/png').toString('base64')
    const strip = {id: 3, image, dials: [{canTurn: true}, null, {canPress: true}]}
    send(hello)
    send(page)
    await once(events, 'change')
    const original = session.tile(0)

    send({type: 'strip', revision: 1, strip})
    await once(events, 'change')
    assert.equal(session.strip()?.width, REMOTE_STRIP_WIDTH)
    assert.equal(session.tile(0), original)
    session.dialInput(0, -2)
    assert.deepEqual(replies.pop(), {type: 'dial', index: 0, input: -2, revision: 1, stripId: 3})
    session.dialInput(1, -2)
    assert.equal(replies.at(-1)?.type, 'welcome')
    session.dialInput(2, 'press')
    assert.deepEqual(replies.pop(), {type: 'dial', index: 2, input: 'press', revision: 1, stripId: 3})
    assert.equal(session.back(), true)
    assert.deepEqual(replies.pop(), {type: 'back', revision: 1, stripId: 3})

    send({type: 'strip', revision: 1, strip: null})
    await once(events, 'change')
    assert.equal(session.strip(), undefined)
    assert.equal(session.back(), false)
    assert.equal(session.tile(0), original)

    send({type: 'strip', revision: 1, strip})
    await once(events, 'change')
    send({...page, revision: 2})
    send({type: 'strip', revision: 1, strip})
    await once(events, 'change')
    assert.equal(session.strip(), undefined)
})

test('a slow strip press shows loading until the tile’s strip arrives', {timeout: 2000}, async () => {
    const {session, replies, send, hello, events} = connect()
    const image = createCanvas(REMOTE_STRIP_WIDTH, REMOTE_STRIP_HEIGHT).toBuffer('image/png').toString('base64')
    const strip = {id: 3, image, dials: [], slot: 0}
    const tiles = [{...face, stripLoading: 'Loading details…'}, {...face, stripLoading: 'Loading other view…'}, ...page.tiles.slice(2)]
    send(hello)
    send({...page, tiles})
    await once(events, 'change')

    session.press(0)
    assert.deepEqual(replies.pop(), {type: 'press', slot: 0, revision: 1})
    assert.equal(session.stripLoading(), undefined)
    await once(events, 'change')
    assert.equal(session.stripLoading(), 'Loading details…')
    send({type: 'strip', revision: 1, strip})
    await once(events, 'change')
    assert.equal(session.stripLoading(), undefined)
    assert.ok(session.strip())

    // The active tile toggles its view closed without announcing another load.
    session.press(0)
    assert.equal(session.stripLoading(), undefined)
    session.press(1)
    await once(events, 'change')
    assert.equal(session.stripLoading(), 'Loading other view…')
    send({type: 'strip', revision: 1, strip})
    await once(events, 'change')
    assert.equal(session.stripLoading(), 'Loading other view…')
    send({type: 'strip', revision: 1, strip: {...strip, id: 4, slot: 1}})
    await once(events, 'change')
    assert.equal(session.stripLoading(), undefined)

    assert.equal(session.back(), true)
    await once(events, 'change')
    assert.equal(session.stripLoading(), 'Returning…')
    send({type: 'strip', revision: 1, strip: null})
    await once(events, 'change')
    assert.equal(session.stripLoading(), undefined)
    assert.equal(session.strip(), undefined)
})

test('the REMOTE key opens its page only while a companion is connected', () => {
    const {session, send, hello, events} = connect()
    const opened: string[] = []
    let changes = 0
    events.on('connection', () => changes++)
    const key = remoteTiles({ha: createOfflineHomeAssistant(), remote: session})?.key
    assert.ok(key)
    key.mount?.({invalidate() {}, openPage: (name) => opened.push(name)})

    key.press()
    assert.deepEqual(opened, [])
    send(hello, 0)
    assert.ok(session.connected())
    assert.equal(changes, 1)
    key.press()
    assert.deepEqual(opened, ['REMOTE'])

    session.expire(USB_REMOTE_TIMEOUT_MS)
    assert.equal(session.connected(), false)
    assert.equal(changes, 2)
    key.press()
    assert.deepEqual(opened, ['REMOTE'])
})
