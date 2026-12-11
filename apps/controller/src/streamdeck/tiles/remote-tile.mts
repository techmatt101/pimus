import {affectsSlot} from '../../remote/changes.mjs'
import {withAlpha} from '../color.mjs'
import type {Surface} from '../surface.mjs'
import {drawBackground, drawCaption, type Tile, type TileHost} from '../tile.mjs'
import type {RemoteTileFeed} from '../../types.mjs'

export interface RemoteTileConfig {
    /** Zero-based, in reading order after Back. */
    slot: number
}

export class RemoteTile implements Tile {
    readonly #remote: RemoteTileFeed
    readonly #slot: number
    #unwatch: (() => void) | undefined

    constructor(remote: RemoteTileFeed, {slot}: RemoteTileConfig) {
        this.#remote = remote
        this.#slot = slot
    }

    mount(host: TileHost): void {
        this.#unwatch?.()
        this.#unwatch = this.#remote.watch((change) => {
            if (affectsSlot(change, this.#slot)) host.invalidate()
        })
    }

    unmount(): void {
        this.#unwatch?.()
        this.#unwatch = undefined
    }

    press(): void {
        this.#remote.press(this.#slot)
    }

    draw(surface: Surface): void {
        const face = this.#remote.tile(this.#slot)
        if (!face) {
            drawBackground(surface, '#0a0d10')
            surface.ctx.fillStyle = withAlpha('#607d8b', 0.35)
            surface.ctx.beginPath()
            surface.ctx.arc(surface.width / 2, surface.height / 2, 4, 0, 2 * Math.PI)
            surface.ctx.fill()
            return
        }
        drawBackground(surface, face.color)
        if (face.image) surface.ctx.drawImage(face.image, 0, 0, surface.width, surface.height)
        if (face.label) drawCaption(surface, face.label)
    }
}
