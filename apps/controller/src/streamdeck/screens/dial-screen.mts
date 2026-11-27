import {fittingSize, type Surface, verticalGradient} from '../surface.mjs'
import {drawStripBar, drawStripLine, type Screen, STRIP_MARGIN} from './screen.mjs'
import type {Dial} from '../dial.mjs'

const VALUE_SIZES = [62, 52, 42, 34]
const VALUE_CENTER = 60
const LABEL_SIZE = 20
const LABEL_CENTER = 15
const LABEL_COLOR = '#80deea'
const BACKDROP = ['#1d2d38', '#101a21'] as const

/** The strip calls `show` before drawing. */
export class DialScreen implements Screen {
    #dial: Dial | undefined
    #phase = 0

    show(dial: Dial): void {
        this.#dial = dial
    }

    draw(surface: Surface, deltaTime: number): void {
        surface.fill(verticalGradient(surface, BACKDROP[0], BACKDROP[1]))
        const dial = this.#dial
        if (!dial) return

        this.#phase += deltaTime
        const value = dial.detail()
        drawStripLine(surface, dial.label, {
            centerY: LABEL_CENTER,
            size: LABEL_SIZE,
            color: LABEL_COLOR,
            phase: this.#phase,
        })
        drawStripLine(surface, value, {
            centerY: VALUE_CENTER,
            size: fittingSize(value, VALUE_SIZES, surface.width - STRIP_MARGIN * 2),
            phase: this.#phase,
        })

        const level = dial.level?.()
        if (level !== undefined) drawStripBar(surface, level, {color: '#26c6da', track: '#22333d'})
    }
}
