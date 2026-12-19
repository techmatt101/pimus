import {definePlugin} from '@pimus/remote-plugin'
import {bulbIcon} from './icon.mjs'

type Reading = {app: 'open', state: string} | {app: 'closed' | 'remote-off'}

const POLL_MS = 2000
const APP = {windows: 'HueSync.exe'}
const COLOR = {on: '#8a4bb0', off: '#3d3346'}

function read(value: unknown): Reading | undefined {
    if (typeof value !== 'object' || value === null) return
    const {app, state} = value as Record<string, unknown>
    if (app === 'closed' || app === 'remote-off') return {app}
    if (app === 'open' && typeof state === 'string') return {app, state}
}

export default definePlugin(({setFace, runTool, every, onPress, openApplication}) => {
    const images: {on?: ImageBitmap, off?: ImageBitmap} = {}
    let reading: Reading | undefined
    let busy = false

    function syncing(): boolean {
        return reading?.app === 'open' && reading.state === 'syncing'
    }

    function draw(): void {
        const on = syncing()
        setFace({layout: 'caption', image: on ? images.on : images.off, color: on ? COLOR.on : COLOR.off})
    }

    async function ask(type: 'state' | 'start' | 'stop'): Promise<void> {
        try {
            reading = read(await runTool?.({type}))
        } catch {
            reading = undefined
        }
        draw()
    }

    draw()
    void Promise.all([bulbIcon(true), bulbIcon(false)]).then(([on, off]) => {
        images.on = on
        images.off = off
        draw()
    }).catch(() => {})

    async function refresh(): Promise<void> {
        if (busy) return
        busy = true
        await ask('state')
        busy = false
    }

    void refresh()
    every(POLL_MS, () => void refresh())
    async function openHueSync(): Promise<void> {
        const answer = await runTool?.({type: 'open'}).catch(() => null)
        const opened = typeof answer === 'object' && answer !== null && (answer as Record<string, unknown>).opened === true
        if (!opened) await openApplication?.(APP).catch(() => {})
    }

    onPress(async () => {
        if (busy) return
        if (reading && reading.app !== 'open') {
            // Brings Hue Sync up so it can be started, or its Remote control switch turned on.
            busy = true
            await openHueSync()
            busy = false
            return
        }
        if (reading?.app !== 'open' || reading.state === 'bridge_disconnected') return
        busy = true
        await ask(syncing() ? 'stop' : 'start')
        busy = false
    })
})
