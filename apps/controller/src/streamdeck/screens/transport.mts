import {isShuffled} from '../../actions/catalog.mjs'
import {type Binding, playerBinding} from '../bindings.mjs'
import type {PlayerChoice} from '../player-choice.mjs'
import {drawIcon, type Surface} from '../surface.mjs'
import {DIAL_ZONE_WIDTH} from './screen.mjs'
import type {IconName} from '../icon-set.mjs'
import type {HomeAssistantService} from '../../types.mjs'

// The transport sits over the first dial, which is the media dial.
export const TRANSPORT_WIDTH = DIAL_ZONE_WIDTH
const BUTTON_ZONE = TRANSPORT_WIDTH / 2
const PLAY_CENTER = BUTTON_ZONE / 2
const SHUFFLE_CENTER = BUTTON_ZONE * 1.5
const BUTTON_ICON = 44
const BUTTON_Y = 44
const ZONE_DIVIDER = '#1c262d'

// The strip only reports a tap once the finger lifts, so a fading flash stands
// in for a pressed state.
const FLASH_MILLISECONDS = 200
export const FLASH_FRAME_MILLISECONDS = 30
const FLASH_PEAK = 0.24
const PRESSED_ICON = '#ffffff'
const LIT = '#26c6da'
const UNLIT = '#78909c'

type Button = 'play' | 'shuffle'

/** Play/pause and shuffle over the media dial, shared by every face that leaves that zone to it. */
export class Transport {
    readonly #ha: HomeAssistantService
    readonly #clock: () => number
    readonly #player: PlayerChoice
    readonly #playPause: Binding
    readonly #shuffle: Binding
    #pressed: Button | null = null
    #pressedAt = 0

    constructor(ha: HomeAssistantService, clock: () => number, player: PlayerChoice) {
        this.#ha = ha
        this.#clock = clock
        this.#player = player
        this.#playPause = playerBinding(ha, 'media_play_pause', player)
        this.#shuffle = playerBinding(ha, 'media_shuffle', player)
    }

    /** The tap's thunk inside the zone, or undefined for a tap outside it. */
    pressAt(x: number, invalidate: () => void): (() => unknown) | undefined {
        if (x < BUTTON_ZONE) return this.#press('play', this.#playPause, invalidate)
        if (x < TRANSPORT_WIDTH) return this.#press('shuffle', this.#shuffle, invalidate)
        return undefined
    }

    flashing(): boolean {
        return this.#flash() > 0
    }

    forget(): void {
        this.#pressed = null
    }

    draw(surface: Surface): void {
        const player = this.#ha.entity(this.#player.entity)
        const playing = player?.state === 'playing'
        const shuffled = this.#ha.connected && isShuffled(this.#ha, this.#player.entity)
        this.#drawButton(surface, PLAY_CENTER, playing ? 'pause' : 'play', playing ? LIT : UNLIT, this.#pressed === 'play')
        this.#drawButton(surface, SHUFFLE_CENTER, 'shuffle', shuffled ? LIT : UNLIT, this.#pressed === 'shuffle')
        surface.ctx.fillStyle = ZONE_DIVIDER
        surface.ctx.fillRect(TRANSPORT_WIDTH, 0, 1, surface.height)
    }

    #press(button: Button, binding: Binding, invalidate: () => void): () => unknown {
        this.#pressed = button
        this.#pressedAt = this.#clock()
        invalidate()
        return () => binding.run()
    }

    #flash(): number {
        const elapsed = this.#clock() - this.#pressedAt
        if (this.#pressed === null || elapsed >= FLASH_MILLISECONDS) return 0
        return 1 - elapsed / FLASH_MILLISECONDS
    }

    #drawButton(surface: Surface, center: number, icon: IconName, color: string, pressed: boolean): void {
        const flash = pressed ? this.#flash() : 0
        if (flash > 0) {
            const {ctx} = surface
            ctx.save()
            ctx.globalAlpha = flash * FLASH_PEAK
            ctx.fillStyle = '#ffffff'
            ctx.beginPath()
            ctx.roundRect(center - BUTTON_ZONE / 2 + 10, BUTTON_Y - 34, BUTTON_ZONE - 20, 68, 14)
            ctx.fill()
            ctx.restore()
        }
        drawIcon(surface, icon, {x: center, y: BUTTON_Y, size: BUTTON_ICON, color: flash > 0 ? PRESSED_ICON : color})
    }
}
