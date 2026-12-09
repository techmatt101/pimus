import {definePlugin, type Page} from '@pimus/remote-plugin'

interface Game {
    id: string
    name: string
    lastPlayed: number
}

const demoGames: Game[] = ([
    ['1145360', 'Hades'],
    ['620', 'Portal 2'],
    ['413150', 'Stardew Valley'],
    ['220', 'Half-Life 2'],
    ['504230', 'Celeste'],
    ['427520', 'Factorio'],
    ['367520', 'Hollow Knight'],
] as const).map(([id, name]) => ({id, name, lastPlayed: 0}))

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

function isGame(value: unknown): value is Game {
    return record(value) && typeof value.id === 'string' && /^[1-9]\d{0,9}$/.test(value.id) &&
        Number(value.id) <= 0xffffffff && typeof value.name === 'string' && value.name.trim().length > 0 &&
        typeof value.lastPlayed === 'number' && value.lastPlayed > 0 && value.lastPlayed <= 8.64e12
}

export default definePlugin(({options, setFace, readData, every, onPress, showPage, pushPage, openUrl}) => {
    const demo = options.demo === true
    const date = new Intl.DateTimeFormat(undefined, {day: 'numeric', month: 'short'})
    let games = demo ? demoGames : []
    let status = demo ? 'Recent games' : 'Sync Steam'

    function setStatus(next: string): void {
        if (status === next) return
        status = next
        setFace({status})
    }

    async function refresh(): Promise<void> {
        try {
            const snapshot = (await readData()).find((value) => record(value) && Array.isArray(value.games))
            const entries = record(snapshot) && Array.isArray(snapshot.games) ? snapshot.games : []
            games = entries.filter(isGame).sort((a, b) => b.lastPlayed - a.lastPlayed)
            setStatus(games.length ? 'Recent games' : snapshot ? 'No recent games' : 'Sync Steam')
        } catch {
            setStatus('Cannot read Steam')
        }
    }

    function gamePage(list: Game[], offset: number): Page {
        const remaining = list.length - offset
        const more = remaining > 6
        const next = offset + (more ? 5 : 6)
        const page: Page = list.slice(offset, next).map(({id, name, lastPlayed}) => ({
            label: name,
            icon: '▶',
            color: '#214a65',
            status: demo ? 'Sample game' : date.format(lastPlayed * 1000),
            demo,
            press: () => openUrl('steam://rungameid/' + id),
        }))
        if (more) page.push({
            label: 'More games',
            icon: '→',
            color: '#263741',
            status: '+' + (list.length - next) + ' more',
            press: () => pushPage(gamePage(list, next)),
        })
        return page
    }

    setFace({status, demo})
    onPress(() => showPage(games.length
        ? gamePage(games, 0)
        : [{label: 'Steam', icon: '◈', color: '#214a65', status}]))
    if (!demo) {
        void refresh()
        every(10_000, () => void refresh())
    }
})
