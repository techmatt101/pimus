import type {Binding} from '../bindings.mjs'
import type {IconName} from '../icon-set.mjs'
import type {Surface} from '../surface.mjs'
import {drawReadingFace, type Tile, type TileHost} from '../tile.mjs'
import type {HomeAssistantEntity, HomeAssistantService} from '../../types.mjs'

export interface PresetTileConfig {
    label: string
    entity: string
    icon: IconName
    reading: string
    binding: Binding
    /** undefined while the entity's state is unknown. */
    isCurrent(entity: HomeAssistantEntity | undefined): boolean | undefined
    color?: string
}

const RESTING_COLOR = '#17242f'
const CURRENT_COLOR = '#1e4d6b'
const UNKNOWN_COLOR = '#1a1a1a'

/** One setting of a device: a press sends it there, and the key is lit while the device reports it. */
export class PresetTile implements Tile {
    readonly #ha: HomeAssistantService
    readonly #config: PresetTileConfig
    #unwatch: (() => void) | null = null

    constructor(ha: HomeAssistantService, config: PresetTileConfig) {
        this.#ha = ha
        this.#config = config
    }

    press(): void {
        this.#config.binding.run()
    }

    mount(host: TileHost): void {
        this.#unwatch = this.#ha.watch([this.#config.entity], () => host.invalidate())
    }

    unmount(): void {
        this.#unwatch?.()
        this.#unwatch = null
    }

    draw(surface: Surface): void {
        const {label, icon, reading, color = CURRENT_COLOR} = this.#config
        const current = this.#config.isCurrent(this.#ha.entity(this.#config.entity))
        drawReadingFace(surface, {
            background: current === undefined ? UNKNOWN_COLOR : current ? color : RESTING_COLOR,
            icon,
            iconColor: current === undefined ? '#424242' : current ? '#ffffff' : '#b3e5fc',
            reading,
            readingColor: current === undefined ? '#616161' : '#ffffff',
            caption: label,
        })
    }
}
