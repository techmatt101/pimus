import {parse} from 'yaml'
import type {DialFace, Face, Page, PageDial, PageTile, Plugin, PluginContext, PluginInstance, PluginSettings, ShortcutOptions, StripView, TileSize} from '@pimus/remote-plugin'
import {REMOTE_DIAL_COUNT, REMOTE_SLOT_COUNT, REMOTE_STRIP_HEIGHT, REMOTE_STRIP_WIDTH, type RemoteDialInput, type UsbStripFrame, type UsbTileFace} from '../../controller/src/remote/usb-protocol.mjs'
import {CAPTION_BACKGROUND, CAPTION_CENTER, CAPTION_FONT, CAPTION_HEIGHT, CAPTION_TOP, CAPTION_WIDTH, FACE_CENTER, KEY_SIZE} from '../../controller/src/streamdeck/tile-geometry.mjs'

import {record} from './profiles.mjs'

type LoadPlugin = (name: string) => Promise<Plugin>

interface TileConfig extends Face {
    url?: string
    browser?: 'chrome'
    plugin?: string
    shortcut?: string
    options?: Record<string, unknown>
}

export interface Configuration {
    tiles: (TileConfig | null)[]
}

export function configuration(name: string, yaml: string): Configuration {
    const raw: unknown = parse(yaml)
    if (!record(raw) || !Array.isArray(raw.tiles) || raw.tiles.length > REMOTE_SLOT_COUNT) {
        throw new Error(`Profile ${name}.yml needs a list of up to ${REMOTE_SLOT_COUNT} tiles.`)
    }
    return {tiles: raw.tiles.map((tile: unknown, index) => tileConfig(tile, index))}
}

function tileConfig(raw: unknown, index: number): TileConfig | null {
    if (raw === null) return null
    if (!record(raw) || typeof raw.label !== 'string' || !raw.label.trim()) {
        throw new Error(`Tile ${index + 1} needs a label.`)
    }
    const {label, icon, color, url, browser, plugin, options, shortcut} = raw
    if ((icon !== undefined && typeof icon !== 'string') ||
        (color !== undefined && (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color))) ||
        (url !== undefined && (typeof url !== 'string' || !/^https?:\/\//i.test(url))) ||
        (browser !== undefined && browser !== 'chrome') ||
        (plugin !== undefined && (typeof plugin !== 'string' || !/^[a-z0-9_-]+$/i.test(plugin))) ||
        (shortcut !== undefined && (typeof shortcut !== 'string' || !shortcut.trim() || !plugin)) ||
        (options !== undefined && !record(options)) || (url && plugin)) {
        throw new Error(`Check the options for tile ${index + 1} (${label}).`)
    }
    return {label, icon, color, url, browser, plugin, options, shortcut}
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
    updateDials?: () => void
    updateStrip?: () => void
    stripAvailable?: () => boolean
    dialCount?: () => number
    tileCount?: () => number
    openUrl: PluginContext['openUrl']
    pressShortcut?: (shortcut: string, options?: ShortcutOptions) => Promise<boolean>
    readApplication?: PluginContext['readApplication']
    openApplication?: PluginContext['openApplication']
    readDiscordVoice?: PluginContext['readDiscordVoice']
    toggleDiscordVoice?: PluginContext['toggleDiscordVoice']
    isPlayground?: () => boolean
    runTool?: (plugin: string, input: unknown) => Promise<unknown>
    readData?: (plugin: string) => Promise<unknown[]>
    pluginSettings?: (scope: string, plugin: string) => PluginSettings
    disposePluginSettings?: () => void
    onError: (error: unknown) => void
}

interface DeckPage {
    tiles: Page
    dials?: readonly (PageDial | null)[]
}

interface ActiveStrip {
    id: number
    slot: number
    view: StripView
}

export class Deck {
    readonly #home: DeckPage = {tiles: Array.from({length: REMOTE_SLOT_COUNT}, () => null)}
    readonly #pages: DeckPage[] = []
    #disposed = false
    #strip: ActiveStrip | undefined
    #stripId = 0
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
        return this.#currentPage().tiles[slot] ?? null
    }

    dial(index: number): PageDial | null {
        return this.#currentPage().dials?.[index] ?? null
    }

    get activeStrip(): ActiveStrip | undefined {
        return this.#strip
    }

    dialInput(index: number, input: RemoteDialInput, stripId?: number): void {
        if (this.#disposed || this.#strip?.id !== stripId) return
        const currentDial = () => this.#strip ? this.#strip.view.dials?.[index] : this.dial(index)
        const dial = currentDial()
        if (!dial) return
        if (input !== 'press' && (!Number.isInteger(input) || Math.abs(input) > 10 || input === 0)) return
        void Promise.resolve().then(() => {
            if (this.#disposed || this.#strip?.id !== stripId || dial !== currentDial()) return
            return input === 'press' ? dial.press?.() : dial.turn?.(input)
        }).catch(this.options.onError)
    }

    get nested(): boolean {
        return this.#pages.length > 0
    }

    back(stripId?: number): void {
        if (this.#disposed || this.#strip?.id !== stripId) return
        if (this.#strip) {
            this.#hideStrip(this.#strip.slot)
        } else if (this.nested) {
            this.#pages.pop()
            this.options.update()
        }
    }

    home(): void {
        if (this.#disposed) return
        this.#pages.length = 0
        this.#clearStrip()
        this.options.update()
    }

    #currentPage(): DeckPage {
        return this.#pages.at(-1) ?? this.#home
    }

    #updateTile(tile: PageTile, patch: Partial<Face>): void {
        if (this.#disposed) return
        Object.assign(tile, patch)
        const slot = this.#currentPage().tiles.indexOf(tile)
        if (slot >= 0) this.options.update(slot)
    }

    #updateDial(dial: PageDial, patch: Partial<DialFace>): void {
        if (this.#disposed) return
        Object.assign(dial, patch)
        if (this.#currentPage().dials?.includes(dial)) this.options.updateDials?.()
    }

    #show(tiles: Page, dials: readonly (PageDial | null)[] | undefined, push: boolean): void {
        if (this.#disposed) return
        if (tiles.length > REMOTE_SLOT_COUNT) throw new Error(`A page holds up to ${REMOTE_SLOT_COUNT} tiles.`)
        if (dials && dials.length > REMOTE_DIAL_COUNT) throw new Error('A page holds up to three dials.')
        this.#clearStrip()
        const page = {tiles, dials}
        if (push || !this.nested) this.#pages.push(page)
        else this.#pages[this.#pages.length - 1] = page
        this.options.update()
    }

    #showStrip(slot: number, view: StripView): boolean {
        if (this.#disposed || this.options.stripAvailable?.() === false || slot >= this.#tileCount()) return false
        if (view.dials && view.dials.length > REMOTE_DIAL_COUNT) throw new Error('The strip supports up to three dials.')
        this.#clearStrip()
        this.#strip = {slot, view, id: ++this.#stripId}
        this.options.updateStrip?.()
        return true
    }

    #hideStrip(slot: number): void {
        if (this.#disposed || this.#strip?.slot !== slot) return
        this.#clearStrip()
        this.options.updateStrip?.()
    }

    #tileCount(): number {
        return this.options.tileCount?.() ?? REMOTE_SLOT_COUNT
    }

    #clearStrip(): void {
        const view = this.#strip?.view
        this.#strip = undefined
        try {
            view?.onHide?.()
        } catch (error) {
            this.options.onError(error)
        }
    }

    press(slot: number): void {
        const press = this.face(slot)?.press
        if (press) void Promise.resolve().then(press).catch(this.options.onError)
    }

    dispose(): void {
        this.#disposed = true
        this.#clearStrip()
        for (const instance of this.#instances) {
            try {
                instance.dispose?.()
            } catch (error) {
                this.options.onError(error)
            }
        }
        this.#instances = []
        this.options.disposePluginSettings?.()
    }

    async #activate(slot: number, {plugin, options, url, browser, shortcut, ...face}: TileConfig, load: LoadPlugin): Promise<void> {
        const tile: PageTile = plugin ? {...face} : {layout: 'caption', ...face}
        this.#home.tiles[slot] = tile
        if (url) tile.press = () => this.options.openUrl(url, browser === 'chrome')
        if (!plugin) return

        const activate = await load(plugin)
        const {pressShortcut, readApplication, openApplication, readDiscordVoice, toggleDiscordVoice, runTool, pluginSettings} = this.options
        const instance = activate({
            options: options ?? {},
            slot,
            readData: () => this.options.readData?.(plugin) ?? Promise.resolve([]),
            isPlayground: () => this.options.isPlayground?.() ?? false,
            runTool: runTool && ((input) => this.#disposed ? Promise.resolve(null) : runTool(plugin, input)),
            pluginSettings: pluginSettings && ((scope = plugin) => pluginSettings(scope, plugin)),
            setFace: (patch) => this.#updateTile(tile, patch),
            strip: {
                show: (view) => this.#showStrip(slot, view),
                hide: () => this.#hideStrip(slot),
                isVisible: () => !this.#disposed && this.#strip?.slot === slot,
                invalidate: () => {
                    if (!this.#disposed && this.#strip?.slot === slot) this.options.updateStrip?.()
                },
            },
            dialCount: () => this.options.dialCount?.() ?? REMOTE_DIAL_COUNT,
            tileCount: () => this.#tileCount(),
            tileContentSize,
            showPage: (tiles, dials) => this.#show(tiles, dials, false),
            isPageVisible: (tiles) => !this.#disposed && this.#currentPage().tiles === tiles,
            updateTile: (pageTile, patch) => this.#updateTile(pageTile, patch),
            updateDial: (dial, patch) => this.#updateDial(dial, patch),
            pushPage: (tiles, dials) => this.#show(tiles, dials, true),
            showHome: () => this.home(),
            openUrl: (address, chrome) => this.#disposed ? Promise.resolve() : this.options.openUrl(address, chrome),
            pressShortcut: shortcut && pressShortcut
                ? (options) => this.#disposed ? Promise.resolve(false) : pressShortcut(shortcut, options)
                : undefined,
            readApplication: readApplication && ((target) => this.#disposed ? Promise.resolve(null) : readApplication(target)),
            openApplication: openApplication && ((target) => this.#disposed ? Promise.resolve() : openApplication(target)),
            readDiscordVoice: readDiscordVoice && (() => this.#disposed ? Promise.resolve('closed') : readDiscordVoice()),
            toggleDiscordVoice: toggleDiscordVoice &&
                ((onOpening) => this.#disposed ? Promise.resolve() : toggleDiscordVoice(onOpening)),
        })
        if (instance) {
            this.#instances.push(instance)
            tile.press = instance.press?.bind(instance)
        }
    }
}

export function stripFrame({id, slot, view}: ActiveStrip): UsbStripFrame {
    const canvas = document.createElement('canvas')
    canvas.width = REMOTE_STRIP_WIDTH
    canvas.height = REMOTE_STRIP_HEIGHT
    const context = canvas.getContext('2d', {alpha: false, willReadFrequently: true})
    if (!context) throw new Error('Could not render the strip.')
    view.draw(context)
    return {
        id,
        slot,
        image: canvas.toDataURL('image/png').split(',')[1] ?? '',
        dials: view.dials?.map((dial) => dial ? {canTurn: !!dial.turn, canPress: !!dial.press} : null) ?? [],
    }
}

const CACHED_TILE_FRAMES = 64

export class TileFrames {
    readonly #frames = new Map<string, UsbTileFace>()
    readonly #images = new WeakMap<ImageBitmap, number>()
    #imageCount = 0

    render(face: Face, nativeCaption: boolean): UsbTileFace {
        if (face.spinner !== undefined) return tileFrame(face, nativeCaption)
        const key = this.#key(face, nativeCaption)
        const frame = this.#frames.get(key) ?? tileFrame(face, nativeCaption)
        this.#frames.delete(key)
        this.#frames.set(key, frame)
        for (const oldest of this.#frames.keys()) {
            if (this.#frames.size <= CACHED_TILE_FRAMES) break
            this.#frames.delete(oldest)
        }
        return frame
    }

    #key({label, layout, icon, color, status, demo, rows, image}: Face, nativeCaption: boolean): string {
        return JSON.stringify([label, layout, icon, color, status, demo, rows, image && this.#imageId(image), nativeCaption])
    }

    #imageId(image: ImageBitmap): number {
        let id = this.#images.get(image)
        if (id === undefined) {
            id = ++this.#imageCount
            this.#images.set(image, id)
        }
        return id
    }
}

function tileContentSize(layout: Face['layout']): TileSize {
    return {width: KEY_SIZE, height: layout === 'caption' ? CAPTION_TOP : KEY_SIZE}
}

export function tileFrame(face: Face, nativeCaption = false): UsbTileFace {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = KEY_SIZE
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Could not render the tile.')
    const captioned = face.layout === 'caption'
    const caption = captioned ? face.label.trim().slice(0, 80) : ''
    const {height} = tileContentSize(face.layout)
    ctx.fillStyle = face.color ?? (face.rows ? '#18202b' : '#38455e')
    ctx.fillRect(0, 0, KEY_SIZE, KEY_SIZE)
    const cover = captioned ? undefined : face.image
    if (cover) {
        const size = Math.min(cover.width, cover.height)
        ctx.drawImage(cover, (cover.width - size) / 2, (cover.height - size) / 2, size, size, 0, 0, KEY_SIZE, KEY_SIZE)
    }
    const shade = ctx.createLinearGradient(0, 0, 0, height)
    shade.addColorStop(cover ? .50 : 0, 'rgba(0,0,0,0)')
    shade.addColorStop(cover ? .84 : 1, cover ? 'rgba(0,0,0,.85)' : 'rgba(0,0,0,.52)')
    ctx.fillStyle = shade
    ctx.fillRect(0, 0, KEY_SIZE, height)
    if (captioned && face.image) drawFittedImage(ctx, face.image, face.status ? height - 22 : height)
    if (face.rows) {
        drawStatusRows(ctx, face, captioned)
    } else {
        drawTileContent(ctx, face, captioned)
    }
    if (caption && !nativeCaption) {
        ctx.fillStyle = CAPTION_BACKGROUND
        ctx.fillRect(0, CAPTION_TOP, KEY_SIZE, CAPTION_HEIGHT)
        ctx.fillStyle = '#fff'
        ctx.font = CAPTION_FONT
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(caption, KEY_SIZE / 2, CAPTION_CENTER, CAPTION_WIDTH)
    }
    return {image: canvas.toDataURL('image/png').split(',')[1] ?? '', label: nativeCaption && caption ? caption : undefined}
}

function drawFittedImage(ctx: CanvasRenderingContext2D, image: ImageBitmap, height: number): void {
    const scale = Math.min(KEY_SIZE / image.width, height / image.height)
    const width = image.width * scale
    const scaledHeight = image.height * scale
    ctx.drawImage(image, (KEY_SIZE - width) / 2, (height - scaledHeight) / 2, width, scaledHeight)
}

function drawTileContent(ctx: CanvasRenderingContext2D, face: Face, captioned: boolean): void {
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'center'
    if (face.spinner !== undefined) {
        drawTileSpinner(ctx, face.spinner)
    } else if (!face.image) {
        ctx.font = '600 34px system-ui'
        const y = captioned ? FACE_CENTER + (face.status ? 4 : 11) : face.status ? 64 : 71
        ctx.fillText(face.icon ?? '•', 60, y, 108)
    }
    if (!captioned) {
        ctx.font = 'bold 16px system-ui'
        ctx.fillText(face.label, 60, face.status ? 86 : 98, 108)
    }
    if (face.status) {
        ctx.font = '600 12px system-ui'
        ctx.fillText(face.status, 60, captioned ? CAPTION_TOP - 10 : 106, 108)
    }
    if (face.demo) {
        ctx.fillStyle = '#101417'
        ctx.fillRect(80, 6, 34, 14)
        ctx.fillStyle = '#fff'
        ctx.font = 'bold 8px system-ui'
        ctx.fillText('DEMO', 97, 16)
    }
}

function drawTileSpinner(ctx: CanvasRenderingContext2D, angle: number): void {
    ctx.lineWidth = 4
    ctx.lineCap = 'round'
    ctx.strokeStyle = '#ffffff40'
    ctx.beginPath()
    ctx.arc(60, 45, 16, 0, 2 * Math.PI)
    ctx.stroke()
    ctx.strokeStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(60, 45, 16, angle, angle + 1.35 * Math.PI)
    ctx.stroke()
}

function drawStatusRows(
    ctx: CanvasRenderingContext2D,
    {label, rows: entries = [], status, demo}: Face,
    captioned: boolean,
): void {
    ctx.textBaseline = 'middle'
    if (!captioned) {
        ctx.fillStyle = '#edf1f8'
        ctx.font = '700 12px system-ui'
        drawFittedText(ctx, label, 8, 12, 104)
        ctx.fillStyle = '#ffffff28'
        ctx.fillRect(8, 22, 104, 1)
    }

    const rows = entries.slice(0, 3)
    if (!rows.length) {
        ctx.fillStyle = '#bbc7d8'
        ctx.font = '600 13px system-ui'
        drawFittedText(ctx, status ?? 'No activity', 8, captioned ? FACE_CENTER : 64, 104)
        return
    }

    const compact = rows.length === 3
    const rowHeight = captioned ? (compact ? 24 : 36) : (compact ? 26 : 40)
    const rowStart = captioned ? 4 : 24
    for (const [index, row] of rows.entries()) {
        const top = rowStart + rowHeight * index + (compact ? 0 : 5)
        ctx.fillStyle = row.color
        ctx.fillRect(8, top + 4, 3, compact ? 17 : 23)
        ctx.fillStyle = '#f5f7fc'
        ctx.font = `700 ${compact ? 11 : 13}px system-ui`
        drawFittedText(ctx, row.label, 15, top + 7, 97)
        ctx.fillStyle = '#bbc7d8'
        ctx.font = `600 ${compact ? 9 : 11}px system-ui`
        drawFittedText(ctx, row.detail, 15, top + (compact ? 19 : 23), 97)
    }

    const hidden = entries.length - rows.length
    const footer = captioned ? CAPTION_TOP - 8 : 111
    if (demo) {
        ctx.fillStyle = '#bbc7d8'
        ctx.font = '700 8px system-ui'
        ctx.fillText('DEMO', 8, footer)
    }
    if (hidden > 0) {
        ctx.fillStyle = '#bbc7d8'
        ctx.font = '700 10px system-ui'
        ctx.textAlign = 'right'
        ctx.fillText(`+${hidden} more`, 112, footer)
    }
}

function drawFittedText(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    width: number,
): void {
    if (ctx.measureText(text).width <= width) {
        ctx.fillText(text, x, y)
        return
    }
    const characters = [...text].slice(0, 32)
    while (ctx.measureText(`${characters.join('')}…`).width > width && characters.length) {
        characters.pop()
    }
    ctx.fillText(`${characters.join('')}…`, x, y)
}
