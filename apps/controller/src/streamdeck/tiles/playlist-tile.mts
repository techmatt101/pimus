import type {Artwork} from '../artwork.mjs'
import {trackBinding} from '../bindings.mjs'
import type {FavouritePlaylists} from '../favourite-playlists.mjs'
import type {PlayerChoice} from '../player-choice.mjs'
import type {TrackChange} from '../track-change.mjs'
import {drawActiveGlow, drawCaption, drawLabelFace, FACE_CENTER, type Tile, type TileHost} from '../tile.mjs'
import {drawCover, drawIcon, type Surface} from '../surface.mjs'
import type {LibraryItem} from '../../home-assistant/music-library.mjs'
import type {HomeAssistantService} from '../../types.mjs'

export interface PlaylistTileConfig {
    player: PlayerChoice
    tracks: TrackChange
    playlists: FavouritePlaylists
    artwork: Artwork
    slot: number
}

const PLAYING_COLOR = '#00695c'
const RESTING_COLOR = '#0d2622'
const UNKNOWN_COLOR = '#1a1a1a'
const UNKNOWN_ICON = '#424242'
const PLAYING_GLOW = '#4db6ac'

export class PlaylistTile implements Tile {
    readonly #ha: HomeAssistantService
    readonly #config: PlaylistTileConfig
    #unwatch: Array<() => void> = []
    #host: TileHost | null = null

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
        this.#host = host
        const repaint = () => host.invalidate()
        this.#unwatch = [
            this.#ha.watch(this.#config.player.entities, repaint),
            this.#config.playlists.watch(repaint),
        ]
    }

    unmount(): void {
        for (const unwatch of this.#unwatch) unwatch()
        this.#unwatch = []
        this.#host = null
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
        const cover = this.#config.artwork.get(playlist.image, () => this.#host?.invalidate())
        if (cover) {
            drawCover(surface, cover, 0, 0, surface.width, surface.height)
            drawCaption(surface, playlist.name)
            if (playing) drawActiveGlow(surface, PLAYING_GLOW)
            return
        }
        drawLabelFace(surface, playing ? PLAYING_COLOR : RESTING_COLOR, playlist.name)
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
