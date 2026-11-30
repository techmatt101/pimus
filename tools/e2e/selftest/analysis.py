"""What `smartamp-selftest tune` measures, as pure functions of recordings.

The tool records two of the array's internal signals at once by pointing its
output mux at them - a microphone and the reference, or a microphone and the
ASR output - and, on any array, the processed output with the reference and
with it withheld. Everything it concludes is worked out here, with no I/O, so
it can be checked against synthetic signals. These are the routines the
October 2026 campaign on office-amp settled the inventory values with,
translated as they were: samples stay in 16-bit counts, as the campaign's
scripts held them, so every threshold and epsilon below is theirs.

Lags are 16 kHz samples, and positive means the reference leads the
microphone, which is where the canceller needs it.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from .audio import expected_gain_db, to_db


Signal = NDArray[np.float64]

FULL_SCALE = 32768.0
# A sample within 0.1 dB of full scale counts as clipped.
CLIP_COUNTS = 32767 * 10 ** (-0.1 / 20)
# What a level of digital silence reads as; finite, so a report stays JSON.
TINY = 1e-12
SILENCE_DB = 20.0 * math.log10(TINY)

# The onset search works on 10 ms energy frames, smoothed over five.
ONSET_FRAMES_PER_SECOND = 100
ONSET_SMOOTHING = 5
ONSET_SUSTAIN = 10
# Lags this close to the best one belong to its peak, not to a rival.
PEAK_HALF_WIDTH = 8
CANCELLATION_FRAME_SECONDS = 0.25

# The reference must lead every microphone's echo; XMOS wants it 0 to 40
# samples ahead, and the campaign settled on 32 for the earliest microphone.
# The lead is not a constant of the hardware: the array's USB playback
# buffer takes most of a minute to settle each time the reference stream
# starts (tune.py waits it out), and even then office-amp measured the same
# microphone at +17 and +32 on different days and +43 after a chip reboot
# with the register only 15 lower. A register
# change smaller than that jitter would be chasing noise, so the deployed
# value is kept while the lead stays inside a one-millisecond band.
TARGET_LEAD = 32
LEAD_TOLERANCE = 16
SYS_DELAY_RANGE = (-64.0, 256.0)
# The amplifier's output buffer is counted in 48 kHz frames, the register in
# 16 kHz samples: three frames of headroom move the reference one sample.
FRAMES_PER_SAMPLE = 3

# XMOS's procedure: the reference peaks just under full scale at the loudest
# playback, the microphones about 6 dB below it.
REFERENCE_TARGET_DB = -1.0
MIC_TARGET_DB = -7.0
# A peak of noise moves by half a decibel between runs, and the deployed
# gains were chosen by hand; within this of the target a gain is kept.
GAIN_TOLERANCE_DB = 1.5
# XMOS documents no range for the two gains; these bound what a broken
# measurement could ever recommend.
GAIN_RANGE = (0.01, 1000.0)

OCTAVES_HZ = (60, 125, 250, 500, 1000, 2000, 4000)
PSD_SIZE = 1024


def load_s16_stereo(data: bytes) -> Signal:
    """Interleaved s16le stereo as an (n, 2) array of counts."""
    frames = len(data) // 4
    samples = np.ndarray((frames, 2), dtype="<i2", buffer=data[:frames * 4])
    return samples.astype(np.float64)


def db(value: float) -> float:
    return 20.0 * math.log10(max(value, TINY))


def peak_db(signal: Signal) -> float:
    if signal.size == 0:
        return SILENCE_DB
    return db(float(np.max(np.abs(signal))) / FULL_SCALE)


def rms_db(signal: Signal) -> float:
    if signal.size == 0:
        return SILENCE_DB
    return db(math.sqrt(float(np.mean(signal**2))) / FULL_SCALE)


def clip_count(signal: Signal) -> int:
    return int((np.abs(signal) >= CLIP_COUNTS).sum())


def frame_rms_db(signal: Signal, rate: int, frame_s: float = CANCELLATION_FRAME_SECONDS) -> Signal:
    """The level of each whole frame, in dBFS."""
    hop = int(rate * frame_s)
    count = len(signal) // hop if hop > 0 else 0
    if count == 0:
        return np.zeros(0, dtype=np.float64)
    frames = signal[: count * hop].reshape(count, hop)
    levels: Signal = 20.0 * np.log10(np.sqrt(np.mean(frames**2, axis=1)) / FULL_SCALE + TINY)
    return levels


def percentile(values: Signal, q: float) -> float:
    """numpy's default, linearly interpolated percentile, written out
    because np.percentile's overloads are partly untyped."""
    if values.size == 0:
        return SILENCE_DB
    ordered = np.sort(values)
    position = q / 100.0 * (ordered.size - 1)
    below = math.floor(position)
    above = min(below + 1, ordered.size - 1)
    low, high = float(ordered[below]), float(ordered[above])
    return low + (high - low) * (position - below)


def median_db(levels: Signal) -> float:
    return float(np.median(levels)) if levels.size else SILENCE_DB


@dataclass(frozen=True)
class Onset:
    index: int
    found: bool
    floor_db: float
    top_db: float


def onset(signal: Signal, rate: int, lo: float, hi: float) -> Onset:
    """Where the stimulus starts: the first sustained 100 ms rise above the
    quiet floor between `lo` and `hi` seconds, or `lo` + 0.6 s if none."""
    per_second = ONSET_FRAMES_PER_SECOND
    hop = rate // per_second
    count = len(signal) // hop
    if count == 0:
        return Onset(int((lo + 0.6) * rate), False, SILENCE_DB, SILENCE_DB)
    energy = np.mean(signal[: count * hop].reshape(count, hop) ** 2, axis=1)
    smooth = np.convolve(energy, np.ones(ONSET_SMOOTHING) / ONSET_SMOOTHING, mode="same")
    level: Signal = 10.0 * np.log10(smooth + 1e-9)
    first = max(0, int((lo - 2.5) * per_second))
    last = max(10, int((lo - 0.5) * per_second))
    quiet = level[first:last]
    base = float(np.median(quiet if quiet.size else level[:10]))
    start = int(lo * per_second)
    if count > int(hi * per_second):
        top = percentile(level[start:], 75)
    else:
        top = percentile(level, 90)
    threshold = base + min(6.0, max(2.0, (top - base) / 2))
    to_dbfs = 20.0 * math.log10(FULL_SCALE)
    for index in range(start, min(count, int(hi * per_second))):
        if bool((level[index:index + ONSET_SUSTAIN] > threshold).all()):
            return Onset(index * hop, True, base - to_dbfs, top - to_dbfs)
    return Onset(int((lo + 0.6) * rate), False, base - to_dbfs, top - to_dbfs)


@dataclass(frozen=True)
class Lag:
    samples: int
    sharpness: float


def lag(mic: Signal, ref: Signal, max_lag: int = 2000, phat: bool = True) -> Lag:
    """How far `ref` leads `mic`, by FFT cross-correlation. PHAT weighting
    whitens the spectrum so the peak is one sample wide whatever the room
    did to the colour; sharpness is the peak over its tallest rival."""
    size = 1 << int(math.ceil(math.log2(max(2, 2 * len(mic)))))
    spectrum = np.fft.rfft(mic, size) * np.conj(np.fft.rfft(ref, size))
    if phat:
        spectrum = spectrum / (np.abs(spectrum) + 1e-9)
    correlation = np.fft.irfft(spectrum, size)
    lags = np.arange(-max_lag, max_lag + 1)
    values = np.abs(correlation[lags % size])
    best = int(values.argmax())
    away = np.abs(lags - lags[best]) > PEAK_HALF_WIDTH
    rival = float(np.max(values[away])) if bool(away.any()) else 0.0
    return Lag(int(lags[best]), float(values[best]) / (rival + 1e-30))


def lag_track(mic: Signal, ref: Signal, rate: int, window_s: float) -> list[Lag]:
    """The lag of each whole window in turn: two halves give the drift."""
    step = int(window_s * rate)
    if step <= 0:
        return []
    return [
        lag(mic[start:start + step], ref[start:start + step])
        for start in range(0, len(mic) - step + 1, step)
    ]


@dataclass(frozen=True)
class Cancellation:
    """The campaign's cancellation summary: levels are medians of 0.25 s
    frames, the floor before the stimulus, converged 5 to 9.8 s into it."""

    onset_s: float
    mic_floor_db: float
    asr_floor_db: float
    mic_first_db: float
    asr_first_db: float
    mic_converged_db: float
    asr_converged_db: float
    mic_peak_db: float
    asr_peak_db: float
    leak_db: float
    mic_rise_db: float
    suppression_db: float


def _window(signal: Signal, rate: int, start_s: float, end_s: float) -> Signal:
    return signal[max(0, int(start_s * rate)):max(0, int(end_s * rate))]


def cancellation(mic: Signal, asr: Signal, rate: int, onset_index: int, *,
                 floor_start_s: float = 1.0, peak_seconds: float = 10.0) -> Cancellation:
    at = onset_index / rate

    def floor(signal: Signal) -> float:
        return median_db(frame_rms_db(_window(signal, rate, floor_start_s, at - 0.5), rate))

    def converged(signal: Signal) -> float:
        return median_db(frame_rms_db(_window(signal, rate, at + 5.0, at + 9.8), rate))

    def first(signal: Signal) -> float:
        segment = signal[onset_index:onset_index + rate]
        if segment.size == 0:
            return SILENCE_DB
        return 20.0 * math.log10(math.sqrt(float(np.mean(segment**2))) / FULL_SCALE + TINY)

    def peak(signal: Signal) -> float:
        segment = signal[onset_index:onset_index + int(peak_seconds * rate)]
        if segment.size == 0:
            return SILENCE_DB
        return 20.0 * math.log10(float(np.max(np.abs(segment))) / FULL_SCALE + TINY)

    mic_floor, asr_floor = floor(mic), floor(asr)
    mic_converged, asr_converged = converged(mic), converged(asr)
    leak = asr_converged - asr_floor
    rise = mic_converged - mic_floor
    return Cancellation(
        onset_s=at,
        mic_floor_db=mic_floor,
        asr_floor_db=asr_floor,
        mic_first_db=first(mic),
        asr_first_db=first(asr),
        mic_converged_db=mic_converged,
        asr_converged_db=asr_converged,
        mic_peak_db=peak(mic),
        asr_peak_db=peak(asr),
        leak_db=leak,
        mic_rise_db=rise,
        suppression_db=rise - leak,
    )


@dataclass(frozen=True)
class SettlingWindow:
    start_s: float
    end_s: float
    mic_db: float
    asr_db: float
    leak_db: float
    suppression_db: float


def settling(mic: Signal, asr: Signal, rate: int, onset_index: int, summary: Cancellation,
             spans: list[tuple[float, float]]) -> list[SettlingWindow]:
    """How the cancellation develops over a long stimulus, window by window,
    against the floor the summary found."""
    at = onset_index / rate
    windows: list[SettlingWindow] = []
    for start, end in spans:
        mic_db = median_db(frame_rms_db(_window(mic, rate, at + start, at + end), rate))
        asr_db = median_db(frame_rms_db(_window(asr, rate, at + start, at + end), rate))
        leak = asr_db - summary.asr_floor_db
        windows.append(SettlingWindow(start, end, mic_db, asr_db, leak,
                                      (mic_db - summary.mic_floor_db) - leak))
    return windows


@dataclass(frozen=True)
class OctaveBand:
    low_hz: int
    high_hz: int
    mic_db: float
    residual_db: float
    mic_rise_db: float
    residual_leak_db: float
    suppression_db: float


def _psd(segment: Signal) -> Signal:
    window = np.hanning(PSD_SIZE)
    starts = np.arange(0, len(segment) - PSD_SIZE, PSD_SIZE // 2)
    if starts.size == 0:
        return np.zeros(PSD_SIZE // 2 + 1, dtype=np.float64)
    frames = segment[starts[:, None] + np.arange(PSD_SIZE)] * window
    power: Signal = np.mean(np.abs(np.fft.rfft(frames, axis=1)) ** 2, axis=0)
    return power


def octave_suppression(mic: Signal, residual: Signal, rate: int, onset_index: int,
                       start_s: float, end_s: float,
                       quiet: tuple[float, float] = (-2.5, -0.5)) -> list[OctaveBand]:
    """Per-octave suppression between `start_s` and `end_s` after the onset,
    each band's rise over the quiet before it: microphone rise less residual
    leak, so a band the room itself is loud in does not flatter the result."""
    def span(signal: Signal, start: float, end: float) -> Signal:
        return signal[max(0, onset_index + int(start * rate)):max(0, onset_index + int(end * rate))]

    frequencies = np.fft.rfftfreq(PSD_SIZE, 1.0 / rate)
    loud_mic, loud_residual = _psd(span(mic, start_s, end_s)), _psd(span(residual, start_s, end_s))
    quiet_mic, quiet_residual = _psd(span(mic, *quiet)), _psd(span(residual, *quiet))
    bands: list[OctaveBand] = []
    for low in OCTAVES_HZ:
        mask = (frequencies >= low) & (frequencies < 2 * low)
        a, b, c, d = (10.0 * math.log10(float(np.sum(power[mask])) + 1e-12)
                      for power in (loud_mic, loud_residual, quiet_mic, quiet_residual))
        bands.append(OctaveBand(low, 2 * low, a, b, a - c, b - d, (a - c) - (b - d)))
    return bands


# The reference check reads the programme a beat at a time: it pulses twice a
# second, so a half-second frame holds one whole pulse wherever it starts.
REFERENCE_FRAME_SECONDS = 0.5


@dataclass(frozen=True)
class ReferenceTake:
    """The processed output over one playing of the programme: the floor
    before it, and its level and peak over the window the comparison is read
    from, as medians of half-second frames. `tap_*` are the DSP's own
    reference tap over the same two spans, on an array that has one."""

    floor_db: float
    level_db: float
    peak_db: float
    tap_floor_db: float | None
    tap_db: float | None


@dataclass(frozen=True)
class ReferenceWindow:
    start_s: float
    end_s: float
    with_db: float
    without_db: float
    removed_db: float


@dataclass(frozen=True)
class ReferenceBand:
    low_hz: int
    high_hz: int
    with_db: float
    without_db: float
    removed_db: float


@dataclass(frozen=True)
class ReferenceComparison:
    """The same programme recorded twice off the processed output, once with
    the far-end reference reaching the canceller and once with it withheld.
    `rise_db` is how far the echo stood over the quiet with nothing
    cancelling it, which is all the room the comparison has; `removed_db` is
    what having the reference took off it."""

    onset_s: float
    onset_found: bool
    window: tuple[float, float]
    with_reference: ReferenceTake
    without_reference: ReferenceTake
    rise_db: float
    removed_db: float
    windows: list[ReferenceWindow]
    octaves: list[ReferenceBand]


def reference_comparison(with_reference: Signal, without_reference: Signal, rate: int,
                         expected_onset_s: float, window: tuple[float, float],
                         spans: list[tuple[float, float]], *,
                         with_tap: Signal | None = None,
                         without_tap: Signal | None = None) -> ReferenceComparison:
    """What the reference is worth to the canceller. Both takes follow the
    same timed procedure, so one onset serves both: the one found where the
    echo is plainest, in the take with nothing cancelling it. Everything else
    the array does to its output - beamforming, noise suppression, gain
    control - is in both takes alike; the gain control turns up whatever is
    left, so the difference understates the canceller, and a gain control
    that levels its output can hide it altogether. The octaves still show
    whether the two takes differ."""
    found = onset(without_reference, rate, expected_onset_s - 0.5, expected_onset_s + 1.5)
    at = found.index / rate

    def level(signal: Signal, start_s: float, end_s: float) -> float:
        return median_db(frame_rms_db(_window(signal, rate, start_s, end_s), rate, REFERENCE_FRAME_SECONDS))

    def take(processed: Signal, tap: Signal | None) -> ReferenceTake:
        loud = (at + window[0], at + window[1])
        quiet = (1.0, at - 0.5)
        return ReferenceTake(
            floor_db=level(processed, *quiet),
            level_db=level(processed, *loud),
            peak_db=peak_db(_window(processed, rate, *loud)),
            tap_floor_db=level(tap, *quiet) if tap is not None else None,
            tap_db=level(tap, *loud) if tap is not None else None,
        )

    with_take, without_take = take(with_reference, with_tap), take(without_reference, without_tap)
    windows: list[ReferenceWindow] = []
    for start, end in spans:
        with_db = level(with_reference, at + start, at + end)
        without_db = level(without_reference, at + start, at + end)
        windows.append(ReferenceWindow(start, end, with_db, without_db, without_db - with_db))

    frequencies = np.fft.rfftfreq(PSD_SIZE, 1.0 / rate)
    with_power = _psd(_window(with_reference, rate, at + window[0], at + window[1]))
    without_power = _psd(_window(without_reference, rate, at + window[0], at + window[1]))
    # Counts squared through a Hann window, as octave_suppression leaves
    # them: only the difference between the two takes means anything.
    octaves: list[ReferenceBand] = []
    for low in OCTAVES_HZ:
        mask = (frequencies >= low) & (frequencies < 2 * low)
        with_db, without_db = (10.0 * math.log10(float(np.sum(power[mask])) + 1e-12)
                               for power in (with_power, without_power))
        octaves.append(ReferenceBand(low, 2 * low, with_db, without_db, without_db - with_db))

    return ReferenceComparison(
        onset_s=at,
        onset_found=found.found,
        window=window,
        with_reference=with_take,
        without_reference=without_take,
        rise_db=without_take.level_db - without_take.floor_db,
        removed_db=without_take.level_db - with_take.level_db,
        windows=windows,
        octaves=octaves,
    )


@dataclass(frozen=True)
class DelayRecommendation:
    sys_delay: int
    output_headroom_frames: int
    measured_lag: int
    predicted_lag: int
    kept: bool
    note: str


def recommend_delay(measured_lag: int, sys_delay: int, headroom_frames: int, *,
                    target: int = TARGET_LEAD, lo: int = int(SYS_DELAY_RANGE[0]),
                    hi: int = int(SYS_DELAY_RANGE[1]),
                    tolerance: int = LEAD_TOLERANCE) -> DelayRecommendation:
    """The register and output headroom that move the measured lead to the
    target. The register trims first; past either end of its range, the
    output buffer takes the rest - less headroom when the reference leads
    too far, more when it is late."""
    if abs(measured_lag - target) <= tolerance:
        return DelayRecommendation(sys_delay, headroom_frames, measured_lag, measured_lag, True,
                                   f"within {tolerance} samples of the target")
    wanted = sys_delay + (measured_lag - target)
    register = min(hi, max(lo, wanted))
    overflow = wanted - register
    headroom = headroom_frames - FRAMES_PER_SAMPLE * overflow
    note = ""
    if overflow > 0:
        note = f"the register stops at {hi}; {FRAMES_PER_SAMPLE * overflow} frames less output headroom"
    elif overflow < 0:
        note = f"the register stops at {lo}; {-FRAMES_PER_SAMPLE * overflow} frames more output headroom"
    if headroom < 0:
        note = "the output headroom cannot go below zero, so the reference still leads too far"
        headroom = 0
    predicted = measured_lag + (sys_delay - register) + round((headroom - headroom_frames) / FRAMES_PER_SAMPLE)
    return DelayRecommendation(register, headroom, measured_lag, predicted, False, note)


@dataclass(frozen=True)
class GainRecommendation:
    reference_gain: float
    mic_gain: float
    # Each tap's worst-case peak - bus at 100%, full-scale programme - at the
    # gain it was measured with, then at the recommended one.
    reference_worst_db: float
    mic_worst_db: float
    reference_expected_db: float
    mic_expected_db: float
    reference_kept: bool
    mic_kept: bool


def worst_case_offset_db(level: int, amplitude: float) -> float:
    """How much louder a tap gets from a measurement at `level` percent with
    noise peaking at `amplitude` to the bus at 100% and full-scale programme."""
    return (expected_gain_db(100) - expected_gain_db(level)) + (0.0 - to_db(amplitude))


def recommend_gains(ref_peak_db: float, mic_peak_db: float, ref_gain: float, mic_gain: float,
                    level: int, amplitude: float, *, far_extgain_db: float = 0.0,
                    reference_range: tuple[float, float] = GAIN_RANGE,
                    mic_range: tuple[float, float] = GAIN_RANGE,
                    tolerance_db: float = GAIN_TOLERANCE_DB) -> GainRecommendation:
    """The gains that land the worst case on XMOS's targets.

    `far_extgain_db` is AEC_FAR_EXTGAIN during the measurement: the firmware
    attenuates the reference by it inside the chip, and the tuning service
    holds it at 0 dB, so a reading taken under it is corrected back up.
    """
    offset = worst_case_offset_db(level, amplitude)
    reference_worst = ref_peak_db + offset - far_extgain_db
    mic_worst = mic_peak_db + offset
    reference, reference_kept = _scaled(ref_gain, reference_worst, REFERENCE_TARGET_DB,
                                        tolerance_db, reference_range)
    mic, mic_kept = _scaled(mic_gain, mic_worst, MIC_TARGET_DB, tolerance_db, mic_range)
    return GainRecommendation(
        reference_gain=reference,
        mic_gain=mic,
        reference_worst_db=reference_worst,
        mic_worst_db=mic_worst,
        reference_expected_db=reference_worst + db(reference / ref_gain),
        mic_expected_db=mic_worst + db(mic / mic_gain),
        reference_kept=reference_kept,
        mic_kept=mic_kept,
    )


def _scaled(gain: float, worst_db: float, target_db: float, tolerance_db: float,
            limits: tuple[float, float]) -> tuple[float, bool]:
    if abs(worst_db - target_db) <= tolerance_db:
        return gain, True
    wanted = round(gain * 10 ** ((target_db - worst_db) / 20.0), 2)
    return min(limits[1], max(limits[0], wanted)), False


# What `smartamp-selftest listen` measures: a talker played from a second
# loudspeaker, alone and then over music from the amp. The recordings are a
# microphone before the canceller and the ASR output after it, and the same
# speech track is played in every scene, so a scene's take can be laid over
# the quiet room's take of the same words.

# Where speech carries its intelligibility. Music measured full-band is
# mostly bass the recogniser never weighs, which would flatter anything
# with a high-pass in it.
SPEECH_BAND_HZ = (200.0, 4000.0)
BAND_EDGE_OCTAVES = 0.25
# A room smears the track's correlation peak over tens of milliseconds;
# rivals nearer than this belong to the peak.
ALIGN_PEAK_SECONDS = 0.05
# The comparison of two takes is made in windows this long, 32 ms at 16 kHz:
# long enough to hold whatever filter the DSP put between them (a different
# beam, the canceller's own path) and short enough for an utterance to hold
# a hundred of them. Fewer than PROJECT_MIN_WINDOWS says nothing.
PROJECT_WINDOW = 512
PROJECT_MIN_WINDOWS = 16


def speech_band(signal: Signal, rate: int, band: tuple[float, float] = SPEECH_BAND_HZ) -> Signal:
    """`signal` with everything outside the speech band removed, zero-phase,
    with raised-cosine edges a quarter octave wide so nothing rings."""
    if signal.size == 0:
        return signal
    spectrum = np.fft.rfft(signal)
    frequencies: Signal = np.fft.rfftfreq(len(signal), 1.0 / rate)
    low, high = band
    ratio = 2.0 ** BAND_EDGE_OCTAVES
    rise: Signal = np.minimum(np.maximum((frequencies - low / ratio) / (low - low / ratio), 0.0), 1.0)
    fall: Signal = np.minimum(np.maximum((high * ratio - frequencies) / (high * ratio - high), 0.0), 1.0)
    mask: Signal = 0.25 * (1.0 - np.cos(np.pi * rise)) * (1.0 - np.cos(np.pi * fall))
    filtered: Signal = np.fft.irfft(spectrum * mask, len(signal))
    return filtered


@dataclass(frozen=True)
class Alignment:
    """Where a known track starts in a recording of it, in samples, and how
    far the correlation peak stands over its tallest rival."""

    offset: int
    sharpness: float


def align(recording: Signal, track: Signal, rate: int, max_offset_s: float) -> Alignment:
    """Finds `track` in `recording` by cross-correlating the whole of both.
    A first difference flattens speech and music alike, and the length does
    the rest: half a minute of speech is found under music far louder than
    it, where no single word would be."""
    if recording.size < 2 or track.size < 2:
        return Alignment(0, 0.0)
    heard, known = np.diff(recording), np.diff(track)
    size = 1 << int(math.ceil(math.log2(len(heard) + len(known))))
    correlation = np.fft.irfft(np.fft.rfft(heard, size) * np.conj(np.fft.rfft(known, size)), size)
    limit = max(1, min(int(max_offset_s * rate), len(heard)))
    values = np.abs(correlation[:limit])
    best = int(values.argmax())
    away = np.abs(np.arange(limit) - best) > int(ALIGN_PEAK_SECONDS * rate)
    rival = float(np.max(values[away])) if bool(away.any()) else 0.0
    return Alignment(best, float(values[best]) / (rival + 1e-30))


def align_takes(take: Signal, clean: Signal, rate: int, max_shift_s: float) -> Alignment:
    """How many samples later `take` holds what `clean` holds, either way
    round. Two recordings of one track through one room share its echoes,
    so they correlate far more sharply than either does with the track's
    file, and the speech is found under music that hides it from `align`."""
    if take.size < 2 or clean.size < 2:
        return Alignment(0, 0.0)
    heard, known = np.diff(take), np.diff(clean)
    size = 1 << int(math.ceil(math.log2(len(heard) + len(known))))
    correlation = np.fft.irfft(np.fft.rfft(heard, size) * np.conj(np.fft.rfft(known, size)), size)
    limit = max(1, min(int(max_shift_s * rate), len(heard) - 1, len(known) - 1))
    values = np.abs(np.concatenate([correlation[-limit:], correlation[:limit + 1]]))
    best = int(values.argmax())
    away = np.abs(np.arange(len(values)) - best) > int(ALIGN_PEAK_SECONDS * rate)
    rival = float(np.max(values[away])) if bool(away.any()) else 0.0
    return Alignment(best - limit, float(values[best]) / (rival + 1e-30))


@dataclass(frozen=True)
class Projection:
    """How much of a clean take survives in another take of the same words.
    `kept_db` is the gain the clean take is found at (0 is untouched, negative
    is speech the processing removed), `sdr_db` the ratio of that speech to
    everything else in the take - music, residual echo, and whatever the
    processing did to the speech that a filter cannot undo - and
    `similarity` the share of the take's amplitude that is that speech."""

    kept_db: float
    sdr_db: float
    similarity: float


def project(take: Signal, clean: Signal, rate: int,
            band: tuple[float, float] = SPEECH_BAND_HZ) -> Projection | None:
    """The part of `take` that is `clean` through any short linear filter,
    by the cross-spectrum of the two averaged over half-overlapped windows.
    Allowing the filter is what makes this fair to a beamformer: the array
    answers the same words with a different beam once music plays, and a
    sample-by-sample comparison called that 15 dB of lost speech when 7 dB
    was lost (office-amp, November 2026). The takes must be aligned to
    within a few milliseconds. None when either is too short or silent."""
    length = min(len(take), len(clean))
    hop = PROJECT_WINDOW // 2
    count = (length - PROJECT_WINDOW) // hop + 1 if length >= PROJECT_WINDOW else 0
    if count < PROJECT_MIN_WINDOWS:
        return None
    window = np.hanning(PROJECT_WINDOW)
    starts = np.arange(count) * hop
    index = starts[:, None] + np.arange(PROJECT_WINDOW)[None, :]
    known = np.fft.rfft(clean[index] * window, axis=1)
    heard = np.fft.rfft(take[index] * window, axis=1)
    frequencies = np.fft.rfftfreq(PROJECT_WINDOW, 1.0 / rate)
    inside = (frequencies >= band[0]) & (frequencies <= band[1])
    clean_power: Signal = np.sum(np.abs(known[:, inside]) ** 2, axis=0)
    take_power: Signal = np.sum(np.abs(heard[:, inside]) ** 2, axis=0)
    cross = np.sum(np.conj(known[:, inside]) * heard[:, inside], axis=0)
    energy, total = float(clean_power.sum()), float(take_power.sum())
    if energy <= 0.0 or total <= 0.0:
        return None
    speech = float(np.sum(np.abs(cross) ** 2 / np.maximum(clean_power, TINY)))
    speech = min(speech, total)
    return Projection(
        kept_db=10.0 * math.log10(max(speech, TINY) / energy),
        sdr_db=10.0 * math.log10(max(speech, TINY) / max(total - speech, TINY)),
        similarity=math.sqrt(speech / total),
    )


def stereo_programme(seconds: float, rate: int, width: float, seed: int = 7,
                     level_db: float = -14.0, ceiling: float = 0.9) -> Signal:
    """A music-like stereo programme as an (n, 2) array within +-1: pink
    noise pulsing at two beats a second, at the loudness of mastered music.
    `width` is the side signal's amplitude against the mid's - 0 is the same
    on both channels, 0.5 a typical mix, 1 two unrelated channels - which is
    the part a mono echo reference cannot describe. It is made in the
    frequency domain over a whole number of beats, so it loops without a
    seam."""
    count = int(seconds * rate)
    generator = np.random.default_rng(seed)
    frequencies = np.fft.rfftfreq(count, 1.0 / rate)
    shape = np.zeros_like(frequencies)
    audible = (frequencies >= 40.0) & (frequencies <= 16000.0)
    shape[audible] = 1.0 / np.sqrt(frequencies[audible])
    time_s = np.arange(count) / rate

    def part(beat_offset: float) -> Signal:
        spectrum = shape * (generator.standard_normal(len(shape)) + 1j * generator.standard_normal(len(shape)))
        noise: Signal = np.fft.irfft(spectrum, count)
        envelope = 0.35 + 0.65 * np.exp(-((time_s + beat_offset) % 0.5) / 0.15)
        return noise / (float(np.std(noise)) + TINY) * envelope

    mid, side = part(0.0), part(0.25) * width
    programme = np.stack([mid + side, mid - side], axis=1)
    programme *= 10.0 ** (level_db / 20.0) / (math.sqrt(float(np.mean(programme**2))) + TINY)
    limited: Signal = ceiling * np.tanh(programme / ceiling)
    return limited
