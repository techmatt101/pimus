import {trackBinding} from '../bindings.mjs'
import type {FavouritePlaylists} from '../favourite-playlists.mjs'
import type {PlayerChoice} from '../player-choice.mjs'
import type {TrackChange} from '../track-change.mjs'
import {drawLabelFace, FACE_CENTER, type Tile, type TileHost} from '../tile.mjs'
import {drawIcon, type Surface} from '../surface.mjs'
import type {LibraryItem} from '../../home-assistant/music-library.mjs'
import type {HomeAssistantService} from '../../types.mjs'

export interface PlaylistTileConfig {
    player: PlayerChoice
    tracks: TrackChange
    playlists: FavouritePlaylists
    slot: number
}

const PLAYING_COLOR = '#00695c'
const RESTING_COLOR = '#0d2622'
const UNKNOWN_COLOR = '#1a1a1a'
const UNKNOWN_ICON = '#424242'

export class PlaylistTile implements Tile {
    readonly #ha: HomeAssistantService
    readonly #config: PlaylistTileConfig
    #unwatch: Array<() => void> = []

    constructor(ha: HomeAssistantService, config: PlaylistTileConfig) {
        this.#ha = ha
        this.#config = config
    }

    press(): void {
        const playlist = this.#playlist()
        if (!playlist) return
        const {player, tracks} = this.#config
        void trackBinding(this.#ha, 'play_media', player, tracks, {
            media_content_id: playlist.uri,
            media_content_type: playlist.mediaType,
        }).run()
    }

    mount(host: TileHost): void {
        const repaint = () => host.invalidate()
        this.#unwatch = [
            this.#ha.watch(this.#config.player.entities, repaint),
            this.#config.playlists.watch(repaint),
        ]
    }

    unmount(): void {
        for (const unwatch of this.#unwatch) unwatch()
        this.#unwatch = []
    }

    draw(surface: Surface): void {
        const playlist = this.#playlist()
        if (playlist === null) return
        if (playlist === undefined) {
            drawLabelFace(surface, UNKNOWN_COLOR, '?')
            this.#drawIcon(surface, UNKNOWN_ICON)
            return
        }
        const playing = this.#playing(playlist)
        drawLabelFace(surface, playing ? PLAYING_COLOR : RESTING_COLOR, playlist.name.toUpperCase())
        this.#drawIcon(surface, playing ? '#ffffff' : '#4db6ac')
    }

    #playlist(): LibraryItem | null | undefined {
        return this.#config.playlists.at(this.#config.slot)
    }

    #drawIcon(surface: Surface, color: string): void {
        drawIcon(surface, 'playlist', {x: surface.width / 2, y: FACE_CENTER, size: 54, color})
    }

    // Lights only when the integration reports media_content_id back.
    #playing(playlist: LibraryItem): boolean {
        const player = this.#ha.entity(this.#config.player.entity)
        return player?.state === 'playing' && player.attributes['media_content_id'] === playlist.uri
    }
}
