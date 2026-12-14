// Bulb, Hugeicons core-free-icons 4.4.0, © Hugeicons (MIT).
const bulb = [
    'M17.2916 16C18.9525 14.5341 20 12.3894 20 10C20 5.58173 16.4182 2 12 2C7.58173 2 4 5.58173 4 10C4 12.3894 5.04751 14.5341 6.70836 16',
    'M12 11V16',
    'M8.5 19H15.5',
    'M10 22H14',
]

export async function bulbIcon(lit: boolean): Promise<ImageBitmap | undefined> {
    if (typeof document === 'undefined') return
    const canvas = document.createElement('canvas')
    canvas.width = 120
    canvas.height = 88
    const context = canvas.getContext('2d')
    if (!context) return
    context.translate(28, 8)
    context.scale(64 / 24, 64 / 24)
    if (lit) {
        const glow = context.createLinearGradient(4, 2, 20, 22)
        glow.addColorStop(0, '#ff6b9d')
        glow.addColorStop(0.5, '#ffc857')
        glow.addColorStop(1, '#5ad1ff')
        context.strokeStyle = glow
    } else {
        context.strokeStyle = 'rgba(245, 248, 255, 0.6)'
    }
    context.lineWidth = 1.5
    context.lineCap = 'round'
    context.lineJoin = 'round'
    for (const path of bulb) context.stroke(new Path2D(path))
    return createImageBitmap(canvas)
}
