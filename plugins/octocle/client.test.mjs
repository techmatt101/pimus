import assert from 'node:assert/strict'
import test from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'
import {build} from 'esbuild'
import {fileURLToPath} from 'node:url'

const {outputFiles} = await build({entryPoints: [fileURLToPath(new URL('./client.mts', import.meta.url))],
    bundle: true, write: false, platform: 'browser', format: 'esm'})
const {Octocle} = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`)

class Socket {
    readyState = 0
    onopen
    onclose
    onmessage
    sent = []
    send(data) { this.sent.push(JSON.parse(data)) }
    open() {
        this.readyState = 1
        this.onopen?.()
    }
    close() {
        this.readyState = 3
        this.onclose?.()
    }
    emit(type, payload, id) {
        this.onmessage?.({data: JSON.stringify({type, payload, message_id: id})})
    }
}

async function until(check) {
    for (let i = 0; i < 100; i++) {
        if (check()) return
        await delay(5)
    }
    assert.fail('Expected Octocle update')
}

test('one scoped socket keeps personal CI and newest problems current and catches up on reconnect', async (t) => {
    const sockets = []
    const requests = []
    let problemCount = 9
    let buildStatus = 'InProgress'
    let revoked = false
    const work = {reference: 'pr_1', github_number: 15, state: 'Open', author: {login: 'Me_One'}, title: 'Queue billing reports',
        repository: {name: 'billing'}, github_url: 'https://git.example.com/work/billing/pull/15'}
    const octocle = new Octocle({
        async readCredential() { return 'device-session' },
        async writeCredential() { assert.fail('Unexpected credential change') },
        async openBrowser() { assert.fail('Unexpected browser navigation') },
        status() {},
        reconnectMs: 5,
        socket() {
            const socket = new Socket()
            sockets.push(socket)
            return socket
        },
        async fetch(input, init) {
            const path = new URL(String(input)).pathname
            requests.push({path, body: init?.body ? JSON.parse(String(init.body)) : null})
            assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer device-session')
            if (revoked) return new Response(null, {status: 401})
            if (path.endsWith('/organisations')) return Response.json({organisations: [
                {name: 'Work', reference: 'org_work', features: ['problems']},
                {name: 'Another', reference: 'org_other', features: ['problems']},
            ]})
            if (path.endsWith('/web-sockets/auth')) return Response.json({})
            if (path.endsWith('/session')) return Response.json({expires_at: new Date(Date.now() + 30 * 86400_000).toISOString()})
            if (path.endsWith('/org_work/pipeline')) return Response.json({
                pull_requests: [
                    {...work, workflows: [{status: buildStatus, conclusion: 'Failure', job_groups: [
                        {status: 'Completed'}, {status: buildStatus},
                    ]}]},
                    {...work, reference: 'pr_2', author: {login: 'meone'}},
                    {...work, reference: 'pr_3', state: 'Closed'},
                ],
                recent_live_pull_requests: [],
            })
            if (path.endsWith('/org_work/problems')) return Response.json({problems: [
                {reference: 'older', name: 'Older problem', most_recently_logged_at: '2026-01-01', count: 50},
                {reference: 'current', name: 'New problem', assigned_account_reference: 'account', most_recently_logged_at: '2026-01-02', count: problemCount},
            ]})
            return new Response(null, {status: 404})
        },
    })
    octocle.configure('me_one')
    let ci
    let problems
    const stopCI = octocle.subscribe('ci', (snapshot) => { ci = snapshot })
    const stopProblems = octocle.subscribe('problems', (snapshot) => { problems = snapshot })
    t.after(() => { stopCI(); stopProblems() })

    await until(() => ci?.items.length === 1 && problems?.items.length === 2 && sockets.length === 1)
    assert.equal(ci?.items[0]?.level, .5)
    assert.equal(ci?.items[0]?.status, 'Building')
    assert.equal(problems?.items[0]?.title, 'New problem')
    assert.equal(problems?.unassigned, 1)
    const socket = sockets[0]
    socket.open()
    assert.deepEqual(socket.sent, [{message_type: 'identify_socket'}])
    socket.emit('identify_socket', 'connection-1')
    await until(() => requests.some(({path}) => path.endsWith('/auth')))
    assert.deepEqual(requests.find(({path}) => path.endsWith('/auth'))?.body, {
        connection_id: 'connection-1', organisation_reference: 'org_work',
    })

    const problemReads = () => requests.filter(({path}) => path.endsWith('/org_work/problems')).length
    await until(() => problemReads() >= 2)
    const afterConnect = problemReads()
    problemCount = 10
    socket.emit('problems_changed', JSON.stringify({organisation_reference: 'org_other'}), 'other')
    await delay(15)
    assert.equal(problemReads(), afterConnect)
    assert.equal(problems?.items[0]?.detail, '9 occurrences')
    socket.emit('problems_changed', JSON.stringify({organisation_reference: 'org_work'}), 'change')
    await until(() => problems?.items[0]?.detail === '10 occurrences')
    assert.deepEqual(socket.sent.at(-1), {message_type: 'message_ack', data: 'change'})

    socket.close()
    buildStatus = 'Completed'
    await until(() => sockets.length === 2)
    sockets[1].open()
    sockets[1].emit('identify_socket', 'connection-2')
    await until(() => ci?.items[0]?.status === 'Checks failed')
    assert.equal(ci?.items[0]?.level, 1)

    revoked = true
    sockets[1].emit('pipeline_changed', JSON.stringify({organisation_reference: 'org_work'}))
    await until(() => ci?.state === 'pair' && problems?.state === 'pair')
    assert.equal(ci?.items.length, 0)
    assert.equal(sockets[1].readyState, 3)
})

test('TV pairing uses the private code secret and stores only the resulting device credential', async () => {
    const opened = []
    let stored = null
    const calls = []
    const octocle = new Octocle({
        async readCredential() { return stored },
        async writeCredential(token) { stored = token },
        async openBrowser(url) { opened.push(url) },
        status() {},
        pairPollMs: 1,
        async fetch(input, init) {
            const url = new URL(String(input))
            const path = url.pathname.replace('/api/octocle', '')
            calls.push(path)
            assert.equal(init?.credentials, 'omit')
            if (path === '/connected-device/code') {
                assert.equal(init?.method, 'POST')
                return Response.json({code: '1234', reference: 'device-code', device_secret: 'private-secret',
                    expires_at: new Date(Date.now() + 300_000).toISOString()})
            }
            if (path === '/connected-device/code/device-code') {
                assert.equal(url.searchParams.get('device_secret'), 'private-secret')
                return Response.json({transfer_token: 'one-use-transfer'})
            }
            if (path === '/session/transfer') {
                assert.deepEqual(JSON.parse(String(init?.body)), {token: 'one-use-transfer'})
                return Response.json({session_token: 'device-session'})
            }
            assert.equal(path, '/session')
            assert.equal(init?.method, 'DELETE')
            assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer device-session')
            return new Response(null, {status: 200})
        },
    })
    await octocle.pair()
    assert.deepEqual(opened, ['https://octocle.app/tv?code=1234'])
    assert.equal(stored, 'device-session')
    await octocle.disconnect()
    assert.equal(stored, null)
    assert.deepEqual(calls, ['/connected-device/code', '/connected-device/code/device-code', '/session/transfer', '/session'])
})
