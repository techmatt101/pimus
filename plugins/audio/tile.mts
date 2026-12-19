import {definePlugin, type DialFace, type Page, type PageDial, type PageTile} from '@pimus/remote-plugin'
import {type AudioApp, type AudioAppChange, type AudioState, type Output, windowsAudio} from './audio.mjs'
import {demoAudio} from './demo.mjs'
import {OUTPUT_KINDS, outputIcon} from './icon.mjs'

const HOME_POLL_MS = 3000
const PAGE_POLL_MS = 1200
const STEP = 5
const COLOR = {current: '#2c5d7c', other: '#26313d'}

interface AudioPage {
    tiles: Page
    dials: PageDial[]
    outputs: string[]
    apps: string[]
    more?: PageTile
}

function dialFace({name, volume, muted}: AudioApp): DialFace {
    return {label: name, detail: muted ? 'MUTED' : `${volume}%`, level: muted ? 0 : volume / 100}
}

function sameIds(items: readonly {id: string}[], ids: readonly string[]): boolean {
    return items.length === ids.length && items.every(({id}, index) => id === ids[index])
}

export default definePlugin(({
    options, setFace, onPress, every, dialCount, tileCount, showPage, isPageVisible, updateTile, updateDial, isPlayground, runTool,
}) => {
    const audio = isPlayground() ? demoAudio() : runTool && windowsAudio(runTool, options)
    const icons = new Map<string, ImageBitmap>()
    let state: AudioState = {outputs: [], apps: []}
    let problem = audio ? undefined : 'Unavailable'
    let bank = 0
    let page: AudioPage | undefined
    let queue = Promise.resolve()
    let reading = false

    function isOpen(): boolean {
        return !!page && isPageVisible(page.tiles)
    }

    function drawHome(): void {
        const kind = state.outputs.find(({current}) => current)?.kind ?? 'speakers'
        setFace({layout: 'caption', image: icons.get(`${kind}:true`), color: COLOR.current, status: problem})
    }

    function outputFace({label, kind, current}: Output): PageTile {
        return {
            label,
            layout: 'caption',
            image: icons.get(`${kind}:${current}`),
            color: current ? COLOR.current : COLOR.other,
        }
    }

    function drawPage(): void {
        const dialSlots = dialCount()
        const banks = dialSlots ? Math.ceil(state.apps.length / dialSlots) : 0
        bank = Math.min(bank, Math.max(0, banks - 1))
        const apps = state.apps.slice(bank * dialSlots, (bank + 1) * dialSlots)
        const tileSlots = tileCount?.() ?? 7
        const outputs = state.outputs.slice(0, banks > 1 ? tileSlots - 1 : tileSlots)
        const moreStatus = `${bank + 1} / ${banks}`

        if (page && isOpen() && sameIds(outputs, page.outputs) && sameIds(apps, page.apps) && !!page.more === banks > 1) {
            for (const [index, output] of outputs.entries()) {
                const tile = page.tiles[index]
                const face = outputFace(output)
                if (tile && (tile.label !== face.label || tile.image !== face.image || tile.color !== face.color)) updateTile(tile, face)
            }
            for (const [index, app] of apps.entries()) {
                const dial = page.dials[index]
                const face = dialFace(app)
                if (dial && (dial.label !== face.label || dial.detail !== face.detail)) updateDial(dial, face)
            }
            if (page.more && page.more.status !== moreStatus) updateTile(page.more, {status: moreStatus})
            return
        }

        const tiles: Page = outputs.map((output) => ({...outputFace(output), press: () => choose(output.id)}))
        const more: PageTile | undefined = banks > 1 ? {
            label: 'More apps',
            layout: 'caption',
            icon: '♫',
            color: COLOR.other,
            status: moreStatus,
            press() {
                bank = (bank + 1) % Math.ceil(state.apps.length / dialSlots)
                drawPage()
            },
        } : undefined
        if (more) tiles.push(...Array<null>(tileSlots - 1 - tiles.length).fill(null), more)
        const dials = apps.map((app): PageDial => ({
            ...dialFace(app),
            turn: (steps) => change(app.id, {delta: steps * STEP}),
            press: () => change(app.id, {toggleMute: true}),
        }))
        page = {tiles, dials, outputs: outputs.map(({id}) => id), apps: apps.map(({id}) => id), more}
        showPage(tiles, dials.length || !dialSlots ? dials : [{label: 'App volume', detail: problem ?? 'No apps playing'}])
    }

    function draw(): void {
        drawHome()
        if (isOpen()) drawPage()
    }

    function enqueue(action: () => Promise<void>): Promise<void> {
        queue = queue.then(action).then(() => { problem = undefined }, () => { problem = 'Unavailable' }).then(draw)
        return queue
    }

    function refresh(): void {
        if (!audio || reading) return
        reading = true
        void enqueue(async () => {
            try {
                const current = await audio.read()
                if (!current) throw new Error('The audio helper is missing.')
                const order = new Map(state.apps.map(({id}, index) => [id, index]))
                state = {
                    outputs: current.outputs,
                    apps: current.apps.sort((a, b) =>
                        (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) || Number(b.active) - Number(a.active)),
                }
            } finally {
                reading = false
            }
        })
    }

    function choose(id: string): void {
        if (state.outputs.some((output) => output.id === id && output.current)) return
        void enqueue(async () => {
            state.outputs = await audio?.chooseOutput(id) ?? state.outputs
        })
    }

    function change(id: string, change: AudioAppChange): void {
        void enqueue(async () => {
            const updated = await audio?.changeApp(id, change)
            state.apps = updated ? state.apps.map((app) => app.id === id ? updated : app) : state.apps.filter((app) => app.id !== id)
        })
    }

    drawHome()
    void Promise.all(OUTPUT_KINDS.flatMap((kind) => [true, false].map(async (current) => {
        const image = await outputIcon(kind, current)
        if (image) icons.set(`${kind}:${current}`, image)
    }))).then(draw).catch(() => {})
    refresh()
    every(HOME_POLL_MS, () => { if (!isOpen()) refresh() })
    every(PAGE_POLL_MS, () => { if (isOpen()) refresh() })

    onPress(() => {
        if (!audio) return
        bank = 0
        page = undefined
        drawPage()
        refresh()
    })
})
