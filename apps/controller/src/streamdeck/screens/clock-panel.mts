import {formatDuration} from '../../home-assistant/entity.mjs'
import {BOLD, drawBar, drawIcon, drawText, fittingSize, measureText, REGULAR, type Surface} from '../surface.mjs'
import {type ClockFormat, formatDate, formatTime, minuteTick, type Screen} from './screen.mjs'
import {drawStatusColumn, hasFault, STATUS_FLASH_FRAME_MILLISECONDS} from './status-icons.mjs'
import type {Dial} from '../dial.mjs'
import {type ControlModel, timerRemainingSeconds} from '../../state.mjs'
import type {TimerState} from '../../types.mjs'

const BACKDROP = '#000000'
const DIVIDER = '#1c262d'

const BAR_WIDTH = 8
const BAR_TRACK = '#263238'
const BAR_RESTING = '#b0bec5'
const BAR_READING = '#26c6da'

const ICON_SIZE = 20
const ICON_GAP = 4
const ICONS_RIGHT_GAP = 6

const TIME_SIZE = 46
const TIME_Y = 35
const TIME_COLOR = '#eceff1'
const MERIDIEM_SIZE = 18
const MERIDIEM_GAP = 5
const DATE_SIZE = 20
const DATE_Y = 73
const DATE_COLOR = '#90a4ae'
const COUNTDOWN_ICON_SIZE = 18
const COUNTDOWN_ICON_GAP = 4
const COUNTDOWN_COLORS = {running: '#ffb74d', held: '#bcaaa4', ringing: '#ff8a80'} as const
// Barlow's figures stand about 0.7 of the font size, so this sets the AM/PM on the time's baseline.
const CAP_HEIGHT = 0.7

const LABEL_SIZE = 18
const LABEL_Y = 24
const LABEL_COLOR = '#80deea'
const VALUE_SIZES = [48, 40, 32, 24]
const VALUE_Y = 62

export interface ClockPanelOptions {
    clockFormat: ClockFormat
    quiet: () => boolean
}

export class ClockPanel implements Screen {
    readonly dial: Dial
    readonly #model: ControlModel
    readonly #clock: () => number
    readonly #clockFormat: ClockFormat
    readonly #quiet: () => boolean
    #reading = false
    #phase = 0

    constructor(dial: Dial, model: ControlModel, clock: () => number, {clockFormat, quiet}: ClockPanelOptions) {
        this.dial = dial
        this.#model = model
        this.#clock = clock
        this.#clockFormat = clockFormat
        this.#quiet = quiet
    }

    showReading(reading: boolean): void {
        this.#reading = reading
    }

    tickMilliseconds(): number {
        const minute = minuteTick(this.#clock())
        const timer = this.#model.state.timer
        if (!timer?.active || timer.ringing) return minute
        const remaining = timerRemainingSeconds(timer, this.#clock())
        const toNextSecond = Math.round((remaining - Math.floor(remaining)) * 1000) || 1000
        return Math.min(minute, toNextSecond + 20)
    }

    animationMilliseconds(): number {
        const tick = this.tickMilliseconds()
        return hasFault(this.#model) && !this.#quiet() ? Math.min(tick, STATUS_FLASH_FRAME_MILLISECONDS) : tick
    }

    draw(surface: Surface, deltaTime: number): void {
        this.#phase += deltaTime
        surface.fill(BACKDROP)
        surface.ctx.fillStyle = DIVIDER
        surface.ctx.fillRect(0, 0, 1, surface.height)

        const barX = surface.width - BAR_WIDTH
        const iconX = barX - ICONS_RIGHT_GAP - ICON_SIZE / 2
        const textCenter = (iconX - ICON_SIZE / 2) / 2

        if (this.#reading) this.#drawReading(surface, textCenter, iconX - ICON_SIZE)
        else this.#drawTime(surface, textCenter)

        drawStatusColumn(surface, this.#model, {x: iconX, size: ICON_SIZE, gap: ICON_GAP, phase: this.#phase, quiet: this.#quiet()})
        this.#drawLevel(surface, barX)
    }

    // One block, centred in the space left of the icons, with both lines flush to its left edge.
    #drawTime(surface: Surface, center: number): void {
        const now = this.#clock()
        const {time, meridiem} = formatTime(now, this.#clockFormat)
        const timer = this.#model.state.timer
        const below = timer ? formatDuration(timerRemainingSeconds(timer, now)) : formatDate(now)
        const belowWidth = (timer ? COUNTDOWN_ICON_SIZE + COUNTDOWN_ICON_GAP : 0) + measureText(below, DATE_SIZE, timer ? BOLD : REGULAR)
        const timeWidth = measureText(time, TIME_SIZE)
        const meridiemWidth = meridiem ? MERIDIEM_GAP + measureText(meridiem, MERIDIEM_SIZE) : 0
        const left = Math.round(center - Math.max(timeWidth + meridiemWidth, belowWidth) / 2)

        drawText(surface, time, {x: left, y: TIME_Y, size: TIME_SIZE, color: TIME_COLOR, align: 'left'})
        if (meridiem) {
            drawText(surface, meridiem, {
                x: left + timeWidth + MERIDIEM_GAP,
                y: TIME_Y + (CAP_HEIGHT * (TIME_SIZE - MERIDIEM_SIZE)) / 2,
                size: MERIDIEM_SIZE,
                color: TIME_COLOR,
                align: 'left',
            })
        }
        if (timer) this.#drawCountdown(surface, left, below, timer)
        else drawText(surface, below, {x: left, y: DATE_Y, size: DATE_SIZE, color: DATE_COLOR, weight: REGULAR, align: 'left'})
    }

    #drawCountdown(surface: Surface, left: number, countdown: string, timer: TimerState): void {
        const color = COUNTDOWN_COLORS[timer.ringing ? 'ringing' : timer.active ? 'running' : 'held']
        drawIcon(surface, 'timer', {x: left + COUNTDOWN_ICON_SIZE / 2, y: DATE_Y, size: COUNTDOWN_ICON_SIZE, color})
        drawText(surface, countdown, {x: left + COUNTDOWN_ICON_SIZE + COUNTDOWN_ICON_GAP, y: DATE_Y, size: DATE_SIZE, color, align: 'left'})
    }

    #drawReading(surface: Surface, center: number, available: number): void {
        const value = this.dial.detail()
        drawText(surface, this.dial.label, {x: center, y: LABEL_Y, size: LABEL_SIZE, color: LABEL_COLOR})
        drawText(surface, value, {x: center, y: VALUE_Y, size: fittingSize(value, VALUE_SIZES, available)})
    }

    // Upright, so it fills from the bottom: the bar is drawn on a rotated context.
    #drawLevel(surface: Surface, x: number): void {
        const {ctx} = surface
        ctx.save()
        ctx.translate(x, surface.height)
        ctx.rotate(-Math.PI / 2)
        drawBar(surface, this.dial.level?.() ?? 0, {
            x: 0,
            y: 0,
            width: surface.height,
            height: BAR_WIDTH,
            color: this.#reading ? BAR_READING : BAR_RESTING,
            track: BAR_TRACK,
        })
        ctx.restore()
    }
}
