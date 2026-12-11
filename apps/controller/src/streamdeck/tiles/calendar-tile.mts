import type {HomeAssistantService} from '../../types.mjs'
import {soonest} from '../frames.mjs'
import {drawIcon, drawText, fittingSize, measureText, REGULAR, type Surface} from '../surface.mjs'
import {drawBackground, drawCaption, type Tile, type TileHost} from '../tile.mjs'

const LABEL = 'Calendar'
const WHEN_SIZE = 15
const ICON_SIZE = 20
const ICON_GAP = 5
const TIME_SIZES = [32, 28, 24, 20]
const TITLE_SIZE = 17
const MARGIN = 6
const DAY_MILLISECONDS = 24 * 60 * 60 * 1000
const WEEK_DAYS = 7

const HOUR = new Intl.DateTimeFormat('en-GB', {hour: 'numeric', hour12: true})
const HOUR_MINUTE = new Intl.DateTimeFormat('en-GB', {hour: 'numeric', minute: '2-digit', hour12: true})
const WEEKDAY = new Intl.DateTimeFormat('en-GB', {weekday: 'long'})
const DATE = new Intl.DateTimeFormat('en-GB', {weekday: 'short', day: 'numeric', month: 'short'})

interface Face {
    background: string
    accent: string
    when: string
    time: string
    title?: string
    dim?: boolean
}

export class CalendarTile implements Tile {
    #unwatch: (() => void) | null = null

    constructor(
        private readonly ha: HomeAssistantService,
        private readonly entityId: string,
        private readonly clock: () => number,
    ) {}

    press(): void {}

    mount(host: TileHost): void {
        this.#unwatch = this.ha.watch([this.entityId], () => host.invalidate())
    }

    unmount(): void {
        this.#unwatch?.()
        this.#unwatch = null
    }

    tickMilliseconds(): number | undefined {
        const now = this.clock()
        const {start, end} = this.#event()
        const ahead = (instant: number | undefined) => (instant !== undefined && instant > now ? instant - now : undefined)
        return soonest([ahead(nextMidnight(now)), ahead(start), ahead(end)])
    }

    draw(surface: Surface): void {
        drawFace(surface, this.#face())
    }

    #event(): {start?: number; end?: number} {
        const attributes = this.ha.entity(this.entityId)?.attributes
        const start = calendarTimestamp(attributes?.start_time)
        const end = calendarTimestamp(attributes?.end_time)
        return {...(start === undefined ? {} : {start}), ...(end === undefined ? {} : {end})}
    }

    #face(): Face {
        const now = this.clock()
        const entity = this.ha.entity(this.entityId)
        if (entity?.state !== 'on' && entity?.state !== 'off') {
            return {background: '#131a1d', accent: '#546e7a', when: '', time: '?', dim: true}
        }

        const {all_day, message} = entity.attributes
        const {start, end} = this.#event()
        const active = entity.state === 'on'
        if (!active && ((start === undefined && typeof message !== 'string') || (end !== undefined && end <= now))) {
            return {background: '#1a2330', accent: '#607d8b', when: 'NOTHING ON', time: 'Free', dim: true}
        }

        const title = (typeof message === 'string' ? message.trim() : '') || 'Untitled event'
        const allDay = all_day === true
        if (active) {
            const time = allDay || end === undefined ? 'All day' : `till ${clockTime(end)}`
            return {background: '#1e5265', accent: '#80deea', when: 'NOW', time, title}
        }
        const days = start === undefined ? undefined : dayDistance(start, now)
        return {
            background: days === 0 ? '#21364e' : '#1a2633',
            accent: days === 0 ? '#ffb74d' : '#90caf9',
            when: start === undefined || days === undefined ? 'NEXT' : relativeDay(start, days).toUpperCase(),
            time: allDay || start === undefined ? 'All day' : clockTime(start),
            title,
        }
    }
}

function drawFace(surface: Surface, {background, accent, when, time, title, dim}: Face): void {
    drawBackground(surface, background)
    const x = surface.width / 2
    const width = surface.width - MARGIN * 2
    const whenWidth = Math.min(measureText(when, WHEN_SIZE), width - ICON_SIZE - ICON_GAP)
    const left = x - (ICON_SIZE + (when ? ICON_GAP + whenWidth : 0)) / 2
    drawIcon(surface, 'calendar', {x: left + ICON_SIZE / 2, y: 17, size: ICON_SIZE, color: accent})
    if (when) drawText(surface, when, {x: left + ICON_SIZE + ICON_GAP, y: 17, size: WHEN_SIZE, color: accent, align: 'left', maxWidth: whenWidth})
    drawText(surface, time, {x, y: 44, size: fittingSize(time, TIME_SIZES, width), color: dim ? '#90a4ae' : '#ffffff', maxWidth: width})
    if (title) drawText(surface, fitTitle(title, width), {x, y: 74, size: TITLE_SIZE, weight: REGULAR, color: 'rgba(255,255,255,0.85)'})
    drawCaption(surface, LABEL)
}

function dayDistance(start: number, now: number): number {
    return Math.max(0, Math.round((startOfDay(start) - startOfDay(now)) / DAY_MILLISECONDS))
}

function relativeDay(start: number, days: number): string {
    if (days === 0) return 'Today'
    if (days === 1) return 'Tomorrow'
    if (days < WEEK_DAYS) return WEEKDAY.format(start)
    return DATE.format(start)
}

function clockTime(instant: number): string {
    return (new Date(instant).getMinutes() === 0 ? HOUR : HOUR_MINUTE).format(instant)
}

function startOfDay(instant: number): number {
    const date = new Date(instant)
    date.setHours(0, 0, 0, 0)
    return date.getTime()
}

function nextMidnight(now: number): number {
    const date = new Date(now)
    date.setHours(24, 0, 0, 0)
    return date.getTime()
}

function calendarTimestamp(value: unknown): number | undefined {
    if (typeof value !== 'string') return undefined
    // HA's calendar state gives wall-clock dates in HA's local time, without an offset.
    const timestamp = Date.parse(value.length === 10 ? `${value}T00:00:00` : value.replace(' ', 'T'))
    return Number.isFinite(timestamp) ? timestamp : undefined
}

function fitTitle(title: string, width: number): string {
    if (measureText(title, TITLE_SIZE, REGULAR) <= width) return title
    const characters = Array.from(title)
    let shortened = ''
    for (const character of characters) {
        if (measureText(`${shortened}${character}…`, TITLE_SIZE, REGULAR) > width) break
        shortened += character
    }
    return `${shortened.trimEnd()}…`
}
