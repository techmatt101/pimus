export interface FrameRegion {
    x: number
    y: number
    width: number
    height: number
}

// JPEG encodes in blocks; an unaligned box leaves a seam against what the panel holds.
const ALIGNMENT = 16

// Beyond this share of the face, a full write is cheaper than a region.
const MAX_COVERAGE = 0.6

function samePixel(previous: Buffer, next: Buffer, at: number): boolean {
    return previous[at] === next[at]
        && previous[at + 1] === next[at + 1]
        && previous[at + 2] === next[at + 2]
        && previous[at + 3] === next[at + 3]
}

function alignDown(value: number): number {
    return Math.floor(value / ALIGNMENT) * ALIGNMENT
}

function alignUp(value: number, limit: number): number {
    return Math.min(limit, Math.ceil(value / ALIGNMENT) * ALIGNMENT)
}

export function changedRegion(
    previous: Buffer,
    next: Buffer,
    width: number,
    height: number,
): FrameRegion | null {
    let top = -1
    let bottom = -1
    let left = width
    let right = -1

    for (let row = 0; row < height; row += 1) {
        const rowStart = row * width * 4
        const rowEnd = rowStart + width * 4
        if (previous.compare(next, rowStart, rowEnd, rowStart, rowEnd) === 0) continue

        let first = 0
        while (first < width && samePixel(previous, next, rowStart + first * 4)) first += 1
        let last = width - 1
        while (last > first && samePixel(previous, next, rowStart + last * 4)) last -= 1

        if (top < 0) top = row
        bottom = row
        if (first < left) left = first
        if (last > right) right = last
    }

    if (top < 0) return null

    const x = alignDown(left)
    const y = alignDown(top)
    const region = {
        x,
        y,
        width: alignUp(right + 1, width) - x,
        height: alignUp(bottom + 1, height) - y,
    }
    if (region.width * region.height > width * height * MAX_COVERAGE) return null
    return region
}

export function cropRegion(frame: Buffer, width: number, region: FrameRegion): Buffer {
    const rowBytes = region.width * 4
    const cropped = Buffer.allocUnsafe(rowBytes * region.height)
    for (let row = 0; row < region.height; row += 1) {
        const from = ((region.y + row) * width + region.x) * 4
        frame.copy(cropped, row * rowBytes, from, from + rowBytes)
    }
    return cropped
}
