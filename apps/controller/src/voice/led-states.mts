// Keys are LVA event names, plus the controller's own starting, muted, and disconnected.

import type {LedAnimation} from './leds/animation.mjs'
import {Blink} from './leds/blink.mjs'
import {Dark} from './leds/dark.mjs'
import {Flash} from './leds/flash.mjs'
import {ListenWave} from './leds/listen-wave.mjs'
import {Pulse} from './leds/pulse.mjs'
import {SpeechPulse} from './leds/speech-pulse.mjs'
import {Spin} from './leds/spin.mjs'
import {Solid} from './leds/solid.mjs'
import type {ProvisioningStatus} from '../types.mjs'

export const VOICE_LED_STATES: ReadonlyMap<string, LedAnimation> = new Map(Object.entries({
    idle: new Dark(),
    starting: new Spin(['#ff8000', '#92ff37']),
    wake_word_detected: new Pulse('#00bcd4'),
    listening: new ListenWave('#001018', '#0066ff', '#9df6ff'),
    transcribing: new Spin(['#9df6ff', '#0066ff']),
    thinking: new Spin(['#aa00ff', '#0066ff'], { direction: "counter-clockwise" }),
    tts_speaking: new SpeechPulse('#ffffff'),
    timer_ticking: new Solid('#ffab00'),
    timer_ringing: new Blink('#ff6d00'),
    muted: new Solid('#d50000'),
    disconnected: new Pulse('#d50000'),
    pipeline_error: new Blink('#ff1744'),
}))

export const conversationEndedFace = (startedAt: number): Flash =>
    new Flash('#00c853', startedAt)

export const PROVISIONING_FACES: Readonly<Record<ProvisioningStatus, LedAnimation>> = {
    updating: new Blink('#ffab00', 1600),
    stalled: new Blink('#ff6d00', 1600),
    failed: new Blink('#d50000', 1600),
}
