import {playerBinding} from '../bindings.mjs'
import type {Dial} from '../dial.mjs'
import type {ControllerServices} from '../layout.mjs'
import type {PlayerChoice} from '../player-choice.mjs'
import type {TrackChange} from '../track-change.mjs'
import {PlayerTile} from '../tiles/player-tile.mjs'
import {PlaylistTile} from '../tiles/playlist-tile.mjs'
import {back, type Feature, folder, key, row} from './feature.mjs'

export function music(
    {ha, model, house}: Pick<ControllerServices, 'ha' | 'model' | 'house'>,
    player: PlayerChoice,
    tracks: TrackChange,
    media: Dial,
): Feature {
    return {
        key: folder(ha, 'MUSIC', {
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
        }),
        pages: [{
            name: 'MUSIC',
            grid: [
                row(back(), ...(house.playlists ?? []).map(({label, ...media}) => new PlaylistTile(ha, {player, tracks, label, media}))),
                row(player.options.length > 1 ? new PlayerTile(player) : null, key(model, 'CLEAR', '#4e342e', playerBinding(ha, 'media_clear', player), 'clearQueue')),
            ],
            controls: [media],
        }],
    }
}
