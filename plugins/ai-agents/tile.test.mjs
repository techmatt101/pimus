import assert from 'node:assert/strict'
import {setImmediate} from 'node:timers/promises'
import test from 'node:test'

import tile from '../dist/ai-agents.js'

test('the status tile orders sessions by recent activity and has no press action', async () => {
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
        assert.equal(instance.press, undefined)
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
