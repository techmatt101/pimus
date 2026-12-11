import {definePlugin, type StatusRow} from '@pimus/remote-plugin'

const API = 'https://slack.com/api/conversations.info'
const POLL_MS = 30_000
const REQUEST_TIMEOUT_MS = 15_000

interface Dm {
    id: string
    label: string
}

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

function isDm(value: unknown): value is Dm {
    return record(value) && typeof value.id === 'string' && /^D[A-Z0-9]+$/.test(value.id) &&
        typeof value.label === 'string' && value.label.trim().length > 0
}

function readToken(records: unknown[]): string | undefined {
    for (const value of records) {
        if (record(value) && typeof value.token === 'string' && value.token.trim()) {
            return value.token.trim()
        }
    }
}

function unread(value: unknown): number {
    if (!record(value)) throw new Error('Unavailable')
    if (value.ok !== true) {
        switch (value.error) {
            case 'invalid_auth':
            case 'not_authed':
            case 'token_revoked':
            case 'account_inactive':
                throw new Error('Check token')
            case 'missing_scope':
            case 'access_denied':
                throw new Error('Check access')
            case 'channel_not_found':
                throw new Error('Check DM IDs')
            default:
                throw new Error('Unavailable')
        }
    }
    if (!record(value.channel) || value.channel.is_im !== true) throw new Error('Check DM IDs')
    const count = value.channel.unread_count_display ?? value.channel.unread_count
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
        throw new Error('Counts unavailable')
    }
    return count
}

export default definePlugin(({options, setFace, readData, every, onDispose, onPress, openUrl}) => {
    const url = typeof options.url === 'string' ? options.url : 'https://app.slack.com/client'
    let previous: string | undefined
    let pending: AbortController | undefined
    let retryAfter = 0

    function show(rows: StatusRow[], status: string): void {
        const snapshot = JSON.stringify({rows, status})
        if (snapshot === previous) return
        previous = snapshot
        setFace({layout: 'caption', rows, status, color: '#321b34'})
    }

    onPress(() => openUrl(url))
    if (options.demo === true) {
        setFace({label: 'Slack demo'})
        show([
            {label: 'Design', detail: '3 unread', color: '#e59ae6'},
            {label: 'Support', detail: '1 unread', color: '#e59ae6'},
        ], 'Caught up')
        return
    }

    const {dms} = options
    if (!Array.isArray(dms) || !dms.length) {
        show([], 'Set up DMs')
        return
    }
    if (dms.length > 10 || !dms.every(isDm) || new Set(dms.map(({id}) => id)).size !== dms.length) {
        show([], 'Check DM setup')
        return
    }

    async function refresh(dms: Dm[]): Promise<void> {
        if (pending || Date.now() < retryAfter) return
        const request = new AbortController()
        pending = request
        const timeout = setTimeout(() => request.abort(), REQUEST_TIMEOUT_MS)

        try {
            const token = readToken(await readData())
            if (request.signal.aborted) return
            if (!token) {
                show([], 'Add user token')
                return
            }
            const counts = []
            for (const {label, id} of dms) {
                const response = await fetch(API, {
                    method: 'POST',
                    body: new URLSearchParams({token, channel: id}),
                    credentials: 'omit',
                    redirect: 'error',
                    signal: request.signal,
                })
                if (response.status === 429) {
                    const seconds = Number(response.headers.get('Retry-After')) || 60
                    retryAfter = Date.now() + Math.max(1, seconds) * 1000
                    show([], 'Rate limited')
                    return
                }
                if (!response.ok) throw new Error('Unavailable')
                const count = unread(await response.json())
                if (count) counts.push({label, count})
            }
            const rows = counts.sort((a, b) => b.count - a.count)
                .map(({label, count}) => ({label, detail: `${count} unread`, color: '#e59ae6'}))
            show(rows, 'Caught up')
        } catch (error) {
            const status = error instanceof Error ? error.message : ''
            const known = ['Check token', 'Check access', 'Check DM IDs', 'Counts unavailable']
            show([], known.includes(status) ? status : 'Unavailable')
        } finally {
            clearTimeout(timeout)
            pending = undefined
        }
    }

    onDispose(() => pending?.abort())
    show([], 'Checking…')
    void refresh(dms)
    every(POLL_MS, () => void refresh(dms))
})
