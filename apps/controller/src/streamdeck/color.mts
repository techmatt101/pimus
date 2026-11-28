function channels(color: string): [number, number, number] {
    const value = Number.parseInt(color.replace('#', ''), 16)
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

export function hexColor(rgb: readonly number[]): string {
    return `#${rgb.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
}

/** A colour moved `amount` (0..1) of the way to white. */
export function lighten(color: string, amount: number): string {
    return hexColor(channels(color).map((channel) => Math.round(channel + (255 - channel) * amount)))
}

export function shade(color: string, amount: number): string {
    return hexColor(channels(color).map((channel) => Math.round(channel * amount)))
}

function linear(channel: number): number {
    const value = channel / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

function relativeLuminance(color: string): number {
    const [red, green, blue] = channels(color)
    return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
}

/** White, or `dark` where white would read below 3:1: an amber key, a pale scene colour. */
export function readableOn(background: string, dark = '#1a1a1a'): string {
    return 1.05 / (relativeLuminance(background) + 0.05) < 3 ? dark : '#ffffff'
}

export function withAlpha(color: string, alpha: number): string {
    return `rgba(${channels(color).join(',')},${alpha})`
}

// The colour of a black body at that temperature, after Tanner Helland's fit:
// amber at 2000 K, white near 6500 K.
export function kelvinColor(kelvin: number): string {
    const t = kelvin / 100
    const red = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592
    const green = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492
    const blue = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307
    return hexColor([red, green, blue].map((channel) => Math.round(Math.max(0, Math.min(255, channel)))))
}
