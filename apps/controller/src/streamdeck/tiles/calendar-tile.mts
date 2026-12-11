import type {HomeAssistantService} from '../../types.mjs'
import {drawIcon, drawText, measureText, REGULAR, type Surface} from '../surface.mjs'
import {drawBackground, drawCaption, drawReadingFace, type Tile, type TileHost} from '../tile.mjs'

const TIME = new Intl.DateTimeFormat('en-GB', {hour: 'numeric', minute: '2-digit', hour12: true})
const LABEL = 'Calendar'
const TITLE_SIZE = 18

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

    draw(surface: Surface): void {
        const entity = this.ha.entity(this.entityId)
        if (entity?.state !== 'on' && entity?.state !== 'off') {
            drawReadingFace(surface, {background: '#131a1d', icon: 'calendar', iconColor: '#78909c', reading: '?', caption: LABEL})
            return
        }

        const {start_time, end_time, all_day, message} = entity.attributes
        const start = calendarTimestamp(start_time)
        const end = calendarTimestamp(end_time)
        const active = entity.state === 'on'
        if (!active && ((start === undefined && typeof message !== 'string') || (end !== undefined && end <= this.clock()))) {
            drawReadingFace(surface, {background: '#1a2330', icon: 'calendar', iconColor: '#90a4ae', reading: 'No events', caption: LABEL})
            return
        }

        drawBackground(surface, active ? '#1e5265' : '#21364e')
        drawIcon(surface, 'calendar', {x: 27, y: 34, size: 38, color: '#b3e5fc'})
        const status = active ? 'Now' : 'Next'
        const time = start === undefined ? undefined : TIME.format(start)
        const detail = active ? undefined : all_day === true ? 'All day' : time
        drawText(surface, status, {x: 81, y: detail ? 24 : 34, size: 20, maxWidth: 66})
        if (detail) drawText(surface, detail, {x: 81, y: 45, size: 16, maxWidth: 66, color: '#b3e5fc'})

        const title = (typeof message === 'string' ? message.trim() : '') || 'Untitled event'
        const width = surface.width - 12
        drawText(surface, fitTitle(title, width), {x: surface.width / 2, y: 73, size: TITLE_SIZE, weight: REGULAR})
        drawCaption(surface, LABEL)
    }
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
