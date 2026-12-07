import type {Binding} from '../bindings.mjs'
import {readableOn} from '../color.mjs'
import {drawBackground, drawCaption, FACE_CENTER, type Tile} from '../tile.mjs'
import {drawIcon, type Surface} from '../surface.mjs'
import type {IconName} from '../icon-set.mjs'
import type {ControlModel} from '../../state.mjs'
import type {AudioState, ControlState} from '../../types.mjs'

interface KeyAppearance {
    label: string
    background: string
    active: boolean
    available: boolean
}

export interface ActionTileConfig {
    label: string
    color: string
    binding?: Binding
    icon?: IconName | {on: IconName, off: IconName}
}

const UNAVAILABLE_BACKGROUND = '#131a1d'
const UNAVAILABLE_LABEL = '#546e7a'

const ICON_SIZE = 48
const INACTIVE_ICON = '#607d8b'

function actionAppearance(
    config: ActionTileConfig,
    state: ControlState,
    audio: AudioState,
): KeyAppearance {
    const {indicator, source} = config.binding ?? {}
    if (!indicator) return {label: config.label, background: config.color, active: false, available: true}

    const context = {state, audio, source}
    if (indicator.isAvailable && !indicator.isAvailable(context)) {
        return {label: config.label, background: UNAVAILABLE_BACKGROUND, active: false, available: false}
    }
    const active = indicator.isActive(context)
    return {
        label: indicator.label ? indicator.label(config.label, active) : config.label,
        background: active ? indicator.activeColor : config.color,
        active,
        available: true,
    }
}

export class ActionTile implements Tile {
    readonly #model: ControlModel
    readonly #config: ActionTileConfig

    constructor(model: ControlModel, config: ActionTileConfig) {
        this.#model = model
        this.#config = config
    }

    mount(): void {
        this.#config.binding?.refresh?.()
    }

    press(): void {
        // Not merely cosmetic: setSourceState writes the name into the cached route
        // list, so a pressable unavailable key would light itself up.
        if (!this.#appearance().available) return
        this.#config.binding?.run()
    }

    draw(surface: Surface): void {
        const {label, background, active, available} = this.#appearance()
        drawBackground(surface, background)

        const {icon, binding} = this.#config
        if (icon) {
            const name = typeof icon === 'string' ? icon : (active ? icon.on : icon.off)
            const toggledOff = binding?.indicator !== undefined && !active
            const color = !available ? UNAVAILABLE_LABEL : toggledOff ? INACTIVE_ICON : readableOn(background)
            drawIcon(surface, name, {x: surface.width / 2, y: FACE_CENTER, size: ICON_SIZE, color})
        }

        drawCaption(surface, label, available ? '#ffffff' : UNAVAILABLE_LABEL)
    }

    #appearance(): KeyAppearance {
        return actionAppearance(this.#config, this.#model.state, this.#model.audio)
    }
}
