import {drawIcon, drawText, fittingSize, type Surface} from '../surface.mjs'
import {drawBackground, drawCaption, type Tile} from '../tile.mjs'
import type {PlayerChoice} from '../player-choice.mjs'

const COLOR = '#1e3a4d'
const CAPTION = 'PLAY ON'

/** Shows which player the music controls act on; a press switches to the next. */
export class PlayerTile implements Tile {
    readonly #choice: PlayerChoice

    constructor(choice: PlayerChoice) {
        this.#choice = choice
    }

    press(): void {
        this.#choice.next()
    }

    draw(surface: Surface): void {
        const {label, icon} = this.#choice.current
        const x = surface.width / 2
        drawBackground(surface, COLOR)
        drawIcon(surface, icon, {x, y: 26, size: 34, color: '#b3e5fc'})
        drawText(surface, label, {x, y: 64, size: fittingSize(label, [30, 26, 22], 112)})
        drawCaption(surface, CAPTION)
    }
}
