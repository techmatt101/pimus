import assert from 'node:assert/strict'
import {setImmediate} from 'node:timers/promises'
import test from 'node:test'
import {createCanvas} from '@napi-rs/canvas'

import tile from '../dist/ai-agents.js'

function imageColors(image) {
    const {data} = image.getContext('2d').getImageData(0, 0, image.width, image.height)
    const colors = new Set()
    for (let index = 0; index < data.length; index += 4) {
        if (data[index + 3] === 255) {
            colors.add(data[index] * 65536 + data[index + 1] * 256 + data[index + 2])
        }
    }
    return colors
}

function mockCanvas(t) {
    const browserApis = {
        document: {createElement: () => createCanvas(120, 88)},
        createImageBitmap: async (canvas) => Object.assign(canvas, {close() {}}),
    }
    for (const [name, value] of Object.entries(browserApis)) {
        const original = Object.getOwnPropertyDescriptor(globalThis, name)
        Object.defineProperty(globalThis, name, {configurable: true, value})
        t.after(() => {
            if (original) Object.defineProperty(globalThis, name, original)
            else Reflect.deleteProperty(globalThis, name)
        })
    }
}

test('the summary fills the artwork area with state blocks and shows icons when they fit', async (t) => {
    t.mock.timers.enable({apis: ['setInterval']})
    mockCanvas(t)
    const sessions = [
        {agent: 'Claude', label: 'First project', status: 'idle'},
        {agent: 'Codex', label: 'Second project', status: 'working'},
        {agent: 'Claude', label: 'Third project', status: 'waiting'},
    ]
    const face = {label: 'AI Agents'}
    const instance = tile({
        async readData() { return sessions },
        setFace(next) { Object.assign(face, next) },
        tileContentSize(layout) {
            assert.equal(layout, 'caption')
            return {width: 120, height: 92}
        },
    })
    try {
        await setImmediate()
        assert.equal(face.label, 'AI Agents')
        assert.equal(face.layout, 'caption')
        assert.equal(face.status, undefined)
        assert.equal(face.icon, '')
        assert.deepEqual([face.image.width, face.image.height], [120, 92])
        const sparse = imageColors(face.image)
        for (const color of [0x35455a, 0x8b5b12, 0xa3333f, 0xffc3a5, 0xc2c8ff]) assert.ok(sparse.has(color))

        const ctx = face.image.getContext('2d')
        for (const edge of [0, 58, 116]) {
            assert.ok(ctx.getImageData(edge, 24, 4, 1).data.every((channel) => channel === 0))
        }
        for (const edge of [0, 44, 88]) {
            assert.ok(ctx.getImageData(38, edge, 1, 4).data.every((channel) => channel === 0))
        }
        for (const x of [4, 58, 115]) assert.equal(ctx.getImageData(x, 68, 1, 1).data[3], 255)

        sessions[0].status = 'finished'
        t.mock.timers.tick(2000)
        await setImmediate()
        const finished = imageColors(face.image)
        assert.ok(finished.has(0x196843))
        assert.ok(!finished.has(0x35455a))

        for (let index = 0; index < 15; index++) sessions.push({agent: 'Codex', label: `Session ${index}`, status: 'idle'})
        t.mock.timers.tick(2000)
        await setImmediate()
        const dense = imageColors(face.image)
        for (const color of [0x35455a, 0x196843, 0x8b5b12, 0xa3333f]) assert.ok(dense.has(color))
        assert.ok(!dense.has(0xffc3a5) && !dense.has(0xc2c8ff))
    } finally {
        instance.dispose()
    }
})

test('the summary leaves the bottom of the full-key bitmap clear for older companions', async (t) => {
    mockCanvas(t)
    const face = {label: 'AI Agents'}
    const instance = tile({
        async readData() { return [{agent: 'Claude', label: 'Pimus', status: 'working'}] },
        setFace(next) { Object.assign(face, next) },
    })
    t.after(() => instance.dispose())
    await setImmediate()

    const {width, height} = face.image
    assert.deepEqual([width, height], [120, 120])
    const ctx = face.image.getContext('2d')
    assert.equal(ctx.getImageData(60, 81, 1, 1).data[3], 255)
    assert.ok(ctx.getImageData(0, 86, width, height - 86).data.every((channel) => channel === 0))
})

test('AI Agents opens a robot grid and the left dial pages through the sessions', async () => {
    const now = Date.now()
    const sessions = [
        {agent: 'Claude', label: 'Shell', status: 'idle', updatedAt: now},
        {agent: 'Claude', label: 'Review', status: 'waiting', updatedAt: now - 15_000},
        {agent: 'Codex', label: 'Pimus', status: 'working', updatedAt: now - 125_000},
        {agent: 'Claude', label: 'Test', status: 'working', updatedAt: now - 60 * 60_000},
        {agent: 'Claude', label: 'Write', status: 'open'},
        {agent: 'Codex', label: 'Build', status: 'finished', updatedAt: now - 70_000},
        {agent: 'Codex', label: 'Follow-up', status: 'idle'},
        {agent: 'Claude', label: 'Notes', status: 'open'},
    ]
    let page
    let dials
    const instance = tile({
        async readData() { return sessions },
        setFace() {},
        dialCount: () => 3,
        tileCount: () => 7,
        showPage(tiles, faces) { page = tiles; dials = faces },
        isPageVisible(tiles) { return tiles === page },
        updateDial: Object.assign,
    })
    try {
        await setImmediate()
        instance.press()
        assert.deepEqual(page.map(({label}) => label), ['Pimus', 'Test', 'Review', 'Shell', 'Build', 'Write', 'Follow-up'])
        assert.ok(page.every(({icon}) => icon === '🤖'))
        assert.ok(page.every(({layout}) => layout === 'caption'))
        assert.equal(page[0].color, '#8b5b12')
        assert.equal(page[2].color, '#a3333f')
        assert.equal(page[4].color, '#196843')
        assert.equal(dials.length, 1)
        assert.equal(dials[0].label, 'Turn to browse')
        assert.equal(dials[0].detail, '1 / 2')
        assert.equal(page[2].press, undefined)

        dials[0].turn(1)
        assert.deepEqual(page.map(({label}) => label), ['Notes'])
        assert.equal(dials[0].detail, '2 / 2')
        dials[0].turn(5)
        assert.equal(dials[0].detail, '2 / 2')
        dials[0].turn(-1)
        assert.equal(page[0].label, 'Pimus')
        assert.equal(dials[0].detail, '1 / 2')
    } finally {
        instance.dispose()
    }
})

test('a session scan that completes after Back leaves the detail page closed', async () => {
    let resolveSessions
    let visible
    let opens = 0
    const instance = tile({
        readData() { return new Promise((resolve) => { resolveSessions = resolve }) },
        setFace() {},
        slot: 0,
        dialCount: () => 3,
        showPage(tiles) { visible = tiles; opens++ },
        isPageVisible(tiles) { return tiles === visible },
    })
    try {
        instance.press()
        visible = undefined
        resolveSessions([{agent: 'Codex', label: 'Pimus', status: 'working'}])
        await setImmediate()
        assert.equal(opens, 1)
    } finally {
        instance.dispose()
    }
})

test('an empty session feed shows the empty state', async () => {
    const face = {label: 'AI Agents'}
    const instance = tile({async readData() { return [] }, setFace(next) { Object.assign(face, next) }})
    try {
        await setImmediate()
        assert.equal(face.label, 'AI Agents')
        assert.equal(face.status, 'No sessions')
        assert.equal(face.image, undefined)
    } finally {
        instance.dispose()
    }
})
