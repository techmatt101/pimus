import type {AudioApp, AudioAppChange, Mixer} from './mixer.mjs'

const DEMO_APPS: readonly (readonly [string, string, number])[] = [
    ['game', 'Hades II', 90],
    ['discord', 'Discord', 65],
    ['music', 'Spotify', 30],
    ['browser', 'Chrome', 45],
    ['steam', 'Steam', 25],
    ['obs', 'OBS Studio', 55],
    ['vlc', 'VLC', 75],
]

export function createDemoMixer(): Mixer {
    const apps = new Map<string, AudioApp>(DEMO_APPS.map(([id, name, volume]) => [
        id, {id, name, volume, muted: false, active: true},
    ]))
    return {
        async read(): Promise<AudioApp[]> {
            return [...apps.values()].map((app) => ({...app}))
        },
        async change(id: string, change: AudioAppChange): Promise<AudioApp | null> {
            const app = apps.get(id)
            if (!app) return null
            if ('delta' in change) app.volume = Math.max(0, Math.min(100, app.volume + change.delta))
            else app.muted = !app.muted
            return {...app}
        },
    }
}
