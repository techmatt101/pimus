import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import test from 'node:test'

import {runHaCommand} from '../../src/actions/catalog.mjs'
import {HomeAssistantClient} from '../../src/home-assistant/client.mjs'
import {favouritePlaylists} from '../../src/home-assistant/music-library.mjs'
import {NotificationCenter} from '../../src/home-assistant/notifications.mjs'
import {entityDial} from '../../src/streamdeck/dials/entity-dial.mjs'
import type {Logger} from '../../src/log.mjs'
import type WebSocket from 'ws'

const ignore = (): void => {
}
const quiet: Logger = {debug: ignore, info: ignore, warn: ignore, error: ignore}

class FakeWebSocket extends EventEmitter {
    static readonly OPEN = 1
    static readonly instances: FakeWebSocket[] = []
    readonly sent: Record<string, unknown>[] = []
    readyState = FakeWebSocket.OPEN

    constructor(readonly uri: string) {
        super()
        FakeWebSocket.instances.push(this)
    }

    send(value: string): void {
        this.sent.push(JSON.parse(value) as Record<string, unknown>)
    }

    deliver(message: Record<string, unknown>): void {
        this.emit('message', Buffer.from(JSON.stringify(message)))
    }

    lastOf(type: string): Record<string, unknown> | undefined {
        return [...this.sent].reverse().find((message) => message.type === type)
    }
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 1))

test('the deck subscribes to the entities it watches and follows their diffs', async () => {
    const client = new HomeAssistantClient({
        url: 'http://homeassistant.local:8123',
        token: 'token',
        WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
        logger: quiet,
    })
    client.connect()
    const socket = FakeWebSocket.instances[0]
    assert.ok(socket)

    // Tiles mount before the socket authenticates, so the first subscription
    // carries whatever the deck settled on.
    client.watch(['light.desk'], () => {
    })
    socket.deliver({type: 'auth_required'})
    socket.deliver({type: 'auth_ok'})

    const subscribe = socket.lastOf('subscribe_entities')
    assert.deepEqual(subscribe?.entity_ids, ['light.desk'])
    const subscriptionId = subscribe?.id

    socket.deliver({
        id: subscriptionId,
        type: 'event',
        event: {a: {'light.desk': {s: 'on', a: {friendly_name: 'Desk', brightness: 120}}}},
    })
    assert.equal(client.entity('light.desk')?.state, 'on')
    assert.equal(client.entity('light.desk')?.attributes.brightness, 120)

    // A diff carries only what moved: `+` overwrites, `-` names what went away.
    socket.deliver({
        id: subscriptionId,
        type: 'event',
        event: {c: {'light.desk': {'+': {s: 'off'}, '-': {a: ['brightness']}}}},
    })
    assert.equal(client.entity('light.desk')?.state, 'off')
    assert.equal(client.entity('light.desk')?.attributes.brightness, undefined)
    assert.equal(client.entity('light.desk')?.attributes.friendly_name, 'Desk')

    // An attribute-only change keeps the state it did not mention.
    socket.deliver({
        id: subscriptionId,
        type: 'event',
        event: {c: {'light.desk': {'+': {a: {brightness: 4}}}}},
    })
    assert.equal(client.entity('light.desk')?.state, 'off')
    assert.equal(client.entity('light.desk')?.attributes.brightness, 4)

    // A page change replaces the subscription once, with the set it settled on.
    const unwatch = client.watch(['sensor.office'], () => {
    })
    client.watch(['scene.evening'], () => {
    })
    unwatch()
    await settle()
    assert.deepEqual(socket.lastOf('unsubscribe_events')?.subscription, subscriptionId)
    assert.deepEqual(socket.lastOf('subscribe_entities')?.entity_ids, ['light.desk', 'scene.evening'])

    // The replacement's first block is authoritative: an entity the old
    // subscription cached but the new one does not carry is gone.
    const replacement = socket.lastOf('subscribe_entities')?.id
    socket.deliver({
        id: replacement,
        type: 'event',
        event: {a: {'scene.evening': {s: 'unknown', a: {}}}},
    })
    assert.equal(client.entity('light.desk'), undefined)
    assert.equal(client.entity('scene.evening')?.state, 'unknown')

    socket.deliver({id: replacement, type: 'event', event: {r: ['scene.evening']}})
    assert.equal(client.entity('scene.evening'), undefined)
})

test('an intent is posted for the device behind the entity, looked up once', async () => {
    const posted: {url: string; body: unknown}[] = []
    const client = new HomeAssistantClient({
        url: 'http://homeassistant.local:8123/',
        token: 'token',
        WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
        fetchImpl: async (url, init) => {
            posted.push({url: String(url), body: JSON.parse(String(init?.body))})
            return new Response('{}', {status: 200})
        },
        logger: quiet,
    })
    client.connect()
    const socket = FakeWebSocket.instances.at(-1)
    assert.ok(socket)
    socket.deliver({type: 'auth_ok'})

    client.intent('HassStartTimer', {minutes: 5}, 'assist_satellite.office_amp')
    const lookup = socket.lastOf('config/entity_registry/get')
    assert.equal(lookup?.entity_id, 'assist_satellite.office_amp')
    socket.deliver({id: lookup?.id, type: 'result', success: true, result: {device_id: 'dev-1'}})
    await settle()

    assert.equal(posted[0]?.url, 'http://homeassistant.local:8123/api/intent/handle')
    assert.deepEqual(posted[0]?.body, {
        name: 'HassStartTimer',
        data: {minutes: 5},
        device_id: 'dev-1',
    })

    // The registry answer is kept, so pressing the key again is one request.
    client.intent('HassCancelTimer', {}, 'assist_satellite.office_amp')
    await settle()
    assert.equal(socket.sent.filter((message) => message.type === 'config/entity_registry/get').length, 1)
    assert.deepEqual(posted[1]?.body, {
        name: 'HassCancelTimer',
        data: {},
        device_id: 'dev-1',
    })
})

test('the favourite playlists are read from Music Assistant through its loaded config entry', async () => {
    const client = new HomeAssistantClient({
        url: 'http://homeassistant.local:8123',
        token: 'token',
        WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
        logger: quiet,
    })
    client.connect()
    const socket = FakeWebSocket.instances.at(-1)
    assert.ok(socket)
    socket.deliver({type: 'auth_ok'})

    const read = favouritePlaylists(client, 4)
    const entries = socket.lastOf('config_entries/get')
    assert.equal(entries?.domain, 'music_assistant')
    socket.deliver({id: entries?.id, type: 'result', success: true, result: [
        {entry_id: 'old', state: 'not_loaded'},
        {entry_id: 'ma-1', state: 'loaded'},
    ]})
    await settle()

    const library = socket.lastOf('call_service')
    assert.equal(library?.return_response, true)
    assert.equal(`${String(library?.domain)}.${String(library?.service)}`, 'music_assistant.get_library')
    assert.deepEqual(library?.service_data, {
        config_entry_id: 'ma-1', media_type: 'playlist', favorite: true, order_by: 'sort_name', limit: 4,
    })
    socket.deliver({id: library?.id, type: 'result', success: true, result: {context: {}, response: {items: [
        {name: 'Mellow', uri: 'library://playlist/1', media_type: 'playlist'},
        {name: 'Rock', uri: 'library://playlist/2', media_type: 'playlist'},
    ]}}})
    assert.deepEqual(await read, [
        {name: 'Mellow', uri: 'library://playlist/1', mediaType: 'playlist'},
        {name: 'Rock', uri: 'library://playlist/2', mediaType: 'playlist'},
    ])
})

test('a doorbell banner carries the camera still taken when it rang, and only its text when there is none', async () => {
    const requested: {url: string; authorization: string | null}[] = []
    const still = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
    const client = new HomeAssistantClient({
        url: 'http://homeassistant.local:8123',
        token: 'token',
        WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
        fetchImpl: async (url, init) => {
            requested.push({url: String(url), authorization: new Headers(init?.headers).get('authorization')})
            return String(url).includes('camera.front_door')
                ? new Response(still, {status: 200})
                : new Response('', {status: 404})
        },
        logger: quiet,
    })
    const notifications = new NotificationCenter({ha: client, logger: quiet})
    notifications.start()
    client.connect()
    const socket = FakeWebSocket.instances.at(-1)
    assert.ok(socket)
    socket.deliver({type: 'auth_ok'})

    const ring = (camera: string): void => socket.deliver({
        type: 'event',
        event: {event_type: 'smartamp_notify', data: {title: 'FRONT DOOR', message: 'SOMEONE IS AT THE DOOR', camera}},
    })
    ring('camera.front_door')
    ring('camera.back_door')

    assert.equal(requested[0]?.url, 'http://homeassistant.local:8123/api/camera_proxy/camera.front_door?width=360')
    assert.equal(requested[0]?.authorization, 'Bearer token')
    assert.equal(requested.length, 2, 'both stills are taken as the bell rings, not when the banner shows')

    const first = notifications.current(0)
    assert.equal(first?.message, 'SOMEONE IS AT THE DOOR')
    assert.deepEqual(await first?.image, still)
    notifications.dismiss()
    const second = notifications.current(0)
    assert.equal(second?.message, 'SOMEONE IS AT THE DOOR')
    assert.equal(await second?.image, undefined)
})

test('a toggle shows at once, waits for Home Assistant, and rolls back if it never answers', async () => {
    const client = new HomeAssistantClient({
        url: 'http://homeassistant.local:8123',
        token: 'token',
        WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
        predictionTimeoutMilliseconds: 60,
        predictionDisagreedMilliseconds: 15,
        logger: quiet,
    })
    client.connect()
    const socket = FakeWebSocket.instances.at(-1)
    assert.ok(socket)
    let repaints = 0
    let pendingWhenTold = false
    client.watch(['fan.office'], () => {
        repaints += 1
        pendingWhenTold = client.pending('fan.office')
    })
    socket.deliver({type: 'auth_required'})
    socket.deliver({type: 'auth_ok'})
    const subscriptionId = socket.lastOf('subscribe_entities')?.id
    socket.deliver({id: subscriptionId, type: 'event', event: {a: {'fan.office': {s: 'off', a: {percentage: 0}}}}})

    runHaCommand('toggle', {ha: client, entity: 'fan.office'})
    assert.equal(socket.lastOf('call_service')?.service, 'toggle')
    assert.equal(client.entity('fan.office')?.state, 'on')
    assert.equal(client.pending('fan.office'), true)
    assert.equal(pendingWhenTold, true)

    // The diff is against what Home Assistant last reported, not the prediction,
    // and a report that agrees with the prediction answers it.
    repaints = 0
    socket.deliver({id: subscriptionId, type: 'event', event: {c: {'fan.office': {'+': {s: 'on', a: {percentage: 50}}}}}})
    assert.equal(client.pending('fan.office'), false)
    assert.equal(client.entity('fan.office')?.attributes.percentage, 50)
    assert.ok(repaints > 0)

    runHaCommand('toggle', {ha: client, entity: 'fan.office'})
    assert.equal(client.entity('fan.office')?.state, 'off')
    repaints = 0
    await new Promise((resolve) => setTimeout(resolve, 90))
    assert.equal(client.pending('fan.office'), false)
    assert.equal(client.entity('fan.office')?.state, 'on')
    assert.equal(client.entity('fan.office')?.attributes.percentage, 50)
    assert.ok(repaints > 0)

    // A report that does not agree leaves the prediction showing, and is itself
    // shown soon after, well before an unanswered prediction would give up.
    runHaCommand('toggle', {ha: client, entity: 'fan.office'})
    socket.deliver({id: subscriptionId, type: 'event', event: {c: {'fan.office': {'+': {a: {percentage: 75}}}}}})
    assert.equal(client.entity('fan.office')?.state, 'off')
    assert.equal(client.pending('fan.office'), true)
    await new Promise((resolve) => setTimeout(resolve, 35))
    assert.equal(client.pending('fan.office'), false)
    assert.equal(client.entity('fan.office')?.state, 'on')
    assert.equal(client.entity('fan.office')?.attributes.percentage, 75)
})

test('a turned dial keeps the level the hand left while earlier commands land', async () => {
    const client = new HomeAssistantClient({
        url: 'http://homeassistant.local:8123',
        token: 'token',
        WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
        logger: quiet,
    })
    client.connect()
    const socket = FakeWebSocket.instances.at(-1)
    assert.ok(socket)
    client.watch(['light.office'], ignore)
    socket.deliver({type: 'auth_required'})
    socket.deliver({type: 'auth_ok'})
    const subscriptionId = socket.lastOf('subscribe_entities')?.id
    const report = (brightness: number): void => {
        socket.deliver({id: subscriptionId, type: 'event', event: {c: {'light.office': {'+': {a: {brightness}}}}}})
    }
    const brightness = (): unknown => client.entity('light.office')?.attributes.brightness
    const sent = (): unknown => (socket.lastOf('call_service')?.service_data as {brightness?: number} | undefined)?.brightness
    const calls = (): number => socket.sent.filter((message) => message.type === 'call_service').length
    const wait = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds))
    socket.deliver({id: subscriptionId, type: 'event', event: {a: {'light.office': {s: 'on', a: {brightness: 51}}}}})

    const dial = entityDial(client, 'BRIGHTNESS', 'light.office')
    assert.ok(dial?.right && dial.left)

    // The first detent reaches the light at once, not after the knob rests.
    dial.right()
    const first = brightness()
    assert.equal(dial.detail(), '30%')
    await wait(5)
    assert.equal(calls(), 1)
    assert.equal(sent(), first)

    // The hand keeps turning; the commands behind it are spaced out.
    dial.right()
    dial.right()
    const turned = brightness()
    assert.notEqual(turned, first)
    await wait(5)
    assert.equal(calls(), 1)

    // The first command lands while the knob is ahead of it: the reading stays
    // with the hand, and the next detent counts on from there.
    report(Number(first))
    assert.equal(brightness(), turned)
    assert.equal(client.pending('light.office'), true)
    dial.right()
    const left = brightness()
    assert.ok(Number(left) > Number(turned))

    // The spacing ends on where the knob stopped.
    await wait(300)
    assert.equal(calls(), 2)
    assert.equal(sent(), left)

    // A group reports member by member; only the level that was asked for answers.
    report(Number(left) - 40)
    assert.equal(brightness(), left)
    report(Number(left))
    assert.equal(brightness(), left)
    assert.equal(client.pending('light.office'), false)

    // Settled, a change made elsewhere shows at once.
    report(26)
    assert.equal(brightness(), 26)

})

test('a dropped socket reconnects, but a rejected token is not retried', async () => {
    const errors: string[] = []
    const client = new HomeAssistantClient({
        url: 'http://homeassistant.local:8123',
        token: 'token',
        reconnectMilliseconds: 1,
        WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
        logger: {...quiet, error: (message: unknown) => errors.push(String(message))},
    })
    client.connect()
    const first = FakeWebSocket.instances.at(-1)
    assert.ok(first)
    first.deliver({type: 'auth_required'})
    first.deliver({type: 'auth_ok'})
    assert.equal(client.connected, true)

    first.emit('close')
    assert.equal(client.connected, false)
    await new Promise((resolve) => setTimeout(resolve, 20))
    const second = FakeWebSocket.instances.at(-1)
    assert.ok(second && second !== first, 'an ordinary drop opens a new socket')

    const opened = FakeWebSocket.instances.length
    second.deliver({type: 'auth_required'})
    second.deliver({type: 'auth_invalid', message: 'Invalid access token or password'})
    second.emit('close')
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(FakeWebSocket.instances.length, opened, 'no socket is opened after the token is rejected')
    assert.equal(client.connected, false)
    assert.equal(errors.length, 1)
    assert.match(errors[0] ?? '', /HOME_ASSISTANT_TOKEN/)
})
