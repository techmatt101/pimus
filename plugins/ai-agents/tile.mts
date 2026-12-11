import {definePlugin, type Page, type PageDial, type PageTile} from '@pimus/remote-plugin'
import {BOT_KINDS, botImage, botKind, type BotKind} from './bot-icon.mjs'

const LEGACY_PAGE_SIZE = 6

const SUMMARY_COLORS = {
    waiting: '#8b5b12',
    working: '#196843',
    idle: '#35455a',
} as const

const STATES = {
    waiting: 'Waiting',
    working: 'Working',
    finished: 'Finished',
    idle: 'Idle',
    open: 'Open',
} as const

interface Session {
    agent: string
    label: string
    status: keyof typeof STATES
    updatedAt?: number
}

interface SessionPage {
    tiles: Page
    browse: PageDial
    bank: number
    grid: string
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

function summarize(sessions: Session[]) {
    const waiting = sessions.some(({status}) => status === 'waiting')
    const working = sessions.some(({status}) => status === 'working')
    const state = waiting ? 'waiting' : working ? 'working' : 'idle'
    return {count: String(sessions.length), color: SUMMARY_COLORS[state]}
}

export default definePlugin(({
    setFace, readData, every, onPress, onDispose, dialCount, tileCount, showPage, isPageVisible, updateDial,
}) => {
    const images = new Map<BotKind, ImageBitmap>()
    let disposed = false
    let refreshing = false
    let sessions: Session[] = []
    let page: SessionPage | undefined
    let summary = summarize(sessions)
    let summaryArt: {count: string; image: ImageBitmap} | undefined

    const pageSize = () => tileCount?.() ?? LEGACY_PAGE_SIZE
    const bankCount = () => Math.max(1, Math.ceil(sessions.length / pageSize()))

    function showSummary(): void {
        const {count, color} = summary
        if (summaryArt?.count === count) {
            setFace({color, status: undefined, image: summaryArt.image})
            return
        }
        setFace({color, status: count, image: undefined})
        void botImage('other', count).then((image) => {
            if (!image) return
            if (disposed || summary.count !== count) {
                image.close()
                return
            }
            const previous = summaryArt
            summaryArt = {count, image}
            setFace({color: summary.color, status: undefined, image})
            previous?.image.close()
        }).catch(() => {})
    }

    function showDetails(view: SessionPage, opening = false): void {
        if (!dialCount() || (!opening && !isPageVisible(view.tiles))) return

        const banks = bankCount()
        const size = pageSize()
        view.bank = Math.min(view.bank, banks - 1)
        const visible = sessions.slice(view.bank * size, (view.bank + 1) * size)
        const pager = banks > 1
            ? {label: 'Turn to browse', detail: `${view.bank + 1} / ${banks}`}
            : {label: 'Sessions', detail: String(sessions.length)}
        const grid = JSON.stringify(visible.map(({agent, label, status}) => [agent, label, status, images.has(botKind(agent))]))
        if (opening || grid !== view.grid) {
            view.grid = grid
            const tiles: Page = visible.map(({agent, label, status}): PageTile => ({
                label,
                layout: 'caption',
                status: `${agent} · ${STATES[status]}`,
                icon: '🤖',
                image: images.get(botKind(agent)),
                color: status === 'working' || status === 'waiting' ? SUMMARY_COLORS[status] : SUMMARY_COLORS.idle,
            }))
            if (!tiles.length) tiles.push({
                label: 'No sessions', layout: 'caption', icon: '🤖', color: summary.color, image: images.get('other'),
            })
            view.tiles = tiles
            Object.assign(view.browse, pager)
            showPage(tiles, visible.length ? [view.browse] : [])
        } else if (view.browse.label !== pager.label || view.browse.detail !== pager.detail) {
            updateDial(view.browse, pager)
        }
    }

    async function refresh(): Promise<void> {
        if (refreshing) return
        refreshing = true
        try {
            sessions = (await readData()).filter(isSession)
                .sort((a, b) => priority(a) - priority(b) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
        } catch {
            sessions = []
        } finally {
            refreshing = false
        }
        const next = summarize(sessions)
        if (next.color !== summary.color || next.count !== summary.count) {
            summary = next
            showSummary()
        }
        if (page) showDetails(page)
    }

    onPress(() => {
        if (!dialCount?.()) return
        const browse: PageDial = {label: '', detail: '', turn(steps) {
            if (!isPageVisible(view.tiles)) return
            const bank = Math.max(0, Math.min(view.bank + steps, bankCount() - 1))
            if (bank === view.bank) return
            view.bank = bank
            showDetails(view)
        }}
        const view: SessionPage = {tiles: [], browse, bank: 0, grid: ''}
        page = view
        showDetails(view, true)
    })

    void Promise.all(BOT_KINDS.map(async (kind) => {
        const image = await botImage(kind).catch(() => undefined)
        if (!image) return
        if (disposed) image.close()
        else images.set(kind, image)
    })).then(() => {
        if (disposed || !images.size) return
        if (page) showDetails(page)
    })
    onDispose(() => {
        disposed = true
        summaryArt?.image.close()
        for (const image of images.values()) image.close()
    })

    setFace({layout: 'caption', icon: '🤖', stripLoading: 'Loading agents…'})
    showSummary()
    void refresh()
    every(2000, () => void refresh())
})
