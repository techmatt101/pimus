import assert from 'node:assert/strict'
import {setImmediate} from 'node:timers/promises'
import test from 'node:test'

import tile from '../dist/ai-agents.js'

test('the summary background follows activity and prioritizes sessions waiting for input', async (t) => {
    t.mock.timers.enable({apis: ['setInterval']})
    const sessions = [{agent: 'Claude', label: 'First project', status: 'idle', updatedAt: 3}]
    const face = {label: 'AI Agents'}
    const instance = tile({
        async readData() { return sessions },
        setFace(next) { Object.assign(face, next) },
    })
    try {
        await setImmediate()
        assert.equal(face.label, 'AI Agents')
        assert.equal(face.layout, 'caption')
        assert.deepEqual([face.status, face.color], ['1', '#35455a'])

        sessions.push({agent: 'Codex', label: 'Second project', status: 'working', updatedAt: 5})
        t.mock.timers.tick(2000)
        await setImmediate()
        assert.deepEqual([face.status, face.color], ['2', '#196843'])

        sessions.push({agent: 'Claude', label: 'Third project', status: 'waiting', updatedAt: 1})
        t.mock.timers.tick(2000)
        await setImmediate()
        assert.deepEqual([face.status, face.color], ['3', '#8b5b12'])

        sessions[1].status = 'finished'
        sessions[2].status = 'open'
        t.mock.timers.tick(2000)
        await setImmediate()
        assert.deepEqual([face.status, face.color], ['3', '#35455a'])
    } finally {
        instance.dispose()
    }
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
        assert.equal(page[2].color, '#8b5b12')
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

test('an empty session feed shows a zero count', async () => {
    const face = {label: 'AI Agents'}
    const instance = tile({async readData() { return [] }, setFace(next) { Object.assign(face, next) }})
    try {
        await setImmediate()
        assert.equal(face.label, 'AI Agents')
        assert.equal(face.status, '0')
    } finally {
        instance.dispose()
    }
})
