import type {PluginContext} from '@pimus/remote-plugin'
import {isOutputKind, type OutputKind} from './icon.mjs'

export interface Output {
    id: string
    label: string
    kind: OutputKind
    current: boolean
}

export interface AudioApp {
    id: string
    name: string
    volume: number
    muted: boolean
    active: boolean
}

export type AudioAppChange = {delta: number} | {toggleMute: true}

export interface AudioState {
    outputs: Output[]
    apps: AudioApp[]
}

/** Every answer is null when there is nothing to report: no helper, or a device or app that has gone. */
export interface Audio {
    read(): Promise<AudioState | null>
    chooseOutput(id: string): Promise<Output[] | null>
    changeApp(id: string, change: AudioAppChange): Promise<AudioApp | null>
}

interface Rule {
    match: string
    label?: string
    icon?: OutputKind
    hide: boolean
}

interface Device {
    id: string
    name: string
    device: string
    kind: OutputKind
    default: boolean
}

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

function isDevice(value: unknown): value is Device {
    return record(value) && typeof value.id === 'string' && typeof value.name === 'string' &&
        typeof value.device === 'string' && isOutputKind(value.kind) && typeof value.default === 'boolean'
}

function isAudioApp(value: unknown): value is AudioApp {
    return record(value) && typeof value.id === 'string' && typeof value.name === 'string' &&
        typeof value.volume === 'number' && Number.isInteger(value.volume) && value.volume >= 0 && value.volume <= 100 &&
        typeof value.muted === 'boolean' && typeof value.active === 'boolean'
}

function readRules(outputs: unknown): Rule[] {
    if (!Array.isArray(outputs)) return []
    return outputs.filter(record).flatMap(({match, label, icon, hide}) =>
        typeof match === 'string' && match.trim() ? [{
            match: match.trim().toLowerCase(),
            label: typeof label === 'string' && label.trim() ? label.trim() : undefined,
            icon: isOutputKind(icon) ? icon : undefined,
            hide: hide === true,
        }] : [])
}

export function windowsAudio(runTool: NonNullable<PluginContext['runTool']>, options: Record<string, unknown>): Audio {
    const rules = readRules(options.outputs)

    function outputs(devices: unknown): Output[] {
        if (!Array.isArray(devices) || !devices.every(isDevice)) throw new Error('Invalid audio output list.')
        return devices.flatMap((device) => {
            const name = device.name.toLowerCase()
            const rule = rules.find(({match}) => name.includes(match))
            if (rule?.hide && !device.default) return []
            return [{id: device.id, label: rule?.label ?? device.device, kind: rule?.icon ?? device.kind, current: device.default}]
        })
    }

    return {
        async read() {
            const result = await runTool({type: 'read'})
            if (result === null) return null
            if (!record(result) || !Array.isArray(result.apps) || !result.apps.every(isAudioApp)) throw new Error('Invalid audio app list.')
            return {outputs: outputs(result.outputs), apps: result.apps}
        },
        async chooseOutput(id) {
            const result = await runTool({type: 'output', id})
            return result === null ? null : outputs(result)
        },
        async changeApp(id, change) {
            const result = await runTool({type: 'app', id, ...change})
            if (result !== null && !isAudioApp(result)) throw new Error('Invalid audio app state.')
            return result
        },
    }
}
