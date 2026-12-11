import {definePlugin, type DialFace, type Page, type PageDial, type PageTile} from '@pimus/remote-plugin'
import {createDemoMixer} from './demo.mjs'
import {type AudioApp, type AudioAppChange, windowsMixer} from './mixer.mjs'

const COLOR = '#235359'
const ICON = '♫'
const STEP = 5

function dialFace({name, volume, muted}: AudioApp): DialFace {
    return {label: name, detail: muted ? 'MUTED' : `${volume}%`, level: muted ? 0 : volume / 100}
}

export default definePlugin(({
    slot, setFace, onPress, every, dialCount, showPage, isPageVisible, updateTile, updateDial, isPlayground, runTool,
}) => {
    let refreshOpenPage: (() => void) | undefined
    const demo = createDemoMixer()
    setFace({layout: 'caption', icon: ICON, color: COLOR})

    onPress(() => {
        const count = dialCount?.() ?? 0
        if (!count) {
            setFace({status: 'Update Pimus'})
            return
        }
        setFace({status: undefined})

        let apps: AudioApp[] = []
        let bank = 0
        let bindings: {id: string; dial: PageDial}[] = []
        let queue = Promise.resolve()
        let polling = false
        const backend = isPlayground() ? demo : runTool && windowsMixer(runTool)
        let supported = !!backend
        const mixer: PageTile = {
            label: 'Volume Mixer',
            layout: 'caption',
            icon: ICON,
            color: COLOR,
            status: supported ? 'Finding audio…' : 'Unavailable',
            press() {
                const banks = Math.ceil(apps.length / count)
                if (banks > 1) {
                    bank = (bank + 1) % banks
                    render()
                }
            },
        }
        const tiles: Page = [...Array<PageTile | null>(slot).fill(null), mixer]
        showPage(tiles)

        function enqueue(action: () => Promise<void>): void {
            queue = queue.then(async () => {
                if (isPageVisible(tiles)) await action()
            }).catch(() => {
                if (!isPageVisible(tiles)) return
                apps = []
                render('Audio unavailable')
            })
        }

        function change(id: string, change: AudioAppChange): void {
            enqueue(async () => {
                const updated = await backend?.change(id, change)
                if (!isPageVisible(tiles)) return
                apps = updated ? apps.map((app) => app.id === id ? updated : app) : apps.filter((app) => app.id !== id)
                render()
            })
        }

        function render(empty = 'No audio apps'): void {
            const banks = Math.ceil(apps.length / count)
            bank = Math.min(bank, Math.max(0, banks - 1))
            const visible = apps.slice(bank * count, (bank + 1) * count)
            const status = banks > 1 ? `${bank + 1} / ${banks} · Next` : banks === 1 ? undefined : empty
            if (bindings.length !== visible.length || visible.some((app, index) => app.id !== bindings[index]?.id)) {
                bindings = visible.map((app) => ({
                    id: app.id,
                    dial: {
                        ...dialFace(app),
                        turn: (steps) => change(app.id, {delta: steps * STEP}),
                        press: () => change(app.id, {toggleMute: true}),
                    },
                }))
                mixer.status = status
                showPage(tiles, bindings.map(({dial}) => dial))
                return
            }
            if (mixer.status !== status) updateTile(mixer, {status})
            for (const [index, {dial}] of bindings.entries()) {
                const app = visible[index]
                if (!app) continue
                const face = dialFace(app)
                if (face.label !== dial.label || face.detail !== dial.detail || face.level !== dial.level) updateDial(dial, face)
            }
        }

        function refresh(): void {
            if (!supported || polling || !isPageVisible(tiles)) return
            polling = true
            enqueue(async () => {
                try {
                    const current = await backend?.read()
                    if (!isPageVisible(tiles)) return
                    if (!current) {
                        supported = false
                        apps = []
                        render('Helper missing')
                        return
                    }
                    const order = new Map(apps.map((app, index) => [app.id, index]))
                    apps = current.sort((a, b) =>
                        (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) ||
                        Number(b.active) - Number(a.active))
                    render()
                } finally {
                    polling = false
                }
            })
        }

        refreshOpenPage = refresh
        refresh()
    })

    every(1200, () => refreshOpenPage?.())
})
