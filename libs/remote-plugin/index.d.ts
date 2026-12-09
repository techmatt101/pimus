export interface StatusRow {
    label: string
    detail: string
    color: string
}

export interface Face {
    label: string
    icon?: string
    color?: string
    status?: string
    demo?: boolean
    image?: ImageBitmap
    spinner?: number
    rows?: readonly StatusRow[]
}

export type Press = () => void | Promise<void>
export type PageTile = Face & {press?: Press}
export type Page = (PageTile | null)[]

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

export type DiscordVoiceState = 'closed' | 'unavailable' | 'permission' | 'muted' | 'unmuted'

export interface PluginContext {
    options: Record<string, unknown>
    readData(): Promise<unknown[]>
    setFace(patch: Partial<Face>): void
    showPage(tiles: Page): void
    updateTile(tile: PageTile, patch: Partial<Face>): void
    pushPage(tiles: Page): void
    showHome(): void
    openUrl(url: string, chrome?: boolean): Promise<void>
    pressShortcut?(options?: ShortcutOptions): Promise<boolean>
    readApplication?(target: ApplicationTarget): Promise<ApplicationInfo | null>
    openApplication?(target: ApplicationTarget): Promise<void>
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
