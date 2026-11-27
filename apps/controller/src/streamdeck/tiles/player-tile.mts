import type {Surface} from '../surface.mjs'
import {drawReadingFace, type Tile} from '../tile.mjs'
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
        drawReadingFace(surface, {background: COLOR, icon, iconColor: '#b3e5fc', reading: label, caption: CAPTION})
    }
}
