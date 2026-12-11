import {definePlugin, type Page, type PageDial, type PageTile} from '@pimus/remote-plugin'
import {BOT_KINDS, botImage, botKind, type BotKind} from './bot-icon.mjs'
import {summaryImage} from './summary-image.mjs'

const LEGACY_PAGE_SIZE = 6

const STATES = {
    waiting: {label: 'Waiting', color: '#a3333f'},
    working: {label: 'Working', color: '#8b5b12'},
    finished: {label: 'Finished', color: '#196843'},
    idle: {label: 'Idle', color: '#35455a'},
    open: {label: 'Open', color: '#35455a'},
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

export default definePlugin(({
    setFace, readData, every, onPress, onDispose, dialCount, tileCount, tileContentSize, showPage, isPageVisible, updateDial,
}) => {
    const summarySize = tileContentSize?.('caption')
    const images = new Map<BotKind, ImageBitmap>()
    let disposed = false
    let refreshing = false
    let sessions: Session[] = []
    let page: SessionPage | undefined
    let summaryKey: string | undefined
    let summaryRevision = 0
    let summaryArt: ImageBitmap | undefined

    const pageSize = () => tileCount?.() ?? LEGACY_PAGE_SIZE
    const bankCount = () => Math.max(1, Math.ceil(sessions.length / pageSize()))

    async function showSummary(): Promise<void> {
        const blocks = sessions.map(({agent, status}) => ({kind: botKind(agent), color: STATES[status].color}))
        const key = JSON.stringify(blocks)
        if (key === summaryKey) return
        summaryKey = key
        const revision = ++summaryRevision
        const image = await summaryImage(blocks, summarySize).catch(() => undefined)
        if (disposed || summaryRevision !== revision) {
            image?.close()
            return
        }
        const previous = summaryArt
        summaryArt = image
        const status = blocks.length ? (image ? undefined : 'Sessions unavailable') : 'No sessions'
        setFace({image, status})
        previous?.close()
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
                status: `${agent} · ${STATES[status].label}`,
                icon: '🤖',
                image: images.get(botKind(agent)),
                color: STATES[status].color,
            }))
            if (!tiles.length) tiles.push({
                label: 'No sessions', layout: 'caption', icon: '🤖', color: STATES.idle.color, image: images.get('other'),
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
        if (disposed) return
        void showSummary()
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
        summaryArt?.close()
        for (const image of images.values()) image.close()
    })

    setFace({layout: 'caption', color: '#18202b', icon: '', stripLoading: 'Loading agents…'})
    void refresh()
    every(2000, () => void refresh())
})
