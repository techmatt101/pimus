import type {TileSize} from '@pimus/remote-plugin'
import {drawBot, type BotKind} from './bot-icon.mjs'

const MIN_BOT_SIZE = 28
const LEGACY_KEY_SIZE = 120
const LEGACY_ART_HEIGHT = 86

interface SessionBlock {
    kind: BotKind
    color: string
}

export async function summaryImage(blocks: readonly SessionBlock[], contentSize?: TileSize): Promise<ImageBitmap | undefined> {
    const count = blocks.length
    if (!count || typeof document === 'undefined' || typeof createImageBitmap !== 'function') return
    const {width, height} = contentSize ?? {width: LEGACY_KEY_SIZE, height: LEGACY_ART_HEIGHT}
    const canvas = document.createElement('canvas')
    canvas.width = width
    // Older companions stretch the bitmap across the whole key and overlay the label.
    canvas.height = contentSize ? height : LEGACY_KEY_SIZE
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const rows = Math.max(1, Math.min(count, Math.round(Math.sqrt(count * height / width))))
    const columnsPerRow = Math.floor(count / rows)
    const longerRows = count % rows
    const gap = Math.min(4, Math.floor(Math.sqrt(width * height / count) / 4))
    const rowStep = (height - gap) / rows
    const snap = gap ? Math.round : (position: number) => position

    let offset = 0
    for (let row = 0; row < rows; row++) {
        const columns = columnsPerRow + (row < longerRows ? 1 : 0)
        const columnStep = (width - gap) / columns
        const top = snap(row * rowStep) + gap
        const blockHeight = snap((row + 1) * rowStep) - top

        for (const [column, {kind, color}] of blocks.slice(offset, offset + columns).entries()) {
            const left = snap(column * columnStep) + gap
            const blockWidth = snap((column + 1) * columnStep) - left
            const shortEdge = Math.min(blockWidth, blockHeight)
            ctx.fillStyle = color
            ctx.beginPath()
            ctx.roundRect(left, top, blockWidth, blockHeight, Math.min(6, Math.floor(shortEdge / 8)))
            ctx.fill()

            if (shortEdge >= MIN_BOT_SIZE) {
                const scale = (shortEdge - 8) / 86
                ctx.save()
                ctx.translate(left + blockWidth / 2 - 60 * scale, top + blockHeight / 2 - 40 * scale)
                ctx.scale(scale, scale)
                drawBot(ctx, kind)
                ctx.restore()
            }
        }
        offset += columns
    }
    return createImageBitmap(canvas)
}
