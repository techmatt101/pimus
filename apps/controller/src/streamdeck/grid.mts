// Deck key indices: 0-3 along the top row, 4-7 along the bottom.

import type {Dial} from './dial.mjs'
import type {TouchStrip} from './strip.mjs'
import type {Screen} from './screens/screen.mjs'
import type {Tile} from './tile.mjs'

export type PageRow = [Tile | null, Tile | null, Tile | null, Tile | null]

export type PageGrid = [PageRow, PageRow]

export function tileAt(grid: PageGrid, index: number): Tile | undefined {
    const row = grid[Math.floor(index / 4)]
    return row?.[index % 4] ?? undefined
}

export interface StreamDeckPage {
    name: string
    grid: PageGrid
    /** Keep this page selected when the panel dims or sleeps. */
    retainOnStandby?: boolean
    /** What each knob controls while the page is open, by physical dial; null leaves a knob as it is. The first page is home, and every other page is a folder. */
    controls?: readonly (Dial | null)[]
    stage?: Screen
}

export interface StreamDeckLayout {
    pages: StreamDeckPage[]
    dials: Dial[]
    strip: TouchStrip
}
