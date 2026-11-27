import {isShuffled, requireEntity} from '../../actions/catalog.mjs'
import {type Binding, haBinding} from '../bindings.mjs'
import {mediaElapsedSeconds, numericAttribute} from '../../home-assistant/entity.mjs'
import {drawIcon, fittingSize, REGULAR, type Surface} from '../surface.mjs'
import {
    drawStripBar,
    drawStripLine,
    overflows,
    type Screen,
    type ScreenHost,
    SCROLL_FRAME_MILLISECONDS,
    STAGE_WIDTH,
    DIAL_ZONE_WIDTH,
} from './screen.mjs'
import type {IconName} from '../icon-set.mjs'
import type {HomeAssistantEntity, HomeAssistantService} from '../../types.mjs'

const TITLE_SIZES = [56, 46, 36]
const SECONDARY_SIZE = 24
const POSITION_FRAME_MILLISECONDS = 1000

const BUTTON_ICON = 44
const BUTTON_Y = 44
// The transport sits over the first dial, which is the media dial.
const TRANSPORT_WIDTH = DIAL_ZONE_WIDTH
const BUTTON_ZONE = TRANSPORT_WIDTH / 2
const PLAY_CENTER = BUTTON_ZONE / 2
const SHUFFLE_CENTER = BUTTON_ZONE * 1.5
const DIVIDER = '#1c262d'

const TEXT_LEFT = TRANSPORT_WIDTH + 16
const TEXT_AVAILABLE = STAGE_WIDTH - 24 - TEXT_LEFT

// The strip only reports a tap once the finger lifts, so a fading flash stands
// in for a pressed state.
const FLASH_MILLISECONDS = 200
const FLASH_FRAME_MILLISECONDS = 30
const FLASH_PEAK = 0.24
const PRESSED_ICON = '#ffffff'
type Button = 'play' | 'shuffle'

const BACKDROP = '#000000'

const PLAYING_TITLE = '#ffffff'
const PAUSED_TITLE = '#78909c'
const SECONDARY = '#80deea'
const LIT = '#26c6da'
const UNLIT = '#78909c'

export interface NowPlayingOptions {
    player: string
}

export function nowPlayingLines(
    player: HomeAssistantEntity | undefined,
    connected: boolean,
): { title: string; secondary: string; idle: boolean } {
    if (!connected || !player) return {title: 'NO MEDIA INFO', secondary: '', idle: true}

    const title = text(player.attributes.media_title)
    if (!title) return {title: 'NOTHING PLAYING', secondary: '', idle: true}

    const artist = text(player.attributes.media_artist) || text(player.attributes.media_album_artist)
    const album = text(player.attributes.media_album_name)
    return {title, secondary: [artist, album].filter(Boolean).join(' - '), idle: false}
}

export function hasMedia(ha: HomeAssistantService, player: string): boolean {
    return !nowPlayingLines(ha.entity(player), ha.connected).idle
}

export class NowPlayingScreen implements Screen {
    readonly #ha: HomeAssistantService
    readonly #clock: () => number
    readonly #player: string
    readonly #playPause: Binding
    readonly #shuffle: Binding
    #host: ScreenHost | null = null
    #unwatch: (() => void) | null = null
    #phase = 0
    #pressed: Button | null = null
    #pressedAt = 0

    constructor(ha: HomeAssistantService, clock: () => number, {player}: NowPlayingOptions) {
        this.#ha = ha
        this.#clock = clock
        this.#player = requireEntity(player, 'now playing screen')
        this.#playPause = haBinding(ha, 'media_play_pause', this.#player)
        this.#shuffle = haBinding(ha, 'media_shuffle', this.#player)
    }

    mount(host: ScreenHost): void {
        this.#host = host
        this.#unwatch = this.#ha.watch([this.#player], () => host.invalidate())
    }

    applies(): boolean {
        return hasMedia(this.#ha, this.#player)
    }

    unmount(): void {
        this.#unwatch?.()
        this.#unwatch = null
        this.#host = null
        this.#pressed = null
    }

    animationMilliseconds(): number | undefined {
        const player = this.#ha.entity(this.#player)
        const frames: number[] = []
        if (this.#flash() > 0) frames.push(FLASH_FRAME_MILLISECONDS)
        const {title} = nowPlayingLines(player, this.#ha.connected)
        if (overflows(title, fittingSize(title, TITLE_SIZES, TEXT_AVAILABLE), TEXT_AVAILABLE)) {
            frames.push(SCROLL_FRAME_MILLISECONDS)
        }
        // Music Assistant reports a track's position once and then goes quiet, so
        // the bar needs its own tick to creep forward.
        if (player?.state === 'playing' && hasPosition(player)) frames.push(POSITION_FRAME_MILLISECONDS)
        return frames.length ? Math.min(...frames) : undefined
    }

    pressAt(x: number): (() => unknown) | undefined {
        if (x < BUTTON_ZONE) return this.#press('play', this.#playPause)
        if (x < TRANSPORT_WIDTH) return this.#press('shuffle', this.#shuffle)
        return undefined
    }

    #press(button: Button, binding: Binding): () => unknown {
        this.#pressed = button
        this.#pressedAt = this.#clock()
        this.#host?.invalidate()
        return () => binding.run()
    }

    #flash(): number {
        const elapsed = this.#clock() - this.#pressedAt
        if (this.#pressed === null || elapsed >= FLASH_MILLISECONDS) return 0
        return 1 - elapsed / FLASH_MILLISECONDS
    }

    draw(surface: Surface, deltaTime: number): void {
        const now = this.#clock()
        this.#phase += deltaTime
        const player = this.#ha.entity(this.#player)
        const playing = player?.state === 'playing'
        surface.fill(BACKDROP)

        this.#drawTrack(surface, player, playing)

        const shuffled = this.#ha.connected && isShuffled(this.#ha, this.#player)
        this.#drawButton(surface, PLAY_CENTER, playing ? 'pause' : 'play', playing ? LIT : UNLIT, this.#pressed === 'play')
        this.#drawButton(surface, SHUFFLE_CENTER, 'shuffle', shuffled ? LIT : UNLIT, this.#pressed === 'shuffle')
        surface.ctx.fillStyle = DIVIDER
        surface.ctx.fillRect(TRANSPORT_WIDTH, 0, 1, surface.height)

        const duration = numericAttribute(player, 'media_duration')
        const elapsed = mediaElapsedSeconds(player, now)
        if (hasPosition(player) && duration && elapsed !== undefined) {
            drawStripBar(surface, elapsed / duration, {color: playing ? LIT : '#37474f'})
        }
    }

    #drawTrack(surface: Surface, player: HomeAssistantEntity | undefined, playing: boolean): void {
        const {title, secondary} = nowPlayingLines(player, this.#ha.connected)
        drawStripLine(surface, title, {
            centerY: secondary ? 36 : 46,
            size: fittingSize(title, TITLE_SIZES, TEXT_AVAILABLE),
            color: playing ? PLAYING_TITLE : PAUSED_TITLE,
            left: TEXT_LEFT,
            width: TEXT_AVAILABLE,
            phase: this.#phase,
        })
        if (secondary) {
            drawStripLine(surface, secondary, {
                centerY: 74,
                size: SECONDARY_SIZE,
                color: SECONDARY,
                weight: REGULAR,
                left: TEXT_LEFT,
                width: TEXT_AVAILABLE,
                phase: this.#phase,
            })
        }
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

function hasPosition(player: HomeAssistantEntity | undefined): boolean {
    const duration = numericAttribute(player, 'media_duration')
    return duration !== undefined && duration > 0 && numericAttribute(player, 'media_position') !== undefined
}

function text(value: unknown): string {
    return typeof value === 'string' ? value.trim() : ''
}
