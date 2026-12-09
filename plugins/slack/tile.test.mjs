import assert from 'node:assert/strict'
import {setImmediate} from 'node:timers/promises'
import test from 'node:test'

import tile from '../dist/slack.js'

const DEFAULT_DMS = [
    {id: 'D1', label: 'Support'},
    {id: 'D2', label: 'Planning'},
    {id: 'D3', label: 'Design'},
]
const TOKEN = 'test-user-token'

function dm(unreadCount, unreadDisplay = unreadCount) {
    return Response.json({ok: true, channel: {
        is_im: true, unread_count: unreadCount, unread_count_display: unreadDisplay,
    }})
}

test('Slack ranks unread DMs and pressing opens the configured workspace', async ({mock}) => {
    let face
    let opened
    const url = 'https://app.slack.com/client/T0123456789'
    mock.method(globalThis, 'fetch', async (endpoint, request) => {
        assert.equal(endpoint, 'https://slack.com/api/conversations.info')
        assert.equal(request.method, 'POST')
        assert.equal(request.redirect, 'error')
        assert.equal(request.body.get('token'), TOKEN)
        return {D1: dm(1), D2: dm(6, 0), D3: dm(3)}[request.body.get('channel')]
    })
    const instance = tile({
        options: {url, dms: DEFAULT_DMS},
        async readData() { return [{token: TOKEN}] },
        setFace(next) { face = next },
        async openUrl(destination) { opened = destination },
    })
    try {
        await setImmediate()
        assert.deepEqual(face.rows.map(({label, detail}) => [label, detail]), [
            ['Design', '3 unread'], ['Support', '1 unread'],
        ])
        await instance.press()
        assert.equal(opened, url)
    } finally {
        instance.dispose()
    }
})

test('a missing user token shows setup and skips the request', async ({mock}) => {
    let face
    mock.method(globalThis, 'fetch', () => assert.fail('No request without a token.'))
    const instance = tile({
        options: {dms: DEFAULT_DMS},
        async readData() { return [] },
        setFace(next) { face = next },
    })
    try {
        await setImmediate()
        assert.equal(face.status, 'Add user token')
    } finally {
        instance.dispose()
    }
})

test('Slack distinguishes unavailable counts from a genuine zero', async ({mock}) => {
    let face
    let response
    mock.method(globalThis, 'fetch', async () => response)
    for (const [payload, status] of [
        [dm(0), 'Caught up'],
        [Response.json({ok: true, channel: {is_im: true}}), 'Counts unavailable'],
        [Response.json({ok: false, error: 'missing_scope'}), 'Check access'],
    ]) {
        response = payload
        const instance = tile({
            options: {dms: [DEFAULT_DMS[0]]},
            async readData() { return [{token: TOKEN}] },
            setFace(next) { face = next },
        })
        try {
            await setImmediate()
            assert.deepEqual(face.rows, [])
            assert.equal(face.status, status)
        } finally {
            instance.dispose()
        }
    }
})

test('the demo works without reading live Slack data', () => {
    const patches = []
    const instance = tile({
        options: {demo: true},
        readData() { assert.fail('The demo must not read a live feed.') },
        setFace(next) { patches.push(next) },
    })
    try {
        assert.equal(patches[0].label, 'Slack demo')
        assert.equal(patches[1].rows.length, 2)
    } finally {
        instance.dispose()
    }
})
