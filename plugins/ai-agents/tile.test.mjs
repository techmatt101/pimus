import assert from 'node:assert/strict'
import {setImmediate} from 'node:timers/promises'
import test from 'node:test'

import tile from '../dist/ai-agents.js'

test('the profile tile still orders sessions by recent activity', async () => {
    let face
    const instance = tile({
        async readData() {
            return [
                {agent: 'Claude', label: 'First project', status: 'idle', updatedAt: 1},
                {agent: 'Claude', label: 'Second project', status: 'waiting', updatedAt: 3},
                {agent: 'Codex', label: 'Third project', status: 'working', updatedAt: 2},
            ]
        },
        setFace(next) { face = next },
    })
    try {
        await setImmediate()
        assert.deepEqual(face.rows.map(({label, detail}) => [label, detail]), [
            ['Second project', 'Claude · Waiting'],
            ['Third project', 'Codex · Working'],
            ['First project', 'Claude · Idle'],
        ])
    } finally {
        instance.dispose()
    }
})

test('pressing AI Agents shows live session details with active sessions first and cycles the strip', async () => {
    const now = Date.now()
    const sessions = [
        {agent: 'Claude', label: 'Shell', status: 'idle', updatedAt: now},
        {agent: 'Claude', label: 'Review', status: 'waiting', updatedAt: now - 15_000},
        {agent: 'Codex', label: 'Pimus', status: 'working', updatedAt: now - 125_000},
        {agent: 'Claude', label: 'Test', status: 'working', updatedAt: now - 60 * 60_000},
        {agent: 'Claude', label: 'Write', status: 'open'},
        {agent: 'Codex', label: 'Build', status: 'finished', updatedAt: now - 70_000},
    ]
    let page
    let dials
    const instance = tile({
        async readData() { return sessions },
        setFace() {},
        slot: 2,
        dialCount: () => 3,
        showPage(tiles, faces) { page = tiles; dials = faces },
        isPageVisible(tiles) { return tiles === page },
        updateTile: Object.assign,
        updateDial: Object.assign,
    })
    try {
        await setImmediate()
        instance.press()
        assert.deepEqual(dials.map(({label}) => label), ['Codex · Pimus', 'Claude · Test', 'Claude · Review'])
        assert.equal(dials[0].detail, 'Working · 2m ago')
        assert.equal(dials[2].detail, 'Waiting · 10s ago')
        assert.equal(page[0], null)
        assert.equal(page[2].status, '1 / 2 · Next')
        page[2].press()
        assert.deepEqual(dials.map(({label}) => label), ['Claude · Shell', 'Codex · Build', 'Claude · Write'])
        assert.equal(dials[2].detail, 'Open')
        assert.equal(page[2].status, '2 / 2 · Next')
        page[2].press()
        assert.equal(dials[0].label, 'Codex · Pimus')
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

test('an empty session feed leaves a readable empty state', async () => {
    let face
    const instance = tile({async readData() { return [] }, setFace(next) { face = next }})
    try {
        await setImmediate()
        assert.deepEqual(face.rows, [])
        assert.equal(face.status, 'No sessions')
    } finally {
        instance.dispose()
    }
})
