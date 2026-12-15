import {definePlugin, type Page, type PageTile} from '@pimus/remote-plugin'
import {steamIcon} from './icon.mjs'

interface Game {
    id: string
    name: string
    lastPlayed: number
    image?: ImageBitmap
}

const MAX_GAMES = 6
const REFRESH_MS = 10_000
const LAUNCH_FEEDBACK_MS = 1250
const SPINNER_FRAME_MS = 125

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

function isGame(value: unknown): value is Game {
    return record(value) && typeof value.id === 'string' && /^[1-9]\d{0,9}$/.test(value.id) &&
        Number(value.id) <= 0xffffffff && typeof value.name === 'string' && value.name.trim().length > 0 &&
        typeof value.lastPlayed === 'number' && value.lastPlayed > 0 && value.lastPlayed <= 8.64e12
}

async function decodeCover(response: unknown): Promise<ImageBitmap | undefined> {
    if (!record(response) || typeof response.jpeg !== 'string') return
    const bytes = Uint8Array.from(atob(response.jpeg), (part) => part.charCodeAt(0))
    return createImageBitmap(new Blob([bytes], {type: 'image/jpeg'}))
}

export default definePlugin(({setFace, runTool, every, onPress, showPage, isPageVisible, updateTile, openUrl}) => {
    const date = new Intl.DateTimeFormat(undefined, {day: 'numeric', month: 'short'})
    const covers = new Map<string, Promise<ImageBitmap | undefined>>()
    let games: Game[] = []
    let status: string | undefined = 'Loading…'

    function setStatus(next: string | undefined): void {
        if (status === next) return
        status = next
        setFace({status})
    }

    function cover(tool: (input: unknown) => Promise<unknown>, id: string): Promise<ImageBitmap | undefined> {
        let image = covers.get(id)
        if (!image) {
            // The game stays launchable if its cover is unavailable.
            image = tool({type: 'cover', id}).then(decodeCover).catch(() => undefined)
            covers.set(id, image)
        }
        return image
    }

    async function refresh(): Promise<void> {
        if (!runTool) {
            setStatus('Update Pimus Remote')
            return
        }
        try {
            const response = await runTool({type: 'games'})
            if (response === null) {
                setStatus('Helper missing')
                return
            }
            if (!record(response) || response.installed !== true) {
                games = []
                setStatus('Steam not found')
                return
            }
            const entries = Array.isArray(response.games) ? response.games : []
            const recent = entries.filter(isGame).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, MAX_GAMES)
            for (const id of covers.keys()) {
                if (!recent.some((game) => game.id === id)) covers.delete(id)
            }
            games = await Promise.all(recent.map(async (game) => ({...game, image: await cover(runTool, game.id)})))
            setStatus(games.length ? undefined : 'No recent games')
        } catch {
            setStatus('Cannot read Steam')
        }
    }

    function gameTile({id, name, lastPlayed, image}: Game): PageTile {
        const status = date.format(lastPlayed * 1000)
        // The page goes out without covers so it appears at once; showGames sends each cover after it.
        const tile: PageTile = {label: name, layout: 'full', icon: '▶', color: '#214a65', status}
        if (!updateTile) tile.image = image
        let launching = false
        tile.press = async () => {
            const url = 'steam://rungameid/' + id
            if (!updateTile) {
                await openUrl(url)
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
                await openUrl(url)
            } finally {
                await visible
                stop()
                launching = false
                updateTile(tile, {status, image, spinner: undefined})
            }
        }
        return tile
    }

    async function showGames(): Promise<void> {
        const shown = games
        const page: Page = shown.map(gameTile)
        showPage(page)
        if (!updateTile) return
        for (const [index, tile] of page.entries()) {
            await new Promise((resolve) => setTimeout(resolve))
            if (!isPageVisible(page)) return
            const image = shown[index]?.image
            if (tile && image && tile.spinner === undefined) updateTile(tile, {image})
        }
    }

    setFace({layout: 'caption', status})
    void steamIcon().then((image) => {
        if (image) setFace({image})
    }).catch(() => {})
    onPress(() => games.length
        ? showGames()
        : showPage([{label: 'Steam', layout: 'caption', icon: '◈', color: '#214a65', status}]))
    void refresh()
    every(REFRESH_MS, () => void refresh())
})
