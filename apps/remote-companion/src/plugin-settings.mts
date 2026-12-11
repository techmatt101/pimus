import type {PluginMenu, PluginMenuItem, PluginSettings, Press} from '@pimus/remote-plugin'
import {record} from './profiles.mjs'

interface TrayMenu {
    label: string
    items: {label: string; action?: string; checked?: boolean}[]
}

interface Host {
    publish(menus: TrayMenu[]): Promise<void>
    openSettings(): Promise<void>
    openUrl(url: string): Promise<void>
    readSecret(scope: string, key: string): Promise<string | null>
    writeSecret(scope: string, key: string, value: string | null): Promise<void>
    onError(error: unknown): void
}

interface Scope {
    api: PluginSettings
    menu?: PluginMenu
}

export interface InstalledPlugins {
    installed: readonly string[]
    active: ReadonlySet<string>
}

let nextAction = 0

export class PluginSettingsSession {
    readonly #scopes = new Map<string, Scope>()
    readonly #actions = new Map<string, Press>()
    readonly #dispose = new Set<() => void>()
    readonly #uses = new Map<string, Set<string>>()
    #active = false
    #closed = false
    #pending = false

    constructor(
        private readonly values: Record<string, unknown>,
        private readonly host: Host,
        private readonly plugins: InstalledPlugins = {installed: [], active: new Set()},
    ) {}

    scope(name: string, plugin?: string): PluginSettings {
        if (!/^[a-z0-9_-]{1,64}$/i.test(name)) throw new Error('Invalid plugin settings scope.')
        if (plugin) {
            const uses = this.#uses.get(plugin) ?? new Set()
            uses.add(name)
            this.#uses.set(plugin, uses)
        }
        const existing = this.#scopes.get(name)
        if (existing) return existing.api
        const resources = new Map<string, unknown>()
        const values = Object.hasOwn(this.values, name) ? this.values[name] : undefined
        const scope: Scope = {
            api: {
                values: record(values) ? values : {},
                setMenu: (menu) => {
                    if (this.#closed) return
                    scope.menu = menu
                    this.#notify()
                },
                openSettings: () => this.host.openSettings(),
                openUrl: (url) => this.host.openUrl(url),
                readSecret: (key) => this.host.readSecret(name, key),
                writeSecret: (key, value) => this.host.writeSecret(name, key, value),
                shared: <T,>(key: string, create: () => T): T => {
                    if (resources.has(key)) return resources.get(key) as T
                    const value = create()
                    resources.set(key, value)
                    return value
                },
                onDispose: (cleanup) => {
                    if (this.#closed) cleanup()
                    else this.#dispose.add(cleanup)
                },
            },
        }
        this.#scopes.set(name, scope)
        return scope.api
    }

    activate(): void {
        this.#active = true
        this.#notify()
    }

    select(action: string): void {
        if (!this.#active || !this.#actions.has(action)) return
        const callback = this.#actions.get(action)
        void Promise.resolve().then(() => {
            if (this.#active && this.#actions.get(action) === callback) return callback?.()
        }).catch(this.host.onError)
    }

    dispose(): void {
        this.#active = false
        this.#closed = true
        this.#actions.clear()
        for (const cleanup of this.#dispose) {
            try { cleanup() } catch (error) { this.host.onError(error) }
        }
        this.#dispose.clear()
        this.#scopes.clear()
    }

    #notify(): void {
        if (!this.#active || this.#pending) return
        this.#pending = true
        queueMicrotask(() => {
            this.#pending = false
            if (!this.#active) return
            this.#actions.clear()
            const menus = this.#menus().map(({label, items}) => ({
                label,
                items: items.map(({label, checked, enabled, onSelect}) => {
                    if (enabled === false || !onSelect) return {label, checked}
                    const action = String(++nextAction)
                    this.#actions.set(action, onSelect)
                    return {label, action, checked}
                }),
            }))
            void this.host.publish(menus).catch(this.host.onError)
        })
    }

    #menus(): PluginMenu[] {
        const claimed = new Set<string>()
        const menus: PluginMenu[] = [...new Set(this.plugins.installed)].sort().map((plugin) => {
            const items: PluginMenuItem[] = []
            for (const name of this.#uses.get(plugin) ?? []) {
                claimed.add(name)
                items.push(...this.#scopes.get(name)?.menu?.items ?? [])
            }
            if (!items.length) {
                items.push({label: this.plugins.active.has(plugin) ? 'No settings' : 'Not in this profile'})
            }
            return {label: plugin, items}
        })
        for (const [name, {menu}] of this.#scopes) {
            if (!claimed.has(name) && menu?.items.length) menus.push(menu)
        }
        return menus
    }
}
