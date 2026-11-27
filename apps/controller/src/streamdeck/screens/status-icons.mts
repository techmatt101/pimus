import {drawIcon, type Surface} from '../surface.mjs'
import type {IconName} from '../icon-set.mjs'
import type {ControlModel} from '../../state.mjs'

const OK_COLOR = '#607d8b'
const ALERT_COLOR = '#ef5350'
const INPUT_COLOR = '#26c6da'

const FLASH_PERIOD_MILLISECONDS = 1000
const FLASH_FLOOR = 0.12
export const STATUS_FLASH_FRAME_MILLISECONDS = 60

interface StatusSlot {
    icon: IconName
    color: string
    fault: boolean
    muted: boolean
}

function slots(model: ControlModel): StatusSlot[] {
    const {health, micMuted} = model.state
    const volMuted = model.audio.volMuted === true
    return [
        {icon: 'wifi', color: OK_COLOR, fault: !health.network || !health.ha, muted: false},
        {icon: micMuted ? 'micOff' : 'mic', color: OK_COLOR, fault: false, muted: micMuted},
        {icon: volMuted ? 'volumeMute' : 'volume', color: OK_COLOR, fault: !health.audio, muted: volMuted},
        sourceSlot(model),
    ]
}

// The VBUS-blocked gadget port never reports an unplug, so USB counts only while it streams.
function sourceSlot(model: ControlModel): StatusSlot {
    if (model.state.health.usbPlayback) return {icon: 'usb', color: INPUT_COLOR, fault: false, muted: false}
    if (model.audio.sources.aux?.enabled) return {icon: 'cable', color: INPUT_COLOR, fault: false, muted: false}
    return {icon: 'home', color: OK_COLOR, fault: false, muted: false}
}

export function hasFault(model: ControlModel): boolean {
    return slots(model).some((slot) => slot.fault)
}

export interface StatusColumnOptions {
    x: number
    size: number
    gap: number
    phase: number
    /** Draw faults as healthy, while the start-up face is already showing what is pending. */
    quiet: boolean
}

function faultOpacity(phase: number): number {
    const step = (phase % FLASH_PERIOD_MILLISECONDS) / FLASH_PERIOD_MILLISECONDS
    return FLASH_FLOOR + (1 - FLASH_FLOOR) * (0.5 + 0.5 * Math.cos(step * 2 * Math.PI))
}

export function drawStatusColumn(surface: Surface, model: ControlModel, {x, size, gap, phase, quiet}: StatusColumnOptions): void {
    const column = slots(model)
    let y = (surface.height - column.length * size - (column.length - 1) * gap) / 2 + size / 2
    for (const slot of column) {
        const fault = slot.fault && !quiet
        drawIcon(surface, slot.icon, {
            x,
            y,
            size,
            color: fault || slot.muted ? ALERT_COLOR : slot.color,
            opacity: fault ? faultOpacity(phase) : undefined,
        })
        y += size + gap
    }
}
