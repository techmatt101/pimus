import {requireEntity} from '../../actions/catalog.mjs'
import {numericAttribute} from '../../home-assistant/entity.mjs'
import {conditionIcon} from '../icons.mjs'
import {hasMedia} from './now-playing-screen.mjs'
import {drawIcon, drawText, measureText, type Surface} from '../surface.mjs'
import type {Screen, ScreenHost} from './screen.mjs'
import type {PlayerChoice} from '../player-choice.mjs'
import type {HomeAssistantEntity, HomeAssistantService} from '../../types.mjs'

const BACKDROP = '#000000'
const ROW_Y = 50

const WEATHER_ICON_SIZE = 56
const TEMPERATURE_SIZE = 52
const TEMPERATURE_COLOR = '#eceff1'
const CONDITION_SIZE = 28
const CONDITION_COLOR = '#90a4ae'
const GAP = 18

const MEDIA_LEFT = 16
const MEDIA_WIDTH = 92
const MEDIA_CENTER = MEDIA_LEFT + MEDIA_WIDTH / 2
const MEDIA_HEIGHT = 60
const MEDIA_ICON_SIZE = 34
const MEDIA_PILL = '#101f26'
const MEDIA_PLAYING = '#26c6da'
const MEDIA_PAUSED = '#546e7a'

// Home Assistant's weather condition names, where the plain word would not read.
const CONDITION_WORDS: Record<string, string> = {
    'clear-night': 'CLEAR',
    partlycloudy: 'PARTLY CLOUDY',
    'lightning-rainy': 'STORMS',
    lightning: 'STORMS',
    'snowy-rainy': 'SLEET',
    exceptional: 'WARNING',
}

export interface IdleScreenOptions {
    player?: PlayerChoice
    weatherEntityId?: string
}

export class IdleScreen implements Screen {
    readonly #ha: HomeAssistantService
    readonly #weather: string | undefined
    readonly #player: PlayerChoice | undefined
    #unwatch: (() => void) | null = null
    #showNowPlaying: (() => void) | null = null

    constructor(ha: HomeAssistantService, {player, weatherEntityId}: IdleScreenOptions) {
        this.#ha = ha
        this.#weather = weatherEntityId ? requireEntity(weatherEntityId, 'idle screen') : undefined
        this.#player = player
    }

    mount(host: ScreenHost): void {
        const watched = [...(this.#player?.entities ?? []), ...(this.#weather ? [this.#weather] : [])]
        this.#unwatch = this.#ha.watch(watched, () => host.invalidate())
    }

    showNowPlayingOn(reveal: () => void): void {
        this.#showNowPlaying = reveal
    }

    pressAt(x: number): (() => unknown) | undefined {
        if (!this.#hasMedia() || x < MEDIA_LEFT || x >= MEDIA_LEFT + MEDIA_WIDTH) return undefined
        const reveal = this.#showNowPlaying
        return reveal ? () => reveal() : undefined
    }

    unmount(): void {
        this.#unwatch?.()
        this.#unwatch = null
    }

    draw(surface: Surface): void {
        surface.fill(BACKDROP)
        const weather = this.#weather ? this.#ha.entity(this.#weather) : undefined
        if (weather && weather.state !== 'unknown' && weather.state !== 'unavailable') this.#drawWeather(surface, weather)
        this.#drawMedia(surface)
    }

    #drawWeather(surface: Surface, weather: HomeAssistantEntity): void {
        const {icon, color} = conditionIcon(weather.state)
        const temperature = numericAttribute(weather, 'temperature')
        const degrees = temperature === undefined ? '' : `${Math.round(temperature)}°`
        const condition = CONDITION_WORDS[weather.state] ?? weather.state.replace(/-/g, ' ').toUpperCase()

        const degreesWidth = degrees ? measureText(degrees, TEMPERATURE_SIZE) + GAP : 0
        const width = WEATHER_ICON_SIZE + GAP + degreesWidth + measureText(condition, CONDITION_SIZE)
        let x = (surface.width - width) / 2

        drawIcon(surface, icon, {x: x + WEATHER_ICON_SIZE / 2, y: ROW_Y, size: WEATHER_ICON_SIZE, color})
        x += WEATHER_ICON_SIZE + GAP
        if (degrees) {
            drawText(surface, degrees, {x, y: ROW_Y, size: TEMPERATURE_SIZE, color: TEMPERATURE_COLOR, align: 'left'})
            x += degreesWidth
        }
        drawText(surface, condition, {x, y: ROW_Y, size: CONDITION_SIZE, color: CONDITION_COLOR, align: 'left'})
    }

    #hasMedia(): boolean {
        return this.#player !== undefined && hasMedia(this.#ha, this.#player.entity)
    }

    #drawMedia(surface: Surface): void {
        if (!this.#player || !this.#hasMedia()) return
        const {ctx} = surface
        ctx.save()
        ctx.fillStyle = MEDIA_PILL
        ctx.beginPath()
        ctx.roundRect(MEDIA_LEFT, ROW_Y - MEDIA_HEIGHT / 2, MEDIA_WIDTH, MEDIA_HEIGHT, 16)
        ctx.fill()
        ctx.restore()
        const playing = this.#ha.entity(this.#player.entity)?.state === 'playing'
        drawIcon(surface, 'note', {x: MEDIA_CENTER, y: ROW_Y, size: MEDIA_ICON_SIZE, color: playing ? MEDIA_PLAYING : MEDIA_PAUSED})
    }
}
