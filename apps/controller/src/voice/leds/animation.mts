import {LED_COUNT, type LedSignals} from '../../types.mjs'

export interface SignalDemand {
    mic: boolean
    speech: boolean
}

export const NO_SIGNALS: SignalDemand = {mic: false, speech: false}

// Frames derive from `nowMs` and the signals, never retained state, so a missed tick cannot drift.
export interface LedAnimation {
    readonly framePeriodMs?: number

    readonly demand?: SignalDemand

    ring(nowMs: number, signals: LedSignals): readonly number[] | null
}

export const silentSignals: LedSignals = {
    micLevel: () => 0,
    micDirection: () => null,
    speechLevel: () => 0,
}

export const TAU = Math.PI * 2

export const uniformRing = (color: number): number[] => Array<number>(LED_COUNT).fill(color)
