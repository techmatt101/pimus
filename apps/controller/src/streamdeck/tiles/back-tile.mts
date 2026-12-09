import {drawIcon, type Surface} from '../surface.mjs'
import {drawLabelFace, FACE_CENTER, type Tile, type TileHost} from '../tile.mjs'

const COLOR = '#1c2429'
const ICON_COLOR = '#b0bec5'

export class BackTile implements Tile {
    #host: TileHost | null = null

    constructor(private readonly page: string, private readonly intercept?: () => boolean, private readonly label = page) {}

    press(): void {
        if (this.#host && !this.intercept?.()) this.#host.openPage(this.page)
    }

    mount(host: TileHost): void {
        this.#host = host
    }

    unmount(): void {
        this.#host = null
    }

    draw(surface: Surface): void {
        drawLabelFace(surface, COLOR, this.label)
        drawIcon(surface, 'back', {x: surface.width / 2, y: FACE_CENTER, size: 54, color: ICON_COLOR})
    }
}
