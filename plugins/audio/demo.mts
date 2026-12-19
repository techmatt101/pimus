import type {Audio, AudioApp, AudioAppChange, Output} from './audio.mjs'

const DEMO_APPS: readonly (readonly [string, string, number])[] = [
    ['game', 'Hades II', 90],
    ['discord', 'Discord', 65],
    ['music', 'Spotify', 30],
    ['browser', 'Chrome', 45],
    ['steam', 'Steam', 25],
    ['obs', 'OBS Studio', 55],
    ['vlc', 'VLC', 75],
]

export function demoAudio(): Audio {
    let outputs: Output[] = [
        {id: 'amp', label: 'Amp', kind: 'speakers', current: true},
        {id: 'headphones', label: 'Headphones', kind: 'headphones', current: false},
        {id: 'monitor', label: 'Monitor', kind: 'display', current: false},
    ]
    const apps = new Map<string, AudioApp>(DEMO_APPS.map(([id, name, volume]) => [
        id, {id, name, volume, muted: false, active: true},
    ]))
    return {
        async read() {
            return {outputs, apps: [...apps.values()].map((app) => ({...app}))}
        },
        async chooseOutput(id: string): Promise<Output[]> {
            outputs = outputs.map((output) => ({...output, current: output.id === id}))
            return outputs
        },
        async changeApp(id: string, change: AudioAppChange): Promise<AudioApp | null> {
            const app = apps.get(id)
            if (!app) return null
            if ('delta' in change) app.volume = Math.max(0, Math.min(100, app.volume + change.delta))
            else app.muted = !app.muted
            return {...app}
        },
    }
}
