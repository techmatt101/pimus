import {drawBar, drawText, fittingSize, type Surface} from '../surface.mjs'
import {DIAL_ZONE_WIDTH, type Screen} from './screen.mjs'
import type {Dial} from '../dial.mjs'
import {soonest} from '../frames.mjs'

const BACKDROP = '#000000'
const DIVIDER = '#1c262d'
const LABEL_COLOR = '#80deea'
const LABEL_SIZES = [18, 16, 14]
const LABEL_Y = 18
const VALUE_SIZES = [40, 34, 28, 22]
const VALUE_Y = 52
const INSET = 14
const BAR_Y = 84
const BAR_HEIGHT = 6
const BAR_COLOR = '#26c6da'
const BAR_TRACK = '#1c2b33'

/** The stage inside a folder: each of the folder's controls over the knob that turns it. */
export class ControlsScreen implements Screen {
    #controls: readonly (Dial | null)[] = []

    show(controls: readonly (Dial | null)[]): void {
        this.#controls = controls
    }

    tickMilliseconds(): number | undefined {
        return soonest(this.#controls.map((control) => control?.tickMilliseconds?.()))
    }

    draw(surface: Surface): void {
        surface.fill(BACKDROP)
        for (let left = 0, index = 0; left < surface.width; left += DIAL_ZONE_WIDTH, index += 1) {
            const control = this.#controls[index]
            if (control && control.available?.() !== false) drawZone(surface, control, left)
            if (left > 0) {
                surface.ctx.fillStyle = DIVIDER
                surface.ctx.fillRect(left, 0, 1, surface.height)
            }
        }
    }
}

function drawZone(surface: Surface, control: Dial, left: number): void {
    const center = left + DIAL_ZONE_WIDTH / 2
    const width = DIAL_ZONE_WIDTH - INSET * 2
    const value = control.detail()
    drawText(surface, control.label, {x: center, y: LABEL_Y, size: fittingSize(control.label, LABEL_SIZES, width), color: LABEL_COLOR, maxWidth: width})
    drawText(surface, value, {x: center, y: VALUE_Y, size: fittingSize(value, VALUE_SIZES, width), maxWidth: width})

    const level = control.level?.()
    if (level === undefined) return
    const color = control.levelColor?.() ?? BAR_COLOR
    drawBar(surface, level, {x: left + INSET, y: BAR_Y, width, height: BAR_HEIGHT, color, track: BAR_TRACK, rounded: true})
}
