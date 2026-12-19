export interface StatusRow {
    label: string
    detail: string
    color: string
}

export interface Face {
    label: string
    /** Pimus always captions the key with the label; `caption` fits the image above it, `full` (default) runs it under. */
    layout?: 'full' | 'caption'
    icon?: string
    color?: string
    status?: string
    demo?: boolean
    image?: ImageBitmap
    spinner?: number
    rows?: readonly StatusRow[]
    /** Text shown on the strip while this tile opens a preview or submenu. */
    stripLoading?: string
}

export interface TileSize {
    width: number
    height: number
}

export type Press = () => void | Promise<void>
export type PageTile = Face & {press?: Press}
export type Page = (PageTile | null)[]

export interface DialFace {
    label: string
    detail: string
    /** Bar fill from 0 to 1. */
    level?: number
    /** Bar color as a six-digit hex string. */
    color?: string
}

export interface PageDial extends DialFace {
    /** Signed number of detents. Negative means counter-clockwise. */
    turn?(steps: number): void | Promise<void>
    press?: Press
}

export type StripDial = Pick<PageDial, 'turn' | 'press'>

export interface StripView {
    /** Draw the canvas over the three plugin dials. The clock and volume panel stay on the right. */
    draw(context: CanvasRenderingContext2D): void
    onHide?(): void
    dials?: readonly (StripDial | null)[]
}

export interface PluginStrip {
    /** Display a strip for this tile. Returns false when the connected controller lacks canvas support. */
    show(view: StripView): boolean
    hide(): void
    isVisible(): boolean
    invalidate(): void
}

export interface PluginMenuItem {
    label: string
    onSelect?: Press
    enabled?: boolean
    checked?: boolean
}

export interface PluginMenu {
    label: string
    items: readonly PluginMenuItem[]
}

export interface PluginSettings {
    /** Values in settings.yml under plugin_settings for this scope. */
    readonly values: Record<string, unknown>
    setMenu(menu: PluginMenu): void
    openSettings(): Promise<void>
    openUrl(url: string): Promise<void>
    readSecret(key: string): Promise<string | null>
    writeSecret(key: string, value: string | null): Promise<void>
    /** A resource shared by tiles that opt into this scope, for this layout's lifetime. */
    shared<T>(key: string, create: () => T): T
    onDispose(cleanup: () => void): void
}

export interface ShortcutOptions {
    app?: 'discord'
    onOpening?(): void
}

export interface ApplicationTarget {
    macos?: string
    windows?: string
}

export interface ApplicationInfo {
    name: string
    /** The system application icon as base64-encoded PNG. */
    icon?: string | null
}

export interface ProfileChoice {
    id: string
    label: string
    active: boolean
}

export type DiscordVoiceState = 'closed' | 'unavailable' | 'permission' | 'muted' | 'unmuted'

export interface PluginContext {
    options: Record<string, unknown>
    /** The configured tile's zero-based position in its profile. */
    slot: number
    readData(): Promise<unknown[]>
    isPlayground(): boolean
    /** Send a JSON request to this plugin's local helper. Returns null if the helper is absent. */
    runTool?(input: unknown): Promise<unknown>
    setFace(patch: Partial<Face>): void
    /** Defaults to the plugin's own name. Related plugins can opt into a common scope. */
    pluginSettings?(scope?: string): PluginSettings
    strip?: PluginStrip
    dialCount(): number
    tileCount?(): number
    /** Space available for tile artwork in the chosen layout, excluding the caption. */
    tileContentSize?(layout: NonNullable<Face['layout']>): TileSize
    showPage(tiles: Page, dials?: readonly (PageDial | null)[]): void
    isPageVisible(tiles: Page): boolean
    updateTile(tile: PageTile, patch: Partial<Face>): void
    updateDial(dial: PageDial, patch: Partial<DialFace>): void
    pushPage(tiles: Page, dials?: readonly (PageDial | null)[]): void
    showHome(): void
    openUrl(url: string, chrome?: boolean): Promise<void>
    pressShortcut?(options?: ShortcutOptions): Promise<boolean>
    readApplication?(target: ApplicationTarget): Promise<ApplicationInfo | null>
    openApplication?(target: ApplicationTarget): Promise<void>
    /** Every profile, in tray menu order. */
    profiles?(): readonly ProfileChoice[]
    /** Replace the layout with another profile's. Disposes this plugin once the new one has loaded. */
    switchProfile?(id: string): Promise<void>
    readDiscordVoice?(): Promise<DiscordVoiceState>
    toggleDiscordVoice?(onOpening: () => void): Promise<void>
}

export interface PluginInstance {
    press?: Press
    dispose?(): void
}

export type Plugin = (context: PluginContext) => PluginInstance | void

export interface JsonPoll {
    intervalMs?: number
    timeoutMs?: number
    onData(value: unknown): void
    onError?(error: unknown): void
}

export interface TileContext extends PluginContext {
    onPress(handler: Press): void
    onDispose(cleanup: () => void): void
    every(milliseconds: number, tick: () => void): () => void
    pollJson(url: string, settings: JsonPoll): () => void
}

export function definePlugin(setup: (tile: TileContext) => void): Plugin
