import {parse, stringify} from 'yaml'

export type ProfileFile = [id: string, yaml: string]
export type ConfigFiles = {settings: string; profiles: ProfileFile[]} | {legacy: string}

export interface Settings {
    startupProfile: string
    pluginsDir?: string
    pluginSettings?: Record<string, unknown>
}

export function settings(yaml: string): Settings {
    const raw: unknown = parse(yaml)
    if (!record(raw) || typeof raw.startup_profile !== 'string' || !raw.startup_profile.trim()) {
        throw new Error('Choose a startup_profile in settings.yml.')
    }
    const pluginsDir = raw.plugins_dir
    if (pluginsDir !== undefined && (typeof pluginsDir !== 'string' || !pluginsDir.trim())) {
        throw new Error('plugins_dir must be a directory path.')
    }
    const pluginSettings = raw.plugin_settings
    if (pluginSettings !== undefined && !record(pluginSettings)) {
        throw new Error('plugin_settings must be a mapping of plugin scopes.')
    }
    return {startupProfile: raw.startup_profile, pluginsDir, ...(pluginSettings && {pluginSettings})}
}

export function selectProfile(
    profiles: ProfileFile[],
    startup: string,
    active?: string,
    requested?: string,
): ProfileFile {
    const hasActive = profiles.some(([id]) => id === active)
    const selected = requested ?? (hasActive ? active : startup)
    const profile = profiles.find(([id]) => id === selected)
    if (!profile) throw new Error(`Profile ${selected} was not found in profiles/.`)
    return profile
}

export function profileChoices(profiles: ProfileFile[]): {id: string; label: string}[] {
    return profiles.map(([id, yaml]) => {
        try {
            const raw: unknown = parse(yaml)
            if (record(raw) && typeof raw.label === 'string' && raw.label.trim()) return {id, label: raw.label}
        } catch {
            // A broken profile can still be identified and fixed without blocking the active one.
        }
        return {id, label: id}
    })
}

export function migrateLegacy(yaml: string): {settings: string; profiles: ProfileFile[]} {
    const raw: unknown = parse(yaml)
    if (!record(raw) || typeof raw.layout !== 'string' || !record(raw.layouts) ||
        !Object.hasOwn(raw.layouts, raw.layout)) {
        throw new Error('Choose a layout defined under layouts in config.yml before migrating.')
    }
    const ids = new Set<string>()
    let startupProfile = ''
    const profiles = Object.entries(raw.layouts).map(([name, tiles]): ProfileFile => {
        const slug = name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'profile'
        const base = /^(con|aux|prn|nul|com[0-9]|lpt[0-9])$/.test(slug) ? `profile-${slug}` : slug
        let id = base
        for (let suffix = 2; ids.has(id); suffix++) id = `${base}-${suffix}`
        ids.add(id)
        if (name === raw.layout) startupProfile = id
        return [id, stringify({label: name.charAt(0).toUpperCase() + name.slice(1), tiles})]
    })
    return {settings: stringify({startup_profile: startupProfile, plugins_dir: raw.plugins_dir}), profiles}
}

export function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}
