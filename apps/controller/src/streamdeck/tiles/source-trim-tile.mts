import {ArmedControl} from '../armed-control.mjs'
import {DynamicDial} from '../dials/dynamic-dial.mjs'
import {LevelDial} from '../level-dial.mjs'
import {faceOf, labelOf, type SourceFaces} from '../source-face.mjs'
import type {Surface} from '../surface.mjs'
import {AUDIO_WAITING} from '../dial.mjs'
import {AUDIO_WAITING_CAPTION, drawDots, type Tile, type TileHost} from '../tile.mjs'
import {drawLevelFace} from './level-tile.mjs'
import type {ControlModel} from '../../state.mjs'
import type {AudioControls} from '../../types.mjs'

export interface SourceTrimTileConfig {
    /** A source missing here gets the plain face. */
    faces?: SourceFaces
}

const WAITING_LABEL = 'TRIM'
const DOTS_Y = 8

export class SourceTrimTile implements Tile {
    readonly #model: ControlModel
    readonly #faces: SourceFaces
    readonly #armed: ArmedControl
    #cursor: string | null = null
    #host: TileHost | null = null

    constructor(model: ControlModel, audio: AudioControls, dial: DynamicDial, {faces = {}}: SourceTrimTileConfig = {}) {
        this.#model = model
        this.#faces = faces
        const level = new LevelDial(() => this.#label(), {
            read: () => this.#trim(),
            apply: (percent) => {
                const name = this.#name()
                if (name !== undefined) audio.setSourceTrim(name, percent)
            },
            onConfirm: () => this.#armed.release(),
            unknown: () => (this.#model.audio.connected ? '?' : AUDIO_WAITING),
        })
        this.#armed = new ArmedControl(dial, level, () => this.#next())
    }

    press(): void {
        if (this.#name() !== undefined) this.#armed.press()
    }

    holdsDial(): boolean {
        return this.#armed.armed
    }

    mount(host: TileHost): void {
        this.#host = host
    }

    unmount(): void {
        this.#host = null
        this.#armed.release()
    }

    draw(surface: Surface): void {
        const names = this.#names()
        const name = this.#name()
        const face = faceOf(this.#faces, name)
        drawLevelFace(surface, {
            label: this.#label(),
            icon: face.icon,
            color: face.color,
            level: this.#trim(),
            adjustable: name !== undefined,
            armed: this.#armed.armed,
        })
        if (name !== undefined && names.length > 1) {
            drawDots(surface, names.length, names.indexOf(name), DOTS_Y, '#ffffff')
        }
    }

    #names(): string[] {
        const {audio} = this.#model
        return audio.connected ? Object.keys(audio.sources) : []
    }

    #name(): string | undefined {
        const names = this.#names()
        return this.#cursor !== null && names.includes(this.#cursor) ? this.#cursor : names[0]
    }

    #label(): string {
        const name = this.#name()
        if (!this.#model.audio.connected) return AUDIO_WAITING_CAPTION
        return name === undefined ? WAITING_LABEL : labelOf(this.#faces, name)
    }

    #trim(): number | undefined {
        const name = this.#name()
        return name === undefined ? undefined : this.#model.audio.sources[name]?.trim
    }

    #next(): void {
        const names = this.#names()
        const name = this.#name()
        if (name === undefined) return
        this.#cursor = names[(names.indexOf(name) + 1) % names.length] ?? null
        this.#host?.invalidate()
    }
}
