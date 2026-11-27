import {drawIcon, type Surface} from '../surface.mjs'
import {drawLabelFace, FACE_CENTER, type Tile, type TileHost} from '../tile.mjs'

const COLOR = '#1c2429'
const ICON_COLOR = '#b0bec5'

export class BackTile implements Tile {
    readonly #page: string
    #host: TileHost | null = null

    constructor(page: string) {
        this.#page = page
    }

    press(): void {
        this.#host?.openPage(this.#page)
    }

    mount(host: TileHost): void {
        this.#host = host
    }

    unmount(): void {
        this.#host = null
    }

    draw(surface: Surface): void {
        drawLabelFace(surface, COLOR, this.#page)
        drawIcon(surface, 'back', {x: surface.width / 2, y: FACE_CENTER, size: 54, color: ICON_COLOR})
    }
}
