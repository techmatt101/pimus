import {parse} from 'yaml'
import {REMOTE_SLOT_COUNT} from '../../controller/src/remote/usb-protocol.mjs'

export interface Face {
    label: string
    icon?: string
    color?: string
    status?: string
    demo?: boolean
}

type Press = () => void | Promise<void>
export type PageTile = Face & {press?: Press}
export type Page = (PageTile | null)[]

interface PluginContext {
    options: Record<string, unknown>
    setFace: (patch: Partial<Face>) => void
    showPage: (tiles: Page) => void
    showHome: () => void
    openUrl: (url: string, chrome?: boolean) => Promise<void>
}

interface PluginInstance {
    press?: Press
    dispose?: () => void
}

export type Plugin = (context: PluginContext) => PluginInstance | void
type LoadPlugin = (name: string) => Promise<Plugin>

interface TileConfig extends Face {
    url?: string
    browser?: 'chrome'
    plugin?: string
    options?: Record<string, unknown>
}

export interface Configuration {
    name: string
    tiles: (TileConfig | null)[]
}

export function configuration(yaml: string): Configuration {
    const raw: unknown = parse(yaml)
    if (!record(raw) || typeof raw.layout !== 'string' || !record(raw.layouts) ||
        !Object.hasOwn(raw.layouts, raw.layout)) {
        throw new Error('Choose a layout defined under layouts in config.yml.')
    }
    const layout = raw.layouts[raw.layout]
    if (!Array.isArray(layout) || layout.length > REMOTE_SLOT_COUNT) {
        throw new Error(`The ${raw.layout} layout must contain up to six tiles.`)
    }
    return {name: raw.layout, tiles: layout.map((tile: unknown, index) => tileConfig(tile, index))}
}

function tileConfig(raw: unknown, index: number): TileConfig | null {
    if (raw === null) return null
    if (!record(raw) || typeof raw.label !== 'string' || !raw.label.trim()) {
        throw new Error(`Tile ${index + 1} needs a label.`)
    }
    const {label, icon, color, url, browser, plugin, options} = raw
    if ((icon !== undefined && typeof icon !== 'string') ||
        (color !== undefined && (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color))) ||
        (url !== undefined && (typeof url !== 'string' || !/^https?:\/\//i.test(url))) ||
        (browser !== undefined && browser !== 'chrome') ||
        (plugin !== undefined && (typeof plugin !== 'string' || !/^[a-z0-9_-]+$/i.test(plugin))) ||
        (options !== undefined && !record(options)) || (url && plugin)) {
        throw new Error(`Check the options for tile ${index + 1} (${label}).`)
    }
    return {label, icon, color, url, browser, plugin, options}
}

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function pluginLoader(sources: [string, string][]): LoadPlugin {
    const modules = new Map(sources)
    const loaded = new Map<string, Promise<Plugin>>()
    return (name) => {
        const source = modules.get(name)
        if (source === undefined) throw new Error(`Plugin ${name}.js was not found.`)
        let plugin = loaded.get(name)
        if (!plugin) {
            plugin = loadModule(name, source)
            loaded.set(name, plugin)
        }
        return plugin
    }
}

async function loadModule(name: string, source: string): Promise<Plugin> {
    const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}))
    try {
        const module: {default?: unknown} = await import(url)
        if (typeof module.default !== 'function') throw new Error('export a default function')
        return module.default as Plugin
    } catch (error) {
        throw new Error(`${name}.js: ${String(error)}`)
    } finally {
        URL.revokeObjectURL(url)
    }
}

interface DeckOptions {
    update: (slot?: number) => void
    openUrl: PluginContext['openUrl']
    onError: (error: unknown) => void
}

export class Deck {
    readonly #home: Page = Array.from({length: REMOTE_SLOT_COUNT}, () => null)
    #page: Page = this.#home
    #disposed = false
    #instances: PluginInstance[] = []

    private constructor(private options: DeckOptions) {}

    static async create(config: Configuration, load: LoadPlugin, options: DeckOptions): Promise<Deck> {
        const deck = new Deck(options)
        try {
            for (const [slot, tile] of config.tiles.entries()) {
                if (tile) await deck.#activate(slot, tile, load)
            }
            return deck
        } catch (error) {
            deck.dispose()
            throw error
        }
    }

    face(slot: number): PageTile | null {
        return this.#page[slot] ?? null
    }

    home(): void {
        if (this.#disposed) return
        this.#page = this.#home
        this.options.update()
    }

    press(slot: number): void {
        const press = this.face(slot)?.press
        if (press) void Promise.resolve().then(press).catch(this.options.onError)
    }

    dispose(): void {
        this.#disposed = true
        for (const instance of this.#instances) {
            try {
                instance.dispose?.()
            } catch (error) {
                this.options.onError(error)
            }
        }
        this.#instances = []
    }

    async #activate(slot: number, {plugin, options, url, browser, ...face}: TileConfig, load: LoadPlugin): Promise<void> {
        const tile: PageTile = {...face}
        this.#home[slot] = tile
        if (url) tile.press = () => this.options.openUrl(url, browser === 'chrome')
        if (!plugin) return

        const activate = await load(plugin)
        const instance = activate({
            options: options ?? {},
            setFace: (patch) => {
                if (this.#disposed) return
                Object.assign(tile, patch)
                if (this.#page === this.#home) this.options.update(slot)
            },
            showPage: (tiles) => {
                if (this.#disposed) return
                if (tiles.length > REMOTE_SLOT_COUNT) throw new Error('A page holds up to six tiles.')
                this.#page = tiles
                this.options.update()
            },
            showHome: () => this.home(),
            openUrl: (address, chrome) => this.#disposed ? Promise.resolve() : this.options.openUrl(address, chrome),
        })
        if (instance) {
            this.#instances.push(instance)
            tile.press = instance.press?.bind(instance)
        }
    }
}

export function tileImage(face: Face): string {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 120
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Could not render the tile.')
    ctx.fillStyle = face.color ?? '#38455e'
    ctx.fillRect(0, 0, 120, 120)
    const shade = ctx.createLinearGradient(0, 0, 0, 120)
    shade.addColorStop(0, 'rgba(0,0,0,0)')
    shade.addColorStop(1, 'rgba(0,0,0,.52)')
    ctx.fillStyle = shade
    ctx.fillRect(0, 0, 120, 120)
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'center'
    ctx.font = '600 34px system-ui'
    ctx.fillText(face.icon ?? '•', 60, face.status ? 64 : 71)
    ctx.font = 'bold 16px system-ui'
    ctx.fillText(face.label, 60, face.status ? 86 : 98, 108)
    if (face.status) {
        ctx.font = '600 12px system-ui'
        ctx.fillText(face.status, 60, 106, 108)
    }
    if (face.demo) {
        ctx.fillStyle = '#101417'
        ctx.fillRect(80, 6, 34, 14)
        ctx.fillStyle = '#fff'
        ctx.font = 'bold 8px system-ui'
        ctx.fillText('DEMO', 97, 16)
    }
    return canvas.toDataURL('image/png')
}
