import {Artwork} from '../artwork.mjs'
import {playerBinding} from '../bindings.mjs'
import type {Dial} from '../dial.mjs'
import {FavouritePlaylists} from '../favourite-playlists.mjs'
import type {ControllerServices} from '../layout.mjs'
import type {PlayerChoice} from '../player-choice.mjs'
import type {TrackChange} from '../track-change.mjs'
import {MusicTile} from '../tiles/music-tile.mjs'
import {PlayerTile} from '../tiles/player-tile.mjs'
import {PlaylistTile} from '../tiles/playlist-tile.mjs'
import {back, type Feature, folder, key, row} from './feature.mjs'

const PLAYLIST_KEYS = 4

export function music(
    {ha, model}: Pick<ControllerServices, 'ha' | 'model'>,
    player: PlayerChoice,
    tracks: TrackChange,
    media: Dial,
): Feature {
    const playlists = new FavouritePlaylists(ha, PLAYLIST_KEYS)
    const artwork = new Artwork()
    const plain = folder(ha, 'MUSIC', {
        icon: 'note',
        color: '#00695c',
        entities: player.entities,
        status: () => {
            const playing = ha.entity(player.entity)
            if (!playing) return {detail: '?'}
            const title = playing.attributes.media_title
            const track = typeof title === 'string' ? title.trim() : ''
            if (playing.state === 'playing') return {detail: track || 'Playing', tone: 'active'}
            if (playing.state === 'paused') return {detail: 'Paused'}
            return {detail: 'Stopped', tone: 'off'}
        },
    })
    return {
        key: new MusicTile(ha, {label: 'Music', player, artwork, plain}),
        pages: [{
            name: 'MUSIC',
            grid: [
                row(back(), player.options.length > 1 ? new PlayerTile(player) : null, key(model, 'Clear', '#4e342e', playerBinding(ha, 'media_clear', player), 'clearQueue')),
                row(...Array.from({length: PLAYLIST_KEYS}, (_, slot) => new PlaylistTile(ha, {player, tracks, playlists, artwork, slot}))),
            ],
            controls: [media],
        }],
    }
}
