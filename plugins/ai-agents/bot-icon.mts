const PALETTES = {
    claude: {shell: '#ffc3a5', trim: '#de825e', visor: '#493142', eyes: '#fff3dd'},
    codex: {shell: '#c2c8ff', trim: '#818ce5', visor: '#263654', eyes: '#d2fbff'},
    other: {shell: '#aee8d3', trim: '#64baac', visor: '#254347', eyes: '#e9fff7'},
} as const

export type BotKind = keyof typeof PALETTES
export const BOT_KINDS: readonly BotKind[] = ['claude', 'codex', 'other']

export function botKind(agent: string): BotKind {
    const name = agent.toLowerCase()
    if (name.startsWith('claude')) return 'claude'
    if (name.startsWith('codex')) return 'codex'
    return 'other'
}

export async function botImage(kind: BotKind, sessionCount?: string): Promise<ImageBitmap | undefined> {
    if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return
    const canvas = document.createElement('canvas')
    canvas.width = 120
    canvas.height = 88
    const context = canvas.getContext('2d')
    if (!context) return
    const ctx = context
    const {shell, trim, visor, eyes} = PALETTES[kind]

    if (sessionCount !== undefined) {
        ctx.translate(1, 19)
        ctx.scale(0.63, 0.63)
    }

    function pill(x: number, y: number, width: number, height: number, radius: number, color: string): void {
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.roundRect(x, y, width, height, radius)
        ctx.fill()
    }

    pill(57, 13, 6, 18, 3, trim)
    pill(53, 8, 14, 14, 7, shell)
    pill(17, 39, 14, 21, 6, trim)
    pill(89, 39, 14, 21, 6, trim)
    pill(24, 23, 72, 49, 19, trim)
    pill(24, 23, 72, 45, 19, shell)
    pill(32, 31, 56, 30, 12, visor)
    pill(42, 38, 9, 12, 4, eyes)
    pill(69, 38, 9, 12, 4, eyes)
    pill(38, 51, 9, 4, 2, '#e996a9')
    pill(73, 51, 9, 4, 2, '#e996a9')
    ctx.strokeStyle = eyes
    ctx.lineWidth = 2
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(56, 51)
    ctx.quadraticCurveTo(60, 56, 64, 51)
    ctx.stroke()

    if (sessionCount !== undefined) {
        ctx.resetTransform()
        ctx.fillStyle = '#fff'
        ctx.font = '800 38px system-ui'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(sessionCount, 89, 45, 44)
    }
    return createImageBitmap(canvas)
}
