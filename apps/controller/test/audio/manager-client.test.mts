import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {AudioClient} from '../../src/audio/client.mjs'

async function waitFor(condition: () => boolean): Promise<void> {
    for (let attempt = 0; attempt < 500 && !condition(); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2))
    }
    assert.ok(condition())
}

class FakeSocket extends EventEmitter {
    readonly written: string[] = []

    write(value: string): void {
        this.written.push(value)
    }

    destroy(): void {
        this.emit('close')
    }
}

test('route toggles travel over the audio manager socket and survive reconnects', async (context) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pimus-audio-sock-'))
    context.after(() => fs.rmSync(directory, {recursive: true, force: true}))
    const socketPath = path.join(directory, 'audio.sock')
    const received: string[] = []
    const connections: net.Socket[] = []
    const server = net.createServer((connection) => {
        connections.push(connection)
        connection.setEncoding('utf8')
        connection.on('data', (chunk) => received.push(...String(chunk).split('\n').filter(Boolean)))
        connection.on('error', () => {
        })
    })
    await new Promise<void>((resolve) => server.listen(socketPath, resolve))
    context.after(() => server.close())

    let changes = 0
    const client = new AudioClient({
        socketPath,
        reconnectMilliseconds: 1,
        onStateChange: () => {
            changes += 1
        },
        logger: {
            log: () => {
            }, error: () => {
            }
        },
    })
    context.after(() => client.close())
    client.connect()

    // A client with no cache adopts the manager's state.
    await waitFor(() => received.length >= 1)
    assert.deepEqual(JSON.parse(received[0] ?? ''), {command: 'get-state'})
    connections[0]?.write(`${JSON.stringify({event: 'state', sources: {aux: {enabled: true}, usb: {enabled: false}}})}\n`)
    await waitFor(() => client.state.sources.aux?.enabled === true)

    // Toggles update the cache immediately and send an absolute state.
    client.setSourceState('usb', 'toggle')
    assert.equal(client.state.sources.usb?.enabled, true)
    await waitFor(() => received.length >= 2)
    assert.deepEqual(JSON.parse(received[1] ?? ''), {command: 'set-source-state', name: 'usb', state: 'on'})

    // A restarted manager restores its own levels, under any default a
    // provision has moved, so the client adopts them rather than its cache.
    const changesBeforeDrop = changes
    connections[0]?.destroy()
    await waitFor(() => received.length >= 3)
    assert.deepEqual(JSON.parse(received[2] ?? ''), {command: 'get-state'})
    connections[1]?.write(`${JSON.stringify({event: 'state', sources: {aux: {enabled: false}, usb: {enabled: true}}})}\n`)
    await waitFor(() => client.state.sources.aux?.enabled === false)
    assert.equal(received.length, 3)
    assert.ok(changes > changesBeforeDrop)
})

test('toggles before the first state sync defer to the manager', () => {
    const fake = new FakeSocket()
    const client = new AudioClient({
        socketPath: '/nowhere/audio.sock',
        connectSocket: () => fake as unknown as net.Socket,
        logger: {
            log: () => {
            }, error: () => {
            }
        },
    })
    client.connect()
    fake.emit('connect')

    // With no authoritative state yet, an empty cache would resolve any toggle
    // to "on"; the raw command must go to the manager instead.
    client.setSourceState('aux', 'toggle')
    assert.deepEqual(JSON.parse(fake.written.at(-1) ?? ''), {
        command: 'set-source-state',
        name: 'aux',
        state: 'toggle',
    })
    assert.deepEqual(client.state, {sources: {}, routesKnown: false, connected: true})

    // Once synced, toggles resolve locally and travel as absolute states.
    fake.emit('data', '{"event":"state","sources":{"aux":{"enabled":true}}}\n')
    client.setSourceState('aux', 'toggle')
    assert.deepEqual(JSON.parse(fake.written.at(-1) ?? ''), {
        command: 'set-source-state',
        name: 'aux',
        state: 'off',
    })
    assert.deepEqual(client.state, {sources: {aux: {enabled: false}}, routesKnown: true, connected: true})
    client.close()
})

test('the manager\'s route list says which routes this unit has at all', () => {
    const fake = new FakeSocket()
    const client = new AudioClient({
        socketPath: '/nowhere/audio.sock',
        connectSocket: () => fake as unknown as net.Socket,
        logger: {
            log: () => {
            }, error: () => {
            }
        },
    })
    client.connect()
    fake.emit('connect')

    // An empty cache before the manager has answered means nothing is known
    // yet, which must not read as "this unit has no routes".
    assert.equal(client.state.routesKnown, false)

    // A unit with no ADC and no USB gadget is configured with neither route, so
    // an empty list is a legitimate answer once it is the manager's own.
    fake.emit('data', '{"event":"state","sources":{}}\n')
    assert.equal(client.state.routesKnown, true)
    assert.equal('aux' in client.state.sources, false)

    // What this unit has stays known across a drop, until the manager answers
    // the reconnect's get-state.
    fake.emit('data', '{"event":"state","sources":{"usb":{"enabled":false,"available":true}}}\n')
    assert.equal(client.state.sources.usb?.available, true)
    fake.emit('close')
    assert.equal(client.state.routesKnown, true)
    assert.equal('usb' in client.state.sources, true)
    assert.equal('aux' in client.state.sources, false)
    client.close()
})

test('the volume mute travels as an absolute state and follows the manager', () => {
    const fake = new FakeSocket()
    const client = new AudioClient({
        socketPath: '/nowhere/audio.sock',
        connectSocket: () => fake as unknown as net.Socket,
        logger: {
            log: () => {
            }, error: () => {
            }
        },
    })
    client.connect()
    fake.emit('connect')
    fake.emit('data', '{"event":"state","sources":{},"music_bus":{"muted":false}}\n')
    assert.equal(client.state.volMuted, false)

    client.setMusicMute(true)
    assert.equal(client.state.volMuted, true)
    assert.deepEqual(JSON.parse(fake.written.at(-1) ?? ''), {command: 'set-music-mute', muted: true})

    // A mute made anywhere else, such as a computer's mute key on the USB
    // gadget, reaches the deck through the same broadcast.
    fake.emit('data', '{"event":"state","sources":{},"music_bus":{"muted":false}}\n')
    assert.equal(client.state.volMuted, false)
    client.close()
})

test('the volume dial steps the music level by five and toggles the mute beside it', () => {
    const fake = new FakeSocket()
    const client = new AudioClient({
        socketPath: '/nowhere/audio.sock',
        connectSocket: () => fake as unknown as net.Socket,
        logger: {
            log: () => {
            }, error: () => {
            }
        },
    })
    client.connect()
    fake.emit('connect')

    client.setVolume('up')
    assert.equal(fake.written.some((line) => line.includes('set-music-volume')), false)

    fake.emit('data', '{"event":"state","sources":{},"music_bus":{"volume":40,"muted":false}}\n')
    client.setVolume('up')
    assert.equal(client.state.musicVolume, 45)
    client.setVolume('down')
    client.setVolume('down')
    assert.equal(client.state.musicVolume, 35)

    client.setVolume('vol_mute')
    assert.equal(client.state.volMuted, true)
    assert.equal(client.state.musicVolume, 35)
    client.setVolume('vol_mute')
    assert.equal(client.state.volMuted, false)
    client.close()
})

test('levels update optimistically, are refused while disconnected, and are adopted after a reconnect', async () => {
    const sockets: FakeSocket[] = []
    const client = new AudioClient({
        socketPath: '/nowhere/audio.sock',
        reconnectMilliseconds: 1,
        connectSocket: () => {
            const socket = new FakeSocket()
            sockets.push(socket)
            return socket as unknown as net.Socket
        },
        logger: {
            log: () => {
            }, error: () => {
            }
        },
    })
    client.connect()
    const first = sockets[0]
    assert.ok(first)
    first.emit('connect')

    // Until the manager reports a level the client has nothing to show or send.
    assert.equal(client.state.voiceVolume, undefined)
    assert.equal(client.state.musicVolume, undefined)
    first.emit('data', '{"event":"state","sources":{"aux":{"trim":100,"enabled":false}},"voice_bus":{"volume":60},"music_bus":{"volume":25},"output_volume":90}\n')
    assert.equal(client.state.voiceVolume, 60)
    assert.equal(client.state.musicVolume, 25)
    assert.equal(client.state.ampCeiling, 90)
    assert.deepEqual(client.state.sources, {aux: {trim: 100, enabled: false}})

    // Sets clamp and round locally, update the cache immediately, and travel
    // as absolute percentages.
    client.setVoiceVolume(37.4)
    assert.equal(client.state.voiceVolume, 37)
    assert.deepEqual(JSON.parse(first.written.at(-1) ?? ''), {command: 'set-voice-volume', percent: 37})
    client.setVoiceVolume(140)
    assert.equal(client.state.voiceVolume, 100)

    client.setMusicVolume(55)
    assert.equal(client.state.musicVolume, 55)
    assert.deepEqual(JSON.parse(first.written.at(-1) ?? ''), {command: 'set-music-volume', percent: 55})

    // The hardware ceiling moves the same way, but never below the floor the
    // manager would refuse, and a stale echo cannot drag it back mid-turn.
    client.setAmpCeiling(100)
    assert.equal(client.state.ampCeiling, 100)
    assert.deepEqual(JSON.parse(first.written.at(-1) ?? ''), {command: 'set-output-ceiling', percent: 100})
    first.emit('data', '{"event":"state","sources":{"aux":{"trim":100,"enabled":false}},"output_volume":90}\n')
    assert.equal(client.state.ampCeiling, 100)
    first.emit('data', '{"event":"state","sources":{"aux":{"trim":100,"enabled":false}},"output_volume":100}\n')
    assert.equal(client.state.ampCeiling, 100)
    client.setAmpCeiling(10)
    assert.equal(client.state.ampCeiling, 70)
    assert.deepEqual(JSON.parse(first.written.at(-1) ?? ''), {command: 'set-output-ceiling', percent: 70})

    // A source's trim is one more level held only in the manager's memory.
    client.setSourceTrim('aux', 80)
    assert.deepEqual(client.state.sources, {aux: {trim: 80, enabled: false}})
    assert.deepEqual(JSON.parse(first.written.at(-1) ?? ''), {command: 'set-source-trim', name: 'aux', percent: 80})

    // While the manager is away a change is refused, not queued: the cache
    // keeps the last level heard, so the deck never shows one nothing applied.
    first.emit('close')
    assert.equal(client.state.connected, false)
    client.setSourceState('aux', 'on')
    client.setMusicVolume(40)
    client.setSourceTrim('aux', 20)
    assert.equal(client.state.musicVolume, 55)
    assert.deepEqual(client.state.sources, {aux: {trim: 80, enabled: false}})

    // The restarted manager restores its own levels, under any default a
    // provision has moved, so a reconnect asks for them and adopts them.
    await new Promise((resolve) => setTimeout(resolve, 5))
    const second = sockets[1]
    assert.ok(second)
    second.emit('connect')
    assert.deepEqual(second.written.map((line) => JSON.parse(line)), [{command: 'get-state'}])
    second.emit('data', '{"event":"state","sources":{"aux":{"trim":70,"enabled":true}},"voice_bus":{"volume":60},"music_bus":{"volume":40}}\n')
    assert.equal(client.state.voiceVolume, 60)
    assert.equal(client.state.musicVolume, 40)
    assert.deepEqual(client.state.sources, {aux: {trim: 70, enabled: true}})
    client.close()
})

test('volume echoes racing newer sets do not walk the readout backwards', () => {
    let now = 0
    const fake = new FakeSocket()
    const client = new AudioClient({
        socketPath: '/nowhere/audio.sock',
        connectSocket: () => fake as unknown as net.Socket,
        clock: () => now,
        logger: {
            log: () => {
            }, error: () => {
            }
        },
    })
    client.connect()
    fake.emit('connect')
    fake.emit('data', '{"event":"state","sources":{"aux":{"enabled":true}},"music_bus":{"volume":80},"voice_bus":{"volume":40}}\n')
    assert.equal(client.state.musicVolume, 80)

    const sent = () => fake.written.map((line) => JSON.parse(line) as {command: string, percent?: number})
        .filter((message) => message.command === 'set-music-volume')
        .map((message) => message.percent)

    // Detents turned faster than the manager applies them are coalesced: one
    // command in flight, and only the newest level waiting behind it.
    client.setMusicVolume(75)
    client.setMusicVolume(72)
    client.setMusicVolume(70)
    assert.equal(client.state.musicVolume, 70)
    assert.deepEqual(sent(), [75])

    // The manager's reply to the first set lands after the second was asked
    // for; adopting it would show 75 after 70, and answering releases the
    // level waiting behind it.
    fake.emit('data', '{"event":"state","sources":{"aux":{"enabled":false}},"music_bus":{"volume":75},"voice_bus":{"volume":40}}\n')
    assert.equal(client.state.musicVolume, 70)
    assert.deepEqual(sent(), [75, 70])
    // The rest of the event still applies while the level is held.
    assert.equal(client.state.sources.aux?.enabled, false)
    assert.equal(client.state.voiceVolume, 40)

    // The echo of the newest set settles the hold.
    fake.emit('data', '{"event":"state","sources":{"aux":{"enabled":false}},"music_bus":{"volume":70},"voice_bus":{"volume":40}}\n')
    assert.equal(client.state.musicVolume, 70)

    // A manager that never answers does not hold the dial hostage: the wait
    // lapses and the next detent goes out on its own.
    client.setMusicVolume(68)
    client.setMusicVolume(66)
    assert.deepEqual(sent(), [75, 70, 68])
    now += 1500
    client.setMusicVolume(64)
    assert.deepEqual(sent(), [75, 70, 68, 64])
    fake.emit('data', '{"event":"state","sources":{"aux":{"enabled":false}},"music_bus":{"volume":64},"voice_bus":{"volume":40}}\n')
    assert.deepEqual(sent(), [75, 70, 68, 64])

    // An unconfirmed set stops shielding the cache once the hold lapses, so a
    // genuine move on the manager's side (the USB host's slider) still wins.
    client.setMusicVolume(65)
    now += 5000
    fake.emit('data', '{"event":"state","sources":{"aux":{"enabled":false}},"music_bus":{"volume":55},"voice_bus":{"volume":40}}\n')
    assert.equal(client.state.musicVolume, 55)
    client.close()
})

test('duck requests are deduplicated and re-asserted after a reconnect', async () => {
    const sockets: FakeSocket[] = []
    const client = new AudioClient({
        socketPath: '/nowhere/audio.sock',
        reconnectMilliseconds: 1,
        connectSocket: () => {
            const socket = new FakeSocket()
            sockets.push(socket)
            return socket as unknown as net.Socket
        },
        logger: {
            log: () => {
            }, error: () => {
            }
        },
    })
    client.connect()
    const first = sockets[0]
    assert.ok(first)
    first.emit('connect')

    client.setDuck(true)
    // A repeated request must not put a second message on the socket; the
    // manager holds one request per connection.
    client.setDuck(true)
    assert.deepEqual(
        first.written.map((line) => JSON.parse(line)).filter((message) => message.command === 'set-duck'),
        [{command: 'set-duck', active: true}],
    )

    // The manager releases the request when this socket closes, so a reconnect
    // mid-conversation has to ask again or the music stays quiet.
    first.emit('close')
    await new Promise((resolve) => setTimeout(resolve, 5))
    const second = sockets[1]
    assert.ok(second)
    second.emit('connect')
    assert.deepEqual(
        second.written.map((line) => JSON.parse(line)).filter((message) => message.command === 'set-duck'),
        [{command: 'set-duck', active: true}],
    )

    client.setDuck(false)
    assert.deepEqual(JSON.parse(second.written.at(-1) ?? ''), {command: 'set-duck', active: false})
    client.close()
})

test('malformed audio manager events are ignored', () => {
    const fake = new FakeSocket()
    const client = new AudioClient({
        socketPath: '/nowhere/audio.sock',
        connectSocket: () => fake as unknown as net.Socket,
        logger: {
            log: () => {
            }, error: () => {
            }
        },
    })
    client.connect()
    fake.emit('connect')
    fake.emit('data', 'garbage\n{"event":"state","sources":{"aux":{"enabled":true}}}\n{"event":"state","sources":null}\n')
    assert.deepEqual(client.state, {sources: {aux: {enabled: true}}, routesKnown: true, connected: true})
    client.close()
})
