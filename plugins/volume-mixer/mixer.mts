import type {PluginContext} from '@pimus/remote-plugin'

export interface AudioApp {
    id: string
    name: string
    volume: number
    muted: boolean
    active: boolean
}

export type AudioAppChange = {delta: number} | {toggleMute: true}

export interface Mixer {
    read(): Promise<AudioApp[] | null>
    change(id: string, change: AudioAppChange): Promise<AudioApp | null>
}

function isAudioApp(value: unknown): value is AudioApp {
    if (!value || typeof value !== 'object') return false
    const {id, name, volume, muted, active} = value as Record<string, unknown>
    return typeof id === 'string' && typeof name === 'string' &&
        typeof volume === 'number' && Number.isInteger(volume) && volume >= 0 && volume <= 100 &&
        typeof muted === 'boolean' && typeof active === 'boolean'
}

export function windowsMixer(runTool: NonNullable<PluginContext['runTool']>): Mixer {
    return {
        async read() {
            const result = await runTool({type: 'list'})
            if (result === null) return null
            if (!Array.isArray(result) || !result.every(isAudioApp)) throw new Error('Invalid audio app list.')
            return result
        },
        async change(id, change) {
            const result = await runTool({type: 'change', id, ...change})
            if (result === null) return null
            if (!isAudioApp(result)) throw new Error('Invalid audio app state.')
            return result
        },
    }
}
