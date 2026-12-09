import {definePlugin, type StatusRow} from '@pimus/remote-plugin'

const STATES = {
    waiting: {label: 'Waiting', color: '#f6bc53'},
    working: {label: 'Working', color: '#fd9865'},
    finished: {label: 'Finished', color: '#70dcb0'},
    idle: {label: 'Idle', color: '#83a9d5'},
    open: {label: 'Open', color: '#a1afc2'},
} as const

interface Session {
    agent: string
    label: string
    status: keyof typeof STATES
    updatedAt?: number
}

function isSession(value: unknown): value is Session {
    return Boolean(value && typeof value === 'object' &&
        'agent' in value && typeof value.agent === 'string' &&
        'label' in value && typeof value.label === 'string' &&
        'status' in value && typeof value.status === 'string' && Object.hasOwn(STATES, value.status) &&
        (!('updatedAt' in value) || typeof value.updatedAt === 'number'))
}

export default definePlugin(({setFace, readData, every}) => {
    let previous: string | undefined
    let refreshing = false

    function show(rows: StatusRow[]): void {
        const snapshot = JSON.stringify(rows)
        if (snapshot === previous) return
        previous = snapshot
        setFace({rows, color: '#18202b', status: 'No sessions'})
    }

    async function refresh(): Promise<void> {
        if (refreshing) return
        refreshing = true
        try {
            const sessions = (await readData()).filter(isSession)
                .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
            show(sessions.map(({agent, label, status}) => ({
                label,
                detail: `${agent} · ${STATES[status].label}`,
                color: STATES[status].color,
            })))
        } catch {
            show([])
        } finally {
            refreshing = false
        }
    }

    show([])
    void refresh()
    every(2000, () => void refresh())
})
