import type {ControlModel} from '../state.mjs'
import type {BrightnessControls, LvaSender, PanelState} from '../types.mjs'

// The launcher adapter (smartamp_ha_device.py) takes this off the peripheral socket and shows it on the
// amp's Home Assistant device page; it is not one of upstream LVA's commands.
const PANEL_COMMAND = 'smartamp_panel'

interface PanelStatus {
    state: PanelState
    brightness: number
    auto: boolean
}

export class PanelReport {
    readonly #model: ControlModel
    readonly #lva: LvaSender
    readonly #brightness: BrightnessControls
    #reported: PanelStatus | null = null

    constructor({model, lva, brightness}: {model: ControlModel; lva: LvaSender; brightness: BrightnessControls}) {
        this.#model = model
        this.#lva = lva
        this.#brightness = brightness
    }

    update(reconnected = false): void {
        const {panel: state, brightness} = this.#model.state
        const auto = this.#brightness.auto
        const previous = this.#reported
        if (!reconnected && previous?.state === state && previous.brightness === brightness && previous.auto === auto) return
        const status = {state, brightness, auto}
        this.#reported = status
        this.#lva.send(PANEL_COMMAND, status)
    }
}
