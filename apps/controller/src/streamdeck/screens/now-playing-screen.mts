import {repeatMode, requireEntity} from '../../actions/catalog.mjs'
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
} from './screen.mjs'
import type {IconName} from '../icon-set.mjs'
import type {HomeAssistantEntity, HomeAssistantService} from '../../types.mjs'

const TITLE_SIZES = [56, 46, 36]
const SECONDARY_SIZE = 24
const POSITION_FRAME_MILLISECONDS = 1000

const BUTTON_ICON = 44
const BUTTON_Y = 44
const BUTTON_ZONE = 96
const PLAY_ZONE_RIGHT = BUTTON_ZONE
const PLAY_CENTER = BUTTON_ZONE / 2

const TEXT_LEFT = PLAY_ZONE_RIGHT + 16
const TEXT_AVAILABLE = STAGE_WIDTH - 24 - TEXT_LEFT

const CONTROLS = ['back', 'shuffle', 'repeat'] as const
const CONTROLS_LEFT = PLAY_ZONE_RIGHT
const CONTROLS_SLOT = (STAGE_WIDTH - CONTROLS_LEFT) / CONTROLS.length
const CONTROLS_MILLISECONDS = 5000

// The strip only reports a tap once the finger lifts, so a fading flash stands
// in for a pressed state.
const FLASH_MILLISECONDS = 200
const FLASH_FRAME_MILLISECONDS = 30
const FLASH_PEAK = 0.24
const PRESSED_ICON = '#ffffff'
type Button = 'play' | (typeof CONTROLS)[number]

const BACKDROP = '#000000'

const PLAYING_TITLE = '#ffffff'
const PAUSED_TITLE = '#78909c'
const SECONDARY = '#80deea'
const PLAY_ON = '#26c6da'
const PLAY_OFF = '#78909c'
const TOGGLE_ON = '#80deea'
const TOGGLE_OFF = '#37474f'
const BACK_COLOR = '#b0bec5'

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
    readonly #controls: {shuffle: Binding; repeat: Binding}
    #host: ScreenHost | null = null
    #unwatch: (() => void) | null = null
    #phase = 0
    #pressed: Button | null = null
    #pressedAt = 0
    #controlsShownAt: number | null = null

    constructor(ha: HomeAssistantService, clock: () => number, {player}: NowPlayingOptions) {
        this.#ha = ha
        this.#clock = clock
        this.#player = requireEntity(player, 'now playing screen')
        this.#playPause = haBinding(ha, 'media_play_pause', this.#player)
        this.#controls = {
            shuffle: haBinding(ha, 'media_shuffle', this.#player),
            repeat: haBinding(ha, 'media_repeat', this.#player),
        }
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
        this.#controlsShownAt = null
        this.#pressed = null
    }

    animationMilliseconds(): number | undefined {
        const player = this.#ha.entity(this.#player)
        const frames: number[] = []
        if (this.#flashing()) frames.push(FLASH_FRAME_MILLISECONDS)
        const controlsLeft = this.#controlsRemaining()
        if (controlsLeft > 0) frames.push(controlsLeft)
        else {
            const {title} = nowPlayingLines(player, this.#ha.connected)
            if (overflows(title, fittingSize(title, TITLE_SIZES, TEXT_AVAILABLE), TEXT_AVAILABLE)) {
                frames.push(SCROLL_FRAME_MILLISECONDS)
            }
        }
        // Music Assistant reports a track's position once and then goes quiet, so
        // the bar needs its own tick to creep forward.
        if (player?.state === 'playing' && hasPosition(player)) frames.push(POSITION_FRAME_MILLISECONDS)
        return frames.length ? Math.min(...frames) : undefined
    }

    pressAt(x: number): (() => unknown) | undefined {
        if (x < PLAY_ZONE_RIGHT) return this.#press('play', this.#playPause)
        if (!this.#controlsShown()) {
            this.#controlsShownAt = this.#clock()
            this.#host?.invalidate()
            return () => {}
        }
        const slot = Math.min(CONTROLS.length - 1, Math.max(0, Math.floor((x - CONTROLS_LEFT) / CONTROLS_SLOT)))
        const button = CONTROLS[slot] as (typeof CONTROLS)[number]
        if (button === 'back') {
            this.#controlsShownAt = null
            this.#host?.invalidate()
            return () => {}
        }
        this.#controlsShownAt = this.#clock()
        return this.#press(button, this.#controls[button])
    }

    #press(button: Button, binding: Binding): () => unknown {
        this.#pressed = button
        this.#pressedAt = this.#clock()
        this.#host?.invalidate()
        return () => binding.run()
    }

    #controlsRemaining(): number {
        if (this.#controlsShownAt === null) return 0
        return Math.max(0, CONTROLS_MILLISECONDS - (this.#clock() - this.#controlsShownAt))
    }

    #controlsShown(): boolean {
        return this.#controlsRemaining() > 0
    }

    #flash(): number {
        const elapsed = this.#clock() - this.#pressedAt
        if (this.#pressed === null || elapsed >= FLASH_MILLISECONDS) return 0
        return 1 - elapsed / FLASH_MILLISECONDS
    }

    #flashing(): boolean {
        return this.#flash() > 0
    }

    draw(surface: Surface, deltaTime: number): void {
        const now = this.#clock()
        this.#phase += deltaTime
        const player = this.#ha.entity(this.#player)
        const playing = player?.state === 'playing'
        surface.fill(BACKDROP)

        if (this.#controlsShown()) this.#drawControls(surface, player)
        else this.#drawTrack(surface, player, playing)

        const play = (playing ? 'pause' : 'play') as IconName
        this.#drawButton(surface, PLAY_CENTER, BUTTON_ZONE, play, playing ? PLAY_ON : PLAY_OFF, this.#pressed === 'play')

        const duration = numericAttribute(player, 'media_duration')
        const elapsed = mediaElapsedSeconds(player, now)
        if (hasPosition(player) && duration && elapsed !== undefined) {
            drawStripBar(surface, elapsed / duration, {color: playing ? '#26c6da' : '#37474f'})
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

    #drawControls(surface: Surface, player: HomeAssistantEntity | undefined): void {
        const repeat = this.#ha.connected ? repeatMode(this.#ha, this.#player) : 'off'
        const face: Record<(typeof CONTROLS)[number], { icon: IconName; color: string }> = {
            shuffle: {icon: 'shuffle', color: player?.attributes.shuffle ? TOGGLE_ON : TOGGLE_OFF},
            repeat: {icon: repeat === 'one' ? 'repeatOne' : 'repeat', color: repeat === 'off' ? TOGGLE_OFF : TOGGLE_ON},
            back: {icon: 'previous', color: BACK_COLOR},
        }
        CONTROLS.forEach((button, slot) => {
            const {icon, color} = face[button]
            this.#drawButton(surface, CONTROLS_LEFT + CONTROLS_SLOT * (slot + 0.5), CONTROLS_SLOT, icon, color, this.#pressed === button)
        })
    }

    #drawButton(surface: Surface, center: number, zoneWidth: number, icon: IconName, color: string, pressed: boolean): void {
        const flash = pressed ? this.#flash() : 0
        if (flash > 0) {
            const {ctx} = surface
            ctx.save()
            ctx.globalAlpha = flash * FLASH_PEAK
            ctx.fillStyle = '#ffffff'
            ctx.beginPath()
            ctx.roundRect(center - zoneWidth / 2 + 10, BUTTON_Y - 34, zoneWidth - 20, 68, 14)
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
