import {mediaElapsedSeconds, numericAttribute} from '../../home-assistant/entity.mjs'
import {drawSpinner, fittingSize, REGULAR, type Surface} from '../surface.mjs'
import {
    drawStripBar,
    drawStripLine,
    overflows,
    type Screen,
    type ScreenHost,
    SCROLL_FRAME_MILLISECONDS,
    STAGE_WIDTH,
} from './screen.mjs'
import {FLASH_FRAME_MILLISECONDS, Transport, TRANSPORT_WIDTH} from './transport.mjs'
import type {Dial} from '../dial.mjs'
import type {PlayerChoice} from '../player-choice.mjs'
import type {TrackChange} from '../track-change.mjs'
import type {HomeAssistantEntity, HomeAssistantService} from '../../types.mjs'

const TITLE_SIZES = [56, 46, 36]
const SECONDARY_SIZE = 24
const POSITION_FRAME_MILLISECONDS = 1000
const LOADING_FRAME_MILLISECONDS = 80
const LOADING_SIZE = 36
const LOADING_SPINNER_RADIUS = 13

const TEXT_LEFT = TRANSPORT_WIDTH + 16
const TEXT_AVAILABLE = STAGE_WIDTH - 24 - TEXT_LEFT

const BACKDROP = '#000000'

const PLAYING_TITLE = '#ffffff'
const PAUSED_TITLE = '#78909c'
const SECONDARY = '#80deea'
const PLAYING_BAR = '#26c6da'

export interface NowPlayingOptions {
    player: PlayerChoice
    tracks: TrackChange
    /** The knob control this face puts over the first dial while it shows. */
    media: Dial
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
    readonly #player: PlayerChoice
    readonly #tracks: TrackChange
    readonly #transport: Transport
    readonly #media: Dial
    #host: ScreenHost | null = null
    #unwatch: (() => void) | null = null
    #phase = 0

    constructor(ha: HomeAssistantService, clock: () => number, {player, tracks, media}: NowPlayingOptions) {
        this.#ha = ha
        this.#clock = clock
        this.#player = player
        this.#tracks = tracks
        this.#transport = new Transport(ha, clock, this.#player)
        this.#media = media
    }

    controls(): readonly Dial[] {
        return [this.#media]
    }

    mount(host: ScreenHost): void {
        this.#host = host
        this.#unwatch = this.#ha.watch(this.#player.entities, () => host.invalidate())
    }

    applies(): boolean {
        return hasMedia(this.#ha, this.#player.entity) || this.#loading()
    }

    unmount(): void {
        this.#unwatch?.()
        this.#unwatch = null
        this.#host = null
        this.#transport.forget()
    }

    animationMilliseconds(): number | undefined {
        const player = this.#ha.entity(this.#player.entity)
        const frames: number[] = []
        if (this.#transport.flashing()) frames.push(FLASH_FRAME_MILLISECONDS)
        if (this.#loading()) return Math.min(LOADING_FRAME_MILLISECONDS, ...frames)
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
        return this.#transport.pressAt(x, () => this.#host?.invalidate())
    }

    draw(surface: Surface, deltaTime: number): void {
        const now = this.#clock()
        this.#phase += deltaTime
        const player = this.#ha.entity(this.#player.entity)
        const playing = player?.state === 'playing'
        surface.fill(BACKDROP)

        this.#transport.draw(surface)
        if (this.#loading()) {
            this.#drawLoading(surface)
            return
        }
        this.#drawTrack(surface, player, playing)

        const duration = numericAttribute(player, 'media_duration')
        const elapsed = mediaElapsedSeconds(player, now)
        if (hasPosition(player) && duration && elapsed !== undefined) {
            drawStripBar(surface, elapsed / duration, {color: playing ? PLAYING_BAR : '#37474f'})
        }
    }

    #loading(): boolean {
        return this.#tracks.loading(this.#player.entity)
    }

    #drawLoading(surface: Surface): void {
        drawSpinner(surface, this.#phase, TEXT_LEFT + LOADING_SPINNER_RADIUS, 46, LOADING_SPINNER_RADIUS)
        const left = TEXT_LEFT + LOADING_SPINNER_RADIUS * 2 + 16
        drawStripLine(surface, 'LOADING', {
            centerY: 46,
            size: LOADING_SIZE,
            color: PAUSED_TITLE,
            left,
            width: STAGE_WIDTH - 24 - left,
        })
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
}

function hasPosition(player: HomeAssistantEntity | undefined): boolean {
    const duration = numericAttribute(player, 'media_duration')
    return duration !== undefined && duration > 0 && numericAttribute(player, 'media_position') !== undefined
}

function text(value: unknown): string {
    return typeof value === 'string' ? value.trim() : ''
}
