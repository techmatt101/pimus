import {affectsStage} from '../../remote/changes.mjs'
import type {RemoteTileFeed} from '../../types.mjs'
import {drawText, type Surface} from '../surface.mjs'
import type {Screen, ScreenHost} from './screen.mjs'

export class RemoteStripScreen implements Screen {
    #unwatch: (() => void) | undefined

    constructor(private readonly remote: RemoteTileFeed) {}

    mount(host: ScreenHost): void {
        this.#unwatch?.()
        this.#unwatch = this.remote.watch((change) => {
            if (affectsStage(change)) host.invalidate()
        })
    }

    unmount(): void {
        this.#unwatch?.()
        this.#unwatch = undefined
    }

    applies(): boolean {
        return this.remote.stripLoading?.() !== undefined || this.remote.strip?.() !== undefined
    }

    draw(surface: Surface): void {
        const loading = this.remote.stripLoading?.()
        if (loading) {
            surface.fill('#18232b')
            drawText(surface, loading, {x: surface.width / 2, y: surface.height / 2, size: 26, maxWidth: surface.width - 40})
            return
        }
        const image = this.remote.strip?.()
        if (image) surface.ctx.drawImage(image, 0, 0)
    }
}
