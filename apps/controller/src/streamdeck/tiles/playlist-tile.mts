import {requireEntity} from '../../actions/catalog.mjs'
import {type Binding, haBinding} from '../bindings.mjs'
import {drawLabelFace, FACE_CENTER, type Tile, type TileHost} from '../tile.mjs'
import {drawIcon, type Surface} from '../surface.mjs'
import type {HomeAssistantService} from '../../types.mjs'

export interface PlaylistTileConfig {
    player: string
    label: string
    /** Service data for `media_player.play_media`. */
    media: {
        media_content_id: string
        media_content_type: string
        [option: string]: unknown
    }
}

const PLAYING_COLOR = '#00695c'
const RESTING_COLOR = '#0d2622'

export class PlaylistTile implements Tile {
    readonly #ha: HomeAssistantService
    readonly #player: string
    readonly #config: PlaylistTileConfig
    readonly #play: Binding
    #unwatch: (() => void) | null = null

    constructor(ha: HomeAssistantService, config: PlaylistTileConfig) {
        this.#ha = ha
        this.#config = config
        this.#player = requireEntity(config.player, `${config.label} playlist tile`)
        this.#play = haBinding(ha, 'play_media', this.#player, {...config.media})
    }

    press(): void {
        this.#play.run()
    }

    mount(host: TileHost): void {
        this.#unwatch = this.#ha.watch([this.#player], () => host.invalidate())
    }

    unmount(): void {
        this.#unwatch?.()
        this.#unwatch = null
    }

    draw(surface: Surface): void {
        const playing = this.#playing()
        drawLabelFace(surface, playing ? PLAYING_COLOR : RESTING_COLOR, this.#config.label)
        drawIcon(surface, 'playlist', {
            x: surface.width / 2,
            y: FACE_CENTER,
            size: 54,
            color: playing ? '#ffffff' : '#4db6ac',
        })
    }

    // Lights only when the integration reports media_content_id back.
    #playing(): boolean {
        const player = this.#ha.entity(this.#player)
        return player?.state === 'playing' && player.attributes['media_content_id'] === this.#config.media.media_content_id
    }
}
