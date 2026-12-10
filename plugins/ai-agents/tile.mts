import {definePlugin, type Page, type PageDial, type PageTile, type StatusRow} from '@pimus/remote-plugin'

const COLOR = '#18202b'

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

interface SessionPage {
    tiles: Page
    key: PageTile
    dials: PageDial[]
    bank: number
}

function isSession(value: unknown): value is Session {
    return Boolean(value && typeof value === 'object' &&
        'agent' in value && typeof value.agent === 'string' &&
        'label' in value && typeof value.label === 'string' &&
        'status' in value && typeof value.status === 'string' && Object.hasOwn(STATES, value.status) &&
        (!('updatedAt' in value) || typeof value.updatedAt === 'number'))
}

function priority({status}: Session): number {
    if (status === 'working') return 0
    if (status === 'waiting') return 1
    return 2
}

function activityAge(updatedAt: number | undefined, now: number): string | undefined {
    if (updatedAt === undefined || !Number.isFinite(updatedAt)) return undefined
    const seconds = Math.max(0, Math.floor((now - updatedAt) / 1000))
    if (seconds < 10) return 'just now'
    if (seconds < 60) return `${Math.floor(seconds / 10) * 10}s ago`
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`
    return `${Math.floor(seconds / 86400)}d ago`
}

export default definePlugin(({
    setFace, readData, every, onPress, slot, dialCount, showPage, isPageVisible, updateTile, updateDial,
}) => {
    let previous: string | undefined
    let refreshing = false
    let sessions: Session[] = []
    let page: SessionPage | undefined

    function show(rows: StatusRow[]): void {
        const snapshot = JSON.stringify(rows)
        if (snapshot === previous) return
        previous = snapshot
        setFace({rows, color: COLOR, status: 'No sessions'})
    }

    function showDetails(view: SessionPage, opening = false): void {
        const count = dialCount()
        if (!count || (!opening && !isPageVisible(view.tiles))) return

        const banks = Math.ceil(sessions.length / count)
        view.bank = Math.min(view.bank, Math.max(0, banks - 1))
        const now = Date.now()
        const dials = [...sessions].sort((a, b) => priority(a) - priority(b))
            .slice(view.bank * count, (view.bank + 1) * count)
            .map(({agent, label, status, updatedAt}) => ({
                label: `${agent} · ${label}`,
                detail: [STATES[status].label, activityAge(updatedAt, now)].filter(Boolean).join(' · '),
            }))
        const status = banks > 1 ? `${view.bank + 1} / ${banks} · Next` : banks === 0 ? 'No sessions' : undefined

        if (opening || dials.length !== view.dials.length) {
            view.dials = dials
            view.key.status = status
            showPage(view.tiles, dials)
            return
        }
        if (view.key.status !== status) updateTile(view.key, {status})
        for (const [index, face] of dials.entries()) {
            const dial = view.dials[index]
            if (dial && (dial.label !== face.label || dial.detail !== face.detail)) updateDial(dial, face)
        }
    }

    async function refresh(): Promise<void> {
        if (refreshing) return
        refreshing = true
        try {
            sessions = (await readData()).filter(isSession)
                .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
            show(sessions.map(({agent, label, status}) => ({
                label,
                detail: `${agent} · ${STATES[status].label}`,
                color: STATES[status].color,
            })))
        } catch {
            sessions = []
            show([])
        } finally {
            refreshing = false
        }
        if (page) showDetails(page)
    }

    onPress(() => {
        if (!dialCount?.()) return
        const key: PageTile = {label: 'AI Agents', icon: '✦', color: COLOR}
        const view: SessionPage = {tiles: [...Array<null>(slot).fill(null), key], key, dials: [], bank: 0}
        key.press = () => {
            const banks = Math.ceil(sessions.length / dialCount())
            if (banks <= 1) return
            view.bank = (view.bank + 1) % banks
            showDetails(view)
        }
        page = view
        showDetails(view, true)
    })

    show([])
    void refresh()
    every(2000, () => void refresh())
})
