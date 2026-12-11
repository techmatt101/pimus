import {runHaCommand, timerLength} from '../../actions/catalog.mjs'
import {DurationDial} from '../dials/duration-dial.mjs'
import {TimerDial} from '../dials/timer-dial.mjs'
import type {IconName} from '../icon-set.mjs'
import type {ControllerServices} from '../layout.mjs'
import type {Tile} from '../tile.mjs'
import {TimerPresetTile} from '../tiles/timer-preset-tile.mjs'
import {TimerTile} from '../tiles/timer-tile.mjs'
import {back, type Feature, key, row} from './feature.mjs'

const TIMER_SECONDS = 5 * 60

const PRESET_SECONDS = [10 * 60, 15 * 60, 30 * 60, 60 * 60]

export function timer({ha, model, lva, clock, room}: Pick<ControllerServices, 'ha' | 'model' | 'lva' | 'clock' | 'room'>): Feature | null {
    const {satellite} = room
    if (!satellite) return null
    const start = (seconds: number): void => runHaCommand('timer_start', {ha, entity: satellite, data: timerLength(seconds)})
    const length = new DurationDial('LENGTH', TIMER_SECONDS, {onConfirm: start, onChange: () => model.notify()})
    const timerKey = (label: string, color: string, icon: IconName, run: () => void): Tile => key(model, label, color, {run}, icon)
    return {
        key: new TimerTile(model, lva, clock, {page: 'TIMER'}),
        pages: [{
            name: 'TIMER',
            grid: [
                row(
                    back(),
                    timerKey('Start', '#3e2000', 'timer', () => start(length.seconds)),
                    // Silenced over LVA, not Home Assistant, so the room goes quiet without a round trip.
                    timerKey('Cancel', '#37474f', 'alert', () => (model.state.timer?.ringing
                        ? lva.send('stop_timer_ringing')
                        : runHaCommand('timer_cancel', {ha, entity: satellite}))),
                    timerKey('Resume', '#2a2410', 'play', () => runHaCommand('timer_resume', {ha, entity: satellite})),
                ),
                row(...PRESET_SECONDS.map((seconds) => new TimerPresetTile({seconds, start}))),
            ],
            controls: [length, new TimerDial(model, clock)],
        }],
    }
}
