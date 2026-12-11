import type {Artwork} from '../artwork.mjs'
import type {PlayerChoice} from '../player-choice.mjs'
import {drawCover, drawIcon, type Surface} from '../surface.mjs'
import {drawCaption, drawFolderMarker, FACE_CENTER, type Tile, type TileHost} from '../tile.mjs'
import type {HomeAssistantService} from '../../types.mjs'

export interface MusicTileConfig {
    label: string
    player: PlayerChoice
    artwork: Artwork
    /** The face drawn, and the key's behaviour, whenever there is no cover to show. */
    plain: Tile
}

const PAUSED_SHADE = 'rgba(0,0,0,0.55)'

/** The music folder key: the playing track's cover while there is one, and the plain folder face otherwise. */
export class MusicTile implements Tile {
    readonly #ha: HomeAssistantService
    readonly #config: MusicTileConfig
    #host: TileHost | null = null

    constructor(ha: HomeAssistantService, config: MusicTileConfig) {
        this.#ha = ha
        this.#config = config
    }

    press(): void {
        this.#config.plain.press()
    }

    mount(host: TileHost): void {
        this.#host = host
        this.#config.plain.mount?.(host)
    }

    unmount(): void {
        this.#config.plain.unmount?.()
        this.#host = null
    }

    draw(surface: Surface, deltaTime: number): void {
        const player = this.#ha.entity(this.#config.player.entity)
        const state = player?.state
        const picture = player?.attributes.entity_picture
        const cover = state === 'playing' || state === 'paused'
            ? this.#config.artwork.get(typeof picture === 'string' ? picture : undefined, () => this.#host?.invalidate())
            : undefined
        if (!cover) {
            this.#config.plain.draw(surface, deltaTime)
            return
        }
        drawCover(surface, cover, 0, 0, surface.width, surface.height)
        if (state === 'paused') {
            surface.fill(PAUSED_SHADE)
            drawIcon(surface, 'pause', {x: surface.width / 2, y: FACE_CENTER, size: 44, color: '#ffffff'})
        }
        drawCaption(surface, this.#config.label)
        drawFolderMarker(surface)
    }
}
