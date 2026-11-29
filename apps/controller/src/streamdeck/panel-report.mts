import type {ControlModel} from '../state.mjs'
import type {LvaSender, PanelState} from '../types.mjs'

// The launcher adapter (smartamp_ha_device.py) takes this off the peripheral socket and shows it on the
// amp's Home Assistant device page; it is not one of upstream LVA's commands.
const PANEL_COMMAND = 'smartamp_panel'

export class PanelReport {
    readonly #model: ControlModel
    readonly #lva: LvaSender
    #reported: PanelState | null = null

    constructor({model, lva}: {model: ControlModel; lva: LvaSender}) {
        this.#model = model
        this.#lva = lva
    }

    update(): void {
        // A reconnected assistant is a restarted one that has never been told.
        if (this.#model.state.assist === 'DISCONNECTED') {
            this.#reported = null
            return
        }
        const panel = this.#model.state.panel
        if (panel === this.#reported) return
        this.#reported = panel
        this.#lva.send(PANEL_COMMAND, {state: panel})
    }
}
