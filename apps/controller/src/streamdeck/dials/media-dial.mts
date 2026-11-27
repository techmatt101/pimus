// Transport goes to the Music Assistant player, not LVA: LVA's media player is
// the satellite's announcement player, with no queue and no bearing on the music.

import {playerBinding} from '../bindings.mjs'
import type {PlayerChoice} from '../player-choice.mjs'
import type {Dial} from '../dial.mjs'
import type {HomeAssistantService} from '../../types.mjs'

export interface MediaDialConfig {
    player: PlayerChoice
    label?: string
}

export class MediaDial implements Dial {
    readonly label: string
    readonly left: () => unknown
    readonly right: () => unknown
    readonly press: () => unknown
    readonly #ha: HomeAssistantService
    readonly #player: PlayerChoice

    constructor(ha: HomeAssistantService, {player, label = 'MEDIA'}: MediaDialConfig) {
        this.#ha = ha
        this.#player = player
        this.label = label
        this.left = playerBinding(ha, 'media_previous', player).run
        this.right = playerBinding(ha, 'media_next', player).run
        this.press = playerBinding(ha, 'media_play_pause', player).run
    }

    detail(): string {
        const state = this.#ha.entity(this.#player.entity)?.state
        if (state === undefined) return '?'
        return state === 'playing' ? 'PLAYING' : state === 'paused' ? 'PAUSED' : 'STOPPED'
    }
}
