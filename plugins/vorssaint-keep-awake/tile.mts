import {definePlugin} from '@pimus/remote-plugin'

const VORSSAINT = {macos: 'com.vorssaint.utils'}
const ICON = '☕'
const ON = '#b4601c'
const OFF = '#33363d'
const POLL_MS = 5000
const SETTLE_MS = 600
const PLAYGROUND_SESSION_MS = 60 * 60_000

interface Status {
    running: boolean
    active: boolean
    endsAt: number | null
}

function readStatus(value: unknown): Status {
    if (typeof value !== 'object' || value === null) throw new Error('The Keep Awake helper sent no status.')
    const {running, active, endsAt} = value as Record<string, unknown>
    if (typeof running !== 'boolean' || typeof active !== 'boolean') {
        throw new Error('The Keep Awake helper sent an unreadable status.')
    }
    return {running, active, endsAt: typeof endsAt === 'number' ? endsAt : null}
}

function timeLeft(endsAt: number | null, now: number): string {
    if (endsAt === null || endsAt <= now) return 'On'
    const minutes = Math.ceil((endsAt - now) / 60_000)
    if (minutes < 60) return `${minutes}m left`
    return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m left`
}

const delay = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

export default definePlugin(({setFace, onPress, every, isPlayground, runTool, pressShortcut, openApplication}) => {
    const playground = isPlayground()
    let status: Status | undefined = playground ? {running: true, active: false, endsAt: null} : undefined
    let problem: string | undefined
    let reads = 0
    let sending = false

    function draw(): void {
        const active = status?.running === true && status.active
        setFace({
            layout: 'caption',
            icon: ICON,
            color: active ? ON : OFF,
            status: problem ?? describe(),
        })
    }

    function describe(): string | undefined {
        if (!playground && !runTool) return 'Update Pimus Remote'
        if (!status) return undefined
        if (!status.running) return 'Vorssaint closed'
        return status.active ? timeLeft(status.endsAt, Date.now()) : 'Off'
    }

    async function refresh(): Promise<void> {
        if (playground || !runTool) return
        const read = ++reads
        try {
            const response = await runTool({type: 'status'})
            if (read !== reads) return
            if (response === null) {
                status = undefined
                problem = 'Helper missing'
            } else {
                status = readStatus(response)
                problem = undefined
            }
        } catch {
            if (read !== reads) return
            problem = 'Status unavailable'
        }
        draw()
    }

    async function toggle(): Promise<void> {
        if (status && !status.running && openApplication) {
            await openApplication(VORSSAINT)
            await delay(SETTLE_MS)
            return
        }
        if (!pressShortcut) {
            problem = 'Set shortcut'
            return
        }
        await pressShortcut()
        if (playground && status) {
            status = status.active
                ? {running: true, active: false, endsAt: null}
                : {running: true, active: true, endsAt: Date.now() + PLAYGROUND_SESSION_MS}
            return
        }
        await delay(SETTLE_MS)
    }

    draw()
    void refresh()
    every(POLL_MS, () => {
        if (playground) draw()
        else if (!sending) void refresh()
    })

    onPress(async () => {
        if (sending) return
        sending = true
        reads++
        problem = undefined
        try {
            await toggle()
        } catch (error) {
            problem = String(error).includes('Accessibility') ? 'Allow Accessibility' : 'Toggle failed'
            throw error
        } finally {
            sending = false
            draw()
        }
        if (!problem) await refresh()
    })
})
