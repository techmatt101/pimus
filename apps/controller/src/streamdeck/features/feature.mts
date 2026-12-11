import type {Binding} from '../bindings.mjs'
import type {PageRow, StreamDeckPage} from '../grid.mjs'
import {ActionTile, type ActionTileConfig} from '../tiles/action-tile.mjs'
import {BackTile} from '../tiles/back-tile.mjs'
import {StatusTile, type StatusTileConfig} from '../tiles/status-tile.mjs'
import type {Tile} from '../tile.mjs'
import type {ControlModel} from '../../state.mjs'
import type {HomeAssistantService} from '../../types.mjs'

export type PageName = 'HOME' | 'OFFICE' | 'DESK' | 'FAN' | 'BLINDS' | 'TIMER' | 'LIGHTS' | 'CLIMATE' | 'MUSIC' | 'HOUSE' | 'SYSTEM' | 'POWER' | 'TRIM' | 'REMOTE'

export type Page = StreamDeckPage & {name: PageName}

/** A feature of the room: its key on HOME and the folder it opens. */
export interface Feature {
    key: Tile
    pages: Page[]
}

export function row(...tiles: Array<Tile | null>): PageRow {
    if (tiles.length > 4) throw new Error(`a row holds four keys, not ${tiles.length}`)
    return [tiles[0] ?? null, tiles[1] ?? null, tiles[2] ?? null, tiles[3] ?? null]
}

export const sentence = (words: string): string => words.charAt(0) + words.slice(1).toLowerCase()

export const back = (page: PageName = 'HOME'): Tile => new BackTile(page, undefined, sentence(page))

export const folder = (
    ha: HomeAssistantService,
    page: PageName,
    config: Omit<StatusTileConfig, 'label' | 'page'> & {label?: string},
): Tile => new StatusTile(ha, {label: sentence(page), page, ...config})

export const key = (model: ControlModel, label: string, color: string, binding: Binding, icon?: ActionTileConfig['icon']): Tile =>
    new ActionTile(model, {label, color, binding, icon})
