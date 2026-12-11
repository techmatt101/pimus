import type {OctocleFeed, OctocleItem, OctocleSnapshot} from './types.mjs'

interface StripSelection {
    item?: OctocleItem
    index: number
    titlePage: number
    empty: string
    demo: boolean
}

const COLORS = {
    problems: {background: '#29251f', border: '#574832', accent: '#efcea0', title: '#f2dfbd', muted: '#c9bba7'},
    ci: {background: '#192632', border: '#334958', accent: '#b7e0f1', title: '#e6f3fa', muted: '#bbcbd6'},
}

function linesFor(context: CanvasRenderingContext2D, text: string, width: number): string[] {
    const lines: string[] = []
    let line = ''
    for (const word of text.split(/\s+/)) {
        const next = line ? `${line} ${word}` : word
        if (context.measureText(next).width <= width) {
            line = next
            continue
        }
        if (line) lines.push(line)
        line = ''
        for (const ch of word) {
            if (line && context.measureText(line + ch).width > width) {
                lines.push(line)
                line = ''
            }
            line += ch
        }
    }
    if (line) lines.push(line)
    return lines
}

function ageOf(at: number): string {
    const minutes = Math.max(0, Math.floor((Date.now() - at) / 60000))
    if (minutes < 1) return 'Just now'
    if (minutes < 60) return `${minutes}m ago`
    if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`
    return `${Math.floor(minutes / 1440)}d ago`
}

export function drawOctocleStrip(
    ctx: CanvasRenderingContext2D,
    feed: OctocleFeed,
    snapshot: OctocleSnapshot,
    {item, index, titlePage, empty, demo}: StripSelection,
): number {
    const {width, height} = ctx.canvas
    const divider = 142
    const detailLeft = divider + 16
    const detailRight = width - 16
    const detailWidth = detailRight - detailLeft
    const color = COLORS[feed]
    ctx.fillStyle = color.background
    ctx.fillRect(0, 0, width, height)
    ctx.fillStyle = color.border
    ctx.fillRect(divider, 15, 1, height - 30)
    ctx.fillRect(0, height - 1, width, 1)
    ctx.textBaseline = 'middle'
    ctx.font = '700 13px system-ui'
    ctx.fillStyle = color.accent
    ctx.fillText(feed === 'problems' ? 'PROBLEMS' : 'YOUR CI', 16, 21)

    if (feed === 'problems' && (snapshot.state === 'ready' || snapshot.items.length)) {
        const count = String(snapshot.items.length)
        ctx.font = '700 35px system-ui'
        ctx.fillText(count, 16, 54)
        const suffix = ctx.measureText(count).width + 23
        ctx.font = '500 15px system-ui'
        ctx.fillStyle = color.muted
        ctx.fillText('open', suffix, 56)
        if (snapshot.unassigned !== undefined || demo) {
            ctx.font = '500 12px system-ui'
            ctx.fillText([`${snapshot.unassigned ?? 0} unassigned`, demo ? 'Demo' : ''].filter(Boolean).join(' · '), 16, 80, divider - 24)
        }
    } else if (item) {
        const accent = item.color
        ctx.font = '700 16px system-ui'
        ctx.fillStyle = accent
        ctx.fillText(item.status, 16, 45, divider - 29)
        if (item.level !== undefined) {
            ctx.font = '500 13px system-ui'
            ctx.fillStyle = color.muted
            ctx.fillText(item.detail, 16, 65, divider - 29)
            ctx.fillStyle = color.border
            ctx.fillRect(16, 79, divider - 32, 4)
            ctx.fillStyle = accent
            ctx.fillRect(16, 79, Math.round(item.level * (divider - 32)), 4)
        }
    }

    ctx.fillStyle = color.title
    ctx.font = '600 20px system-ui'
    if (!item) {
        const [first, second] = linesFor(ctx, empty, detailWidth)
        if (first) ctx.fillText(first, detailLeft, second ? 37 : 50)
        if (second) ctx.fillText(second, detailLeft, 62)
        return 0
    }

    const title = linesFor(ctx, item.title || item.label, detailWidth)
    const pages = Math.max(1, Math.ceil(title.length / 2))
    const page = Math.max(0, Math.min(pages - 1, titlePage))
    const first = title[page * 2]
    const second = title[page * 2 + 1]
    if (first) ctx.fillText(first, detailLeft, second ? 28 : 40)
    if (second) ctx.fillText(second, detailLeft, 52)

    ctx.font = '500 13px system-ui'
    ctx.fillStyle = color.muted
    const position = [
        snapshot.items.length > 1 ? `${index + 1}/${snapshot.items.length}` : '',
        pages > 1 ? `Title ${page + 1}/${pages}` : '',
    ].filter(Boolean).join(' · ')
    const metaWidth = detailWidth - (position ? ctx.measureText(position).width + 16 : 0)
    const meta = [
        item.label, item.at ? ageOf(item.at) : '',
        feed === 'problems' ? item.detail : '',
        snapshot.state === 'stale' ? 'Stale' : '',
        snapshot.stopped ? 'Pipeline stopped' : '',
        demo && feed === 'ci' ? 'Demo' : '',
    ].filter(Boolean).join(' · ')
    ctx.fillText(meta, detailLeft, 80, metaWidth)
    if (position) {
        ctx.textAlign = 'right'
        ctx.fillText(position, detailRight, 80)
    }
    return page
}
