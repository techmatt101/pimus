import {definePlugin, type Page, type PageTile} from '@pimus/remote-plugin'
import {steamIcon} from './icon.mjs'

interface Game {
    id: string
    name: string
    lastPlayed: number
    image?: ImageBitmap
}

const LAUNCH_FEEDBACK_MS = 1250
const SPINNER_FRAME_MS = 125

const demoGames: Game[] = ([
    ['1145360', 'Hades'],
    ['620', 'Portal 2'],
    ['413150', 'Stardew Valley'],
    ['220', 'Half-Life 2'],
    ['504230', 'Celeste'],
    ['427520', 'Factorio'],
] as const).map(([id, name]) => ({id, name, lastPlayed: 0}))

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

function isGame(value: unknown): value is Game {
    return record(value) && typeof value.id === 'string' && /^[1-9]\d{0,9}$/.test(value.id) &&
        Number(value.id) <= 0xffffffff && typeof value.name === 'string' && value.name.trim().length > 0 &&
        typeof value.lastPlayed === 'number' && value.lastPlayed > 0 && value.lastPlayed <= 8.64e12
}

async function loadCover(records: unknown[], id: string): Promise<ImageBitmap | undefined> {
    const cover = records.find((value) => record(value) && value.id === id && typeof value.jpeg === 'string')
    if (!record(cover) || typeof cover.jpeg !== 'string') return
    try {
        const bytes = Uint8Array.from(atob(cover.jpeg), (part) => part.charCodeAt(0))
        return await createImageBitmap(new Blob([bytes], {type: 'image/jpeg'}))
    } catch {
        // The game remains launchable if its cover is unavailable.
    }
}

export default definePlugin(({options, setFace, readData, every, onPress, showPage, updateTile, openUrl}) => {
    const demo = options.demo === true
    const date = new Intl.DateTimeFormat(undefined, {day: 'numeric', month: 'short'})
    let games = demo ? demoGames : []
    let status = demo ? undefined : 'Sync Steam'

    function setStatus(next: string | undefined): void {
        if (status === next) return
        status = next
        setFace({status})
    }

    async function refresh(): Promise<void> {
        try {
            const records = await readData()
            const snapshot = records.find((value) => record(value) && Array.isArray(value.games))
            const entries = record(snapshot) && Array.isArray(snapshot.games) ? snapshot.games : []
            const recent = entries.filter(isGame).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 6)
            games = await Promise.all(recent.map(async (game) => ({...game, image: await loadCover(records, game.id)})))
            setStatus(games.length ? undefined : snapshot ? 'No recent games' : 'Sync Steam')
        } catch {
            setStatus('Cannot read Steam')
        }
    }

    function gameTile({id, name, lastPlayed, image}: Game): PageTile {
        const status = demo ? 'Sample game' : date.format(lastPlayed * 1000)
        const tile: PageTile = {label: name, layout: 'full', icon: '▶', color: '#214a65', status, demo, image}
        let launching = false
        tile.press = async () => {
            const url = 'steam://rungameid/' + id
            if (!updateTile) {
                if (!demo) await openUrl(url)
                return
            }
            if (launching) return
            launching = true
            const started = performance.now()
            updateTile(tile, {status: 'Launching…', image: undefined, spinner: 0})
            const stop = every(SPINNER_FRAME_MS, () => {
                updateTile(tile, {spinner: (performance.now() - started) * Math.PI / 400})
            })
            const visible = new Promise<void>((resolve) => setTimeout(resolve, LAUNCH_FEEDBACK_MS))
            try {
                if (!demo) await openUrl(url)
            } finally {
                await visible
                stop()
                launching = false
                updateTile(tile, {status, image, spinner: undefined})
            }
        }
        return tile
    }

    function gamePage(): Page {
        return games.map(gameTile)
    }

    setFace({layout: 'caption', status, demo})
    void steamIcon().then((image) => {
        if (image) setFace({image})
    }).catch(() => {})
    onPress(() => showPage(games.length
        ? gamePage()
        : [{label: 'Steam', layout: 'caption', icon: '◈', color: '#214a65', status}]))
    if (!demo) {
        void refresh()
        every(10_000, () => void refresh())
    }
})
