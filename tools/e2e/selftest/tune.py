"""`smartamp-selftest tune`: measure the echo canceller inside the microphone
array and recommend the values that place and scale its reference.

It is not a tier. It stops the controller and the voice assistant, writes the
array's DSP registers, plays about three minutes of loud noise and programme
through the speaker, and reboots the DSP once; what it produces is a
recommendation for the unit's host_vars, not a pass or a fail. Each phase
records what it found and what went wrong, and the teardown always runs: the
mux and the registers go back (the registers stay at the recommendation with
--apply), the reference is given back if it was being withheld, a runtime
trial of the output buffer is undone, the services it stopped are started
again, and every level is restored.

The measurements are the October 2026 campaign's (docs/xvf3800.md): the
output mux puts two of the DSP's internal signals on the two USB capture
channels, so timing and level are read inside the chip, never from PipeWire
recordings whose own capture latency the DSP does not see.

1. Baseline (silent): the registers, the array's second playback volume, both
   playback nodes' ALSA buffers, and the tuning service's last run.
2. Delay: for each microphone, that microphone and the reference both after
   the system delay, cross-correlated; then both before it.
3. Levels: a microphone and the reference both after their gains, peaks
   extrapolated to the loudest the amp can play.
4. Verify: the recommendation written to a freshly rebooted DSP, the lag
   measured again, and the canceller's suppression over a long burst.
5. Reference: a music-like programme recorded twice off the processed output,
   once as deployed and once with the reference withheld. The difference is
   what the canceller does with its reference, and it needs nothing of the
   array but its output.
6. Teardown, whatever happened before it.

With --headrooms the reference check is made again at each of the output
headrooms named, tried in the running graph: more headroom holds the echo
back and so moves the reference earlier against it, which is the one lever
there is on an array with no delay register.

An array with no control interface (the ReSpeaker Lite) has no mux and no
registers, and no raw microphone on its USB capture either: both channels
carry the same processed output. Phases 2 to 4 skip themselves there, and the
reference check is the one measurement of its canceller there is.
"""

from __future__ import annotations

import json
import math
import re
import shutil
import socket
import tempfile
import threading
import time
import wave
from dataclasses import asdict, dataclass, field, replace
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, cast

from smartamp_audio import graph

from .analysis import (
    GAIN_RANGE,
    SILENCE_DB,
    SYS_DELAY_RANGE,
    TARGET_LEAD,
    Cancellation,
    DelayRecommendation,
    GainRecommendation,
    OctaveBand,
    ReferenceComparison,
    SettlingWindow,
    Signal,
    cancellation,
    clip_count,
    lag,
    lag_track,
    load_s16_stereo,
    octave_suppression,
    onset,
    peak_db,
    recommend_delay,
    recommend_gains,
    reference_comparison,
    rms_db,
    settling,
    stereo_programme,
    worst_case_offset_db,
)
from .audio import RATE as PLAYBACK_RATE
from .audio import Player, record, write_noise
from .config import TuningConfig
from .control import section
from .session import Session


CONTROLLER = "smartamp-controller"
VOICE_ASSISTANT = "smartamp-voice-assistant"
TUNING_SERVICE = "smartamp-xvf3800-tuning"
AUDIO_MANAGER = "smartamp-audio-manager"

DEFAULT_LEVEL = 60
DEFAULT_AMPLITUDE = 0.3
# The most output headroom a sweep may try: a fifth of a second of latency
# on everything the amp plays, which is already far past anything deployable.
MAX_HEADROOM_FRAMES = 9600
MICS = (0, 1, 2, 3)

# The array's USB capture: two mux taps at the DSP's own rate.
RATE = 16000
CHANNELS = 2

# Every stimulus is noise between silences. The recorder starts first; the
# lead is what gives the manager time to rebuild the bridges and the
# reference after an idle teardown; the tail catches what arrives late.
PRE_ROLL_SECONDS = 1.0
LEAD_SECONDS = 5.0
BURST_SECONDS = 10.0
BURST_TAIL_SECONDS = 5.0
LONG_SECONDS = 20.0
LONG_TAIL_SECONDS = 2.0
RECORD_SLACK_SECONDS = 1.0
ONSET = PRE_ROLL_SECONDS + LEAD_SECONDS

# Where a burst is analysed, from its onset: the first second is left to the
# path to settle, and the two halves of the rest give the drift.
ANALYSIS_START = 1.0
ANALYSIS_END = 9.0
HALF_SECONDS = 4.0
TRACK_SECONDS = 1.0
QUIET = (-2.5, -0.5)
SETTLING_SPANS = [(0.0, 5.0), (5.0, 10.0), (10.0, 15.0), (15.0, 19.5)]
OCTAVE_WINDOW = (LONG_SECONDS - 3.5, LONG_SECONDS - 0.5)
# The reference check is read from the programme's second half, which leaves
# a canceller that started cold ten seconds to converge.
REFERENCE_WINDOW = (10.0, LONG_SECONDS - 0.5)

# Output mux categories, XMOS's Output Selection table. Categories 3 and 5
# measure alignment, 3 and 12 headroom; 11 sits before MIC_GAIN, some 38 dB
# under 3, but its timing is what the system delay starts from.
MIC_AMPLIFIED = 3
FAR_END = 4
FAR_END_DELAYED = 5
ASR = 7
MIC_BEFORE_DELAY = 11
FAR_END_AMPLIFIED = 12
AUTO_SELECTED_BEAM = 3
# Seeed's start-up mux, which is also what the assistant needs: Conference on
# channel 0, the auto-selected beam's ASR output on channel 1.
SEEED_MUX = ((8, 0), (ASR, AUTO_SELECTED_BEAM))
# The reference check's two taps: what the assistant hears, and beside it the
# reference as the canceller is handed it, which is the proof that a withheld
# reference never reached the chip.
REFERENCE_TAPS = ((ASR, AUTO_SELECTED_BEAM), (FAR_END_DELAYED, 0))

OP_L = "AUDIO_MGR_OP_L"
OP_R = "AUDIO_MGR_OP_R"
SYS_DELAY = "AUDIO_MGR_SYS_DELAY"
REF_GAIN = "AUDIO_MGR_REF_GAIN"
MIC_GAIN = "AUDIO_MGR_MIC_GAIN"
FAR_EXTGAIN = "AEC_FAR_EXTGAIN"
CONVERGED = "AEC_AECCONVERGED"
REGISTERS = (
    "VERSION", OP_L, OP_R, SYS_DELAY, REF_GAIN, MIC_GAIN, FAR_EXTGAIN, CONVERGED,
    "AEC_PCD_COUPLINGI", "AEC_ASROUTONOFF",
)
# The card's second, mono playback volume: the firmware attenuates the
# reference by it and reports that as AEC_FAR_EXTGAIN.
REFERENCE_VOLUME = "name='PCM Playback Volume',index=1"
HEADROOM = "api.alsa.headroom"

# Uncorrelated noise correlates with a sharpness of about 1.3; the weakest
# real microphone on office-amp measured 2.4.
MIN_SHARPNESS = 1.6
MAX_DRIFT = 2
# A reading whose halves disagree by more than this was taken while the
# reference was still finding its place, and says nothing of where it rests.
UNSETTLED_DRIFT = 8
MAX_MIC_SPREAD = 10
# A tap that rose less than this over its own quiet carried no stimulus.
MIN_RISE_DB = 10.0
NOISY_ROOM_DB = -50.0
# A canceller that is using its reference takes far more than this off the
# echo; less is within what two playings of one programme differ by.
MIN_REMOVED_DB = 3.0
# With its sink muted the reference tap is digital silence, a hundred
# decibels down; a tap that fell less than this was still being fed.
MIN_TAP_DROP_DB = 20.0
# The room's own noise in the processed output, between the two takes.
MAX_FLOOR_MOVE_DB = 6.0
REFERENCE_MUTE_SETTLE_SECONDS = 1.0

# The array's playback buffer overshoots when its stream starts, after an
# idle teardown or a chip reboot, and the reference rides it: on office-amp
# the lead read -48, 0 and +48 in the first fifteen seconds, and was within
# two samples of its resting +35 only after fifty. Silence settles it as
# well as noise does, so the wait costs the room nothing.
REFERENCE_SETTLE_SECONDS = 45.0
REBOOT_SETTLE_SECONDS = 1.0
REBOOT_TIMEOUT_SECONDS = 30.0
TUNING_SERVICE_TIMEOUT_SECONDS = 30.0
# What systemd writes to the journal when the one-shot ends, either way.
TUNING_SERVICE_DONE = ("Deactivated successfully", "Finished ", "Failed with result")
NODE_TIMEOUT_SECONDS = 20.0
REFERENCE_TIMEOUT_SECONDS = 10.0
SESSION_TIMEOUT_SECONDS = 60.0
QUEUE_SAMPLES = 20
QUEUE_INTERVAL_SECONDS = 0.12


class TuneError(RuntimeError):
    """A phase cannot go on; the message says why."""


@dataclass(frozen=True)
class TuneOptions:
    level: int = DEFAULT_LEVEL
    amplitude: float = DEFAULT_AMPLITUDE
    mics: tuple[int, ...] = MICS
    skip_verify: bool = False
    apply: bool = False
    force: bool = False
    # Output headrooms, in 48 kHz frames, to make the reference check at.
    headrooms: tuple[int, ...] = ()


@dataclass(frozen=True)
class PairReading:
    """One recording of two mux taps: a microphone on the left and the
    reference on the right, cross-correlated over the burst."""

    tap: str
    left: tuple[int, int]
    right: tuple[int, int]
    onset_s: float
    onset_found: bool
    lag: int
    sharpness: float
    halves: tuple[int, ...]
    drift: int
    track: tuple[int, ...]
    mic_peak_db: float
    ref_peak_db: float
    mic_rms_db: float
    ref_rms_db: float
    mic_quiet_db: float
    ref_quiet_db: float
    mic_clips: int
    ref_clips: int

    @property
    def heard(self) -> bool:
        return (self.onset_found
                and self.mic_rms_db - self.mic_quiet_db >= MIN_RISE_DB
                and self.ref_rms_db - self.ref_quiet_db >= MIN_RISE_DB)

    @property
    def settled(self) -> bool:
        return abs(self.drift) <= UNSETTLED_DRIFT

    @property
    def usable_lag(self) -> bool:
        return self.heard and self.sharpness >= MIN_SHARPNESS and self.settled


@dataclass(frozen=True)
class NodeInfo:
    id: int
    name: str
    props: dict[str, Any]


@dataclass(frozen=True)
class Spread:
    min: int
    mean: float
    max: int
    samples: int


@dataclass(frozen=True)
class PcmReading:
    card: int
    hw_params: dict[str, str]
    appl_minus_hw: Spread | None
    delay: Spread | None


@dataclass
class Baseline:
    services: dict[str, bool] = field(default_factory=lambda: {})
    stopped: list[str] = field(default_factory=lambda: [])
    registers: dict[str, str | None] = field(default_factory=lambda: {})
    ranges: dict[str, tuple[float, float]] = field(default_factory=lambda: {})
    ranges_from: dict[str, str] = field(default_factory=lambda: {})
    cards: dict[str, int | None] = field(default_factory=lambda: {})
    reference_volume: str | None = None
    nodes: dict[str, NodeInfo | None] = field(default_factory=lambda: {})
    # Read while the first stimulus plays: an idle PCM is closed.
    pcm: dict[str, PcmReading] = field(default_factory=lambda: {})
    tuning_service: list[str] = field(default_factory=lambda: [])


@dataclass(frozen=True)
class Recommendation:
    sys_delay: int | None
    reference_gain: float | None
    mic_gain: float | None
    output_headroom_frames: int | None
    lead_tap: str | None
    delay: DelayRecommendation | None
    gains: GainRecommendation | None
    differs_from_deployed: tuple[str, ...]


@dataclass
class VerifyResult:
    headroom_trial: dict[str, Any] | None = None
    rebooted: bool = False
    tuning_service_ran: bool | None = None
    registers: dict[str, str | None] = field(default_factory=lambda: {})
    lag: PairReading | None = None
    cancellation: Cancellation | None = None
    settling: list[SettlingWindow] = field(default_factory=lambda: [])
    octaves: list[OctaveBand] = field(default_factory=lambda: [])
    converged: str | None = None


@dataclass
class ReferenceResult:
    """The reference check: where the processed output was recorded, the
    mux taps on an array that has them, whether the reference sink's mute
    was still in place when the second take ended, and the comparison."""

    source: str
    taps: tuple[tuple[int, int], tuple[int, int]] | None
    withheld: bool = False
    comparison: ReferenceComparison | None = None


@dataclass(frozen=True)
class HeadroomTrial:
    """The reference check at one output headroom: what the node read back,
    the output PCM's queue with it in place, and what the check found there
    (or why it could not be made). `deployed` is the run's own reference
    check, listed with the rest and not played again."""

    frames: int
    applied: int | None
    output_delay_frames: int | None
    deployed: bool
    reference: ReferenceResult | None
    error: str = ""


@dataclass(frozen=True)
class Step:
    name: str
    ok: bool
    detail: str = ""


@dataclass
class TuneReport:
    host: str
    array: str
    options: TuneOptions
    started: str
    deployed: TuningConfig | None
    baseline: Baseline | None = None
    delay: list[PairReading] = field(default_factory=lambda: [])
    pre_delay: PairReading | None = None
    levels: PairReading | None = None
    recommendation: Recommendation | None = None
    verify: VerifyResult | None = None
    reference: ReferenceResult | None = None
    headrooms: list[HeadroomTrial] = field(default_factory=lambda: [])
    restore: list[Step] = field(default_factory=lambda: [])
    skipped: dict[str, str] = field(default_factory=lambda: {})
    notes: list[str] = field(default_factory=lambda: [])
    errors: list[Step] = field(default_factory=lambda: [])

    @classmethod
    def refused(cls, host: str, options: TuneOptions, reason: str) -> TuneReport:
        report = cls(host=host, array="", options=options,
                     started=datetime.now().isoformat(timespec="seconds"), deployed=None)
        report.error("guard", reason)
        return report

    def note(self, text: str) -> None:
        if text not in self.notes:
            self.notes.append(text)

    def error(self, phase: str, detail: str) -> None:
        self.errors.append(Step(phase, False, detail))

    @property
    def exit_code(self) -> int:
        return 1 if self.errors or any(not step.ok for step in self.restore) else 0

    def to_json(self) -> dict[str, Any]:
        return {
            **asdict(self),
            "ok": self.exit_code == 0,
            "snippet": render_snippet(self),
            "text": render_text(self),
        }

    def render_json(self) -> str:
        return json.dumps(self.to_json(), indent=2)

    def render_text(self) -> str:
        return render_text(self)


def run_tune(session: Session, options: TuneOptions) -> TuneReport:
    return Tuner(session, options).run()


class Tuner:
    def __init__(self, session: Session, options: TuneOptions) -> None:
        self.session = session
        self.config = session.config
        self.runtime = session.runtime
        self.options = options
        array = self.config.respeaker
        self.report = TuneReport(
            host=socket.gethostname(),
            array=array.label if array else "",
            options=options,
            started=datetime.now().isoformat(timespec="seconds"),
            deployed=self.config.tuning,
        )
        self.host_control = bool(array and array.host_control)
        self.was_active: dict[str, bool] = {}
        self.registers: dict[str, list[str] | None] = {}
        self.baseline_mux: tuple[tuple[int, int], tuple[int, int]] | None = None
        self.ranges: dict[str, tuple[float, float]] = {}
        self.reference_card: int | None = None
        self.output_card: int | None = None
        self.reference_volume: str | None = None
        self.output_node: NodeInfo | None = None
        self.reference_node: NodeInfo | None = None
        self.headroom_changed = False
        self.touched_array = False
        self.reference_settled = False
        self.reference_withheld = False
        self.workdir: Path | None = None
        self.stimuli: dict[str, Path] = {}

    # The run.

    def run(self) -> TuneReport:
        refusal = self._refusal()
        if refusal:
            self.report.error("guard", refusal)
            return self.report
        try:
            if self._phase("baseline", self._baseline):
                if self.host_control:
                    self._phase("delay", self._delay)
                    self._phase("levels", self._levels)
                    self._phase("recommendation", self._recommend)
                    if self.options.skip_verify:
                        self.report.skipped["verify"] = "--skip-verify"
                    else:
                        self._phase("verify", self._verify)
                else:
                    reason = "no control interface; headroom can only be swept acoustically"
                    self.report.skipped["delay"] = reason
                    self.report.skipped["levels"] = reason
                    self.report.skipped["verify"] = ("no raw microphone on the device to read the "
                                                     "suppression against; see the reference check")
                self._phase("reference", self._reference_check)
                if self.options.headrooms:
                    self._phase("headrooms", self._headroom_sweep)
        finally:
            self._teardown()
        return self.report

    def _refusal(self) -> str:
        config = self.config
        if config.respeaker is None:
            return "no microphone array on this unit"
        if not config.voice.enabled:
            return "the voice capture is not configured on this unit"
        if not config.aec_reference:
            return "the echo reference is switched off on this unit"
        if not self.options.force and self.session.playing():
            return "something is playing; pass --force to tune anyway"
        if not self._array_awake():
            return ("the microphone array does not answer, and the controller would not wake it: it cuts the "
                    "array's USB power five minutes after the room empties, so someone has to be in the room")
        return ""

    def _array_awake(self) -> bool:
        """Whether the array answers, waking a sleeping amp to find out. The
        controller is stopped for the run straight after, so the power it
        was asked for stays on until the run starts it again."""
        runtime = self.runtime
        asked = bool(self.config.controller) and runtime.hold_awake(CONTROLLER)
        if self._array_answers():
            return True
        if not asked or not self.session.wait_until(self._array_answers, REBOOT_TIMEOUT_SECONDS):
            return False
        self.session.wait_until(lambda: self.config.voice.input_name in runtime.source_names(), NODE_TIMEOUT_SECONDS)
        time.sleep(REBOOT_SETTLE_SECONDS + 5.0)
        return True

    def _array_answers(self) -> bool:
        """Over its control interface where it has one; an array without
        one is there when PipeWire has its capture node."""
        if self.host_control:
            return self.runtime.xvf_host("VERSION") is not None
        return self.config.voice.input_name in self.runtime.source_names()

    def _phase(self, name: str, action: Callable[[], None]) -> bool:
        try:
            action()
        except Exception as error:  # noqa: BLE001 - one phase must not skip the teardown
            self.report.error(name, f"{type(error).__name__}: {error}")
            return False
        return True

    # 1. Baseline.

    def _baseline(self) -> None:
        config = self.config
        runtime = self.runtime
        report = self.report
        baseline = report.baseline = Baseline()
        units = [*config.services, *([CONTROLLER] if config.controller else [])]
        for unit in units:
            self.was_active.setdefault(unit, runtime.unit_active(unit))
        baseline.services = dict(self.was_active)
        # The controller paints the ring and reads the DSP over the same
        # control endpoint as xvf_host, and the assistant would wake on the
        # noise and duck it; both go first, the controller before the
        # assistant because it wants the assistant running.
        for unit in (CONTROLLER, VOICE_ASSISTANT):
            if self.was_active.get(unit):
                if not runtime.systemctl("stop", unit):
                    raise TuneError(f"could not stop {unit}")
                baseline.stopped.append(unit)

        if self.host_control:
            self.registers = {name: self._read(name) for name in REGISTERS}
            baseline.registers = {
                name: " ".join(values) if values is not None else None
                for name, values in self.registers.items()
            }
            if self.registers["VERSION"] is None:
                raise TuneError("xvf_host does not answer; is the array on the bus?")
            left, right = mux_of(self.registers[OP_L]), mux_of(self.registers[OP_R])
            if left is None or right is None:
                left, right = SEEED_MUX
                report.note(f"the output mux read {baseline.registers[OP_L]!r} / "
                            f"{baseline.registers[OP_R]!r}; it is put back to Seeed's {left} / {right}")
            self.baseline_mux = (left, right)
            self.ranges, baseline.ranges_from = register_ranges(runtime.xvf_host_list_commands())
            baseline.ranges = dict(self.ranges)
            far = _number(self.registers[FAR_EXTGAIN])
            if far is not None and far != 0.0:
                report.note(f"{FAR_EXTGAIN} reads {far:g} dB: the reference is attenuated inside "
                            "the chip; the tuning service normally holds it at 0")
            sys_delay = _number(self.registers[SYS_DELAY])
            deployed = config.tuning
            if deployed and deployed.sys_delay is not None and sys_delay is not None \
                    and int(sys_delay) != deployed.sys_delay:
                report.note(f"{SYS_DELAY} reads {sys_delay:g}, not the deployed "
                            f"{deployed.sys_delay}; measured as found")

        array = config.respeaker
        if array and array.match:
            self.reference_card = runtime.alsa_card_number(array.match)
        output_match = re.escape(config.ceiling.card) if config.ceiling else config.output_match
        self.output_card = runtime.alsa_card_number(output_match)
        baseline.cards = {"output": self.output_card, "reference": self.reference_card}
        if self.reference_card is not None and self.host_control:
            self.reference_volume = runtime.amixer_cget(self.reference_card, REFERENCE_VOLUME)
            baseline.reference_volume = self.reference_volume

        dump = runtime.pw_dump()
        sinks = runtime.pactl_list("sinks")
        self.output_node = _node(dump, graph.find_node(sinks, config.output_match))
        self.reference_node = _node(dump, graph.find_node(sinks, array.match)) if array and array.match else None
        baseline.nodes = {"output": self.output_node, "reference": self.reference_node}
        headroom = self._current_headroom()
        if config.tuning and headroom != config.tuning.output_headroom_frames:
            report.note(f"the output node's {HEADROOM} is {headroom}, not the deployed "
                        f"{config.tuning.output_headroom_frames}")
        if self.host_control:
            journal = runtime.journal(TUNING_SERVICE, "-7d").splitlines()
            baseline.tuning_service = [line for line in journal if "device_init" not in line][-8:]

        self._set_levels()

    def _set_levels(self) -> None:
        """The music bus at the measuring level, untrimmed, and the ceiling
        at its inventory value: the echo path is measured as deployed."""
        config = self.config
        control = self.session.control
        if config.ceiling is not None:
            self.session.set_ceiling(config.ceiling.percent)
        control.command("set-music-mute", muted=False)
        control.command("set-music-volume", percent=self.options.level)
        for name in config.sources:
            control.command("set-source-trim", name=name, percent=100)
        self.session.settle()

    # 2. Delay.

    def _delay(self) -> None:
        self._settle_reference()
        burst = self._stimulus("burst.wav", BURST_SECONDS, BURST_TAIL_SECONDS)
        for index, mic in enumerate(self.options.mics):
            try:
                row = self._measure_pair(f"mic {mic}", (MIC_AMPLIFIED, mic), (FAR_END_DELAYED, 0),
                                         burst, sample_queues=index == 0)
            except TuneError as error:
                self.report.error(f"delay mic {mic}", str(error))
                continue
            self.report.delay.append(row)
        try:
            self.report.pre_delay = self._measure_pair(
                "pre-delay", (MIC_BEFORE_DELAY, 0), (FAR_END, 0), burst)
        except TuneError as error:
            self.report.error("delay pre-delay", str(error))
        usable = [row for row in self.report.delay if row.usable_lag]
        if not usable:
            raise TuneError("no microphone gave a usable lag")
        lags = [row.lag for row in usable]
        if max(lags) - min(lags) > MAX_MIC_SPREAD:
            self.report.note(f"the microphones' lags spread over {max(lags) - min(lags)} samples")

    # 3. Levels.

    def _levels(self) -> None:
        burst = self._stimulus("burst.wav", BURST_SECONDS, BURST_TAIL_SECONDS)
        reading = self._measure_pair("levels", (MIC_AMPLIFIED, 0), (FAR_END_AMPLIFIED, 0), burst)
        self.report.levels = reading
        if not reading.heard:
            raise TuneError("the level taps did not carry the stimulus")

    def _recommend(self) -> None:
        report = self.report
        deployed = self.config.tuning
        sys_delay = _number(self.registers.get(SYS_DELAY))
        delay: DelayRecommendation | None = None
        lead: PairReading | None = None
        usable = [row for row in report.delay if row.usable_lag]
        if usable and sys_delay is not None:
            lead = min(usable, key=lambda row: row.lag)
            low, high = self.ranges.get(SYS_DELAY, SYS_DELAY_RANGE)
            delay = recommend_delay(lead.lag, int(sys_delay), self._current_headroom(),
                                    lo=int(low), hi=int(high))
            if delay.note and not delay.kept:
                report.note(f"delay: {delay.note}")
            if self.options.apply and delay.output_headroom_frames != self._current_headroom():
                report.note("--apply leaves the registers only; the output headroom takes "
                            "host_vars and a provision")
        else:
            report.note("no usable lag, so neither the delay nor the headroom is recommended")

        gains: GainRecommendation | None = None
        levels = report.levels
        reference_gain = _number(self.registers.get(REF_GAIN))
        mic_gain = _number(self.registers.get(MIC_GAIN))
        if levels and levels.heard and reference_gain and mic_gain:
            # Every microphone tap read counts: the loudest one clips first.
            mic_peak = max(row.mic_peak_db for row in [levels, *report.delay] if row.heard)
            gains = recommend_gains(
                levels.ref_peak_db, mic_peak, reference_gain, mic_gain,
                self.options.level, self.options.amplitude,
                far_extgain_db=_number(self.registers.get(FAR_EXTGAIN)) or 0.0,
                reference_range=self.ranges.get(REF_GAIN, GAIN_RANGE),
                mic_range=self.ranges.get(MIC_GAIN, GAIN_RANGE),
            )
        else:
            report.note("no usable level reading, so neither gain is recommended")

        recommendation = Recommendation(
            sys_delay=delay.sys_delay if delay else None,
            reference_gain=gains.reference_gain if gains else None,
            mic_gain=gains.mic_gain if gains else None,
            output_headroom_frames=delay.output_headroom_frames if delay else None,
            lead_tap=lead.tap if lead else None,
            delay=delay,
            gains=gains,
            differs_from_deployed=(),
        )
        report.recommendation = replace(
            recommendation, differs_from_deployed=tuple(differences(recommendation, deployed)))

    # 4. Verify.

    def _verify(self) -> None:
        recommendation = self.report.recommendation
        if recommendation is None or (recommendation.sys_delay is None
                                      and recommendation.reference_gain is None):
            raise TuneError("there is no recommendation to verify")
        verify = VerifyResult()
        self.report.verify = verify
        headroom = recommendation.output_headroom_frames
        if headroom is not None and headroom != self._current_headroom():
            verify.headroom_trial = self._trial_headroom(headroom)
        self._reboot_array(verify)
        verify.registers = self._write_recommendation(recommendation)
        self._settle_reference()
        mic = self.options.mics[0]
        burst = self._stimulus("burst.wav", BURST_SECONDS, BURST_TAIL_SECONDS)
        verify.lag = self._measure_pair(f"mic {mic}", (MIC_AMPLIFIED, mic), (FAR_END_DELAYED, 0), burst)
        self._measure_cancellation(verify, (MIC_AMPLIFIED, mic), (ASR, AUTO_SELECTED_BEAM))
        values = self._read(CONVERGED)
        verify.converged = " ".join(values) if values is not None else None
        for name, written in verify.registers.items():
            now = self._read(name)
            if now is not None and " ".join(now) != written:
                self.report.note(f"{name} read {' '.join(now)} after the verification, not the "
                                 f"{written} written before it; something re-wrote it")

    # 5. Reference.

    def _reference_check(self) -> None:
        """The processed output with the reference and with it withheld. The
        take as deployed comes first, so the canceller is heard as it has
        converged; the reference is withheld by muting its sink's own node,
        which leaves the loopback running and its timing where it settled."""
        self.report.reference = self._measure_reference("reference")

    def _measure_reference(self, label: str) -> ReferenceResult:
        config = self.config
        if self._reference_sink() is None:
            raise TuneError("the array's playback sink is not in the graph, so the reference cannot be withheld")
        taps = REFERENCE_TAPS if self.host_control else None
        # Without a mux the tool takes what the assistant takes; with one,
        # the array's own node, whose two channels the mux fills.
        source = config.voice.input_name if taps else (config.voice.capture_name or config.voice.input_name)
        result = ReferenceResult(source=source, taps=taps)
        if not self.reference_settled:
            self._settle_reference()
        # Looked up after the settling: a rebuilt graph renumbers its nodes.
        sink = self._reference_sink()
        if sink is None:
            raise TuneError("the array's playback sink left the graph while the reference settled")
        programme = self._programme()
        with_take = self._take_reference(programme, taps, source)
        self._withhold_reference(sink)
        try:
            time.sleep(REFERENCE_MUTE_SETTLE_SECONDS)
            without_take = self._take_reference(programme, taps, source)
            # Read at the end: a mute something lifted part-way through the
            # take would otherwise pass for a canceller that does nothing.
            result.withheld = self.runtime.pw_cli_node_muted(sink.id) is True
        finally:
            self._release_reference()
        if not result.withheld:
            raise TuneError("the reference sink's mute did not last the take, so the two takes are the same")
        comparison = reference_comparison(
            with_take[:, 0], without_take[:, 0], RATE, ONSET, REFERENCE_WINDOW, SETTLING_SPANS,
            with_tap=with_take[:, 1] if taps else None,
            without_tap=without_take[:, 1] if taps else None,
        )
        if self._judge_reference(label, comparison):
            result.comparison = comparison
        return result

    def _headroom_sweep(self) -> None:
        """The reference check at other output headrooms, each tried in the
        running graph and left to settle as the first was. The teardown's
        session restart puts the rule's value back."""
        report = self.report
        deployed = self._current_headroom()
        for frames in self.options.headrooms:
            if frames == deployed:
                report.headrooms.append(HeadroomTrial(frames, deployed, None, True, report.reference))
                continue
            applied: int | None = None
            delay: int | None = None
            try:
                applied = _integer(self._trial_headroom(frames).get("reads"))
                self._settle_reference()
                delay = self._output_delay()
                reference = self._measure_reference(f"headroom {frames}")
            except TuneError as error:
                report.headrooms.append(HeadroomTrial(frames, applied, delay, False, None, str(error)))
                report.error(f"headroom {frames}", str(error))
                continue
            report.headrooms.append(HeadroomTrial(frames, applied, delay, False, reference))

    def _output_delay(self) -> int | None:
        """The output PCM's queue, which is where the headroom shows; read
        straight after the settling, while the graph is still running."""
        status = self.runtime.pcm_status(self.output_card) if self.output_card is not None else None
        return _integer(status.get("delay")) if status else None

    def _take_reference(self, programme: Path, taps: tuple[tuple[int, int], tuple[int, int]] | None,
                        source: str) -> Signal:
        if taps is not None:
            self._set_mux(*taps)
        try:
            data = self._record_while_playing(programme, LEAD_SECONDS + LONG_SECONDS + LONG_TAIL_SECONDS,
                                              source=source)
        finally:
            if taps is not None:
                self._restore_mux()
        return self._pair(data, ONSET + LONG_SECONDS, "reference")

    def _reference_sink(self) -> NodeInfo | None:
        """The array's playback sink as it is now: a chip reboot re-creates
        the node, so the one the baseline found may be gone."""
        array = self.config.respeaker
        if array is None or not array.match:
            return None
        runtime = self.runtime
        return _node(runtime.pw_dump(), graph.find_node(runtime.pactl_list("sinks"), array.match))

    def _withhold_reference(self, sink: NodeInfo) -> None:
        self.reference_withheld = True
        runtime = self.runtime
        if not runtime.pw_cli_set_node_mute(sink.id, True) or runtime.pw_cli_node_muted(sink.id) is not True:
            raise TuneError(f"could not mute the reference sink's node ({sink.name})")

    def _release_reference(self) -> bool:
        """Give the reference back, wherever its sink's node is by now.
        Never raises: the teardown reads it back and fails the run if it is
        still withheld."""
        sink = self._reference_sink()
        if sink is None:
            return False
        runtime = self.runtime
        return runtime.pw_cli_set_node_mute(sink.id, False) and runtime.pw_cli_node_muted(sink.id) is False

    def _judge_reference(self, label: str, comparison: ReferenceComparison) -> bool:
        """Notes what the comparison shows, and answers whether it stands:
        one whose reference was never withheld is an error, not a result."""
        report = self.report
        with_take, without_take = comparison.with_reference, comparison.without_reference
        if without_take.tap_db is not None and with_take.tap_db is not None:
            if with_take.tap_db - (with_take.tap_floor_db or SILENCE_DB) < MIN_RISE_DB:
                report.note(f"{label}: the DSP's reference tap barely rose with the programme, as deployed")
            drop = with_take.tap_db - without_take.tap_db
            if drop < MIN_TAP_DROP_DB:
                report.error(label, f"the DSP's reference tap fell only {drop:.1f} dB with its sink "
                                    "muted: the reference was not withheld, and the comparison means nothing")
                return False
        if not comparison.onset_found:
            report.note(f"{label}: the processed output never rose with the programme, even with the "
                        "reference withheld; onset assumed")
        if abs(with_take.floor_db - without_take.floor_db) > MAX_FLOOR_MOVE_DB:
            report.note(f"{label}: the room's own noise moved {without_take.floor_db - with_take.floor_db:+.1f} dB "
                        "between the two takes")
        if comparison.rise_db < MIN_RISE_DB:
            report.note(f"{label}: with the reference withheld the processed output rose only "
                        f"{comparison.rise_db:.1f} dB over its quiet, so there was little echo to remove; "
                        "a higher --level gives a firmer figure")
        elif comparison.removed_db <= -MIN_REMOVED_DB:
            report.note(f"{label}: the processed output was {-comparison.removed_db:.1f} dB louder with the "
                        "reference than without it: the canceller is adding to the echo, as one working "
                        "against a misplaced reference does, or the array's gain moved between the takes")
        elif comparison.removed_db < MIN_REMOVED_DB:
            report.note(f"{label}: having the reference took only {comparison.removed_db:.1f} dB off the "
                        "echo: the canceller is not making use of it")
        return True

    def _trial_headroom(self, frames: int) -> dict[str, Any]:
        """The campaign's runtime trial: the output node's headroom set over
        pw-cli and its PCM reopened, which the manager follows by rebuilding
        its loopbacks. A restarted session takes the rule's value back."""
        node = self.output_node
        if node is None:
            raise TuneError("the output node is not in the graph, so its headroom cannot be trialled")
        self.headroom_changed = True
        self.reference_settled = False
        if not self.runtime.pw_cli_set_props(node.id, {HEADROOM: frames}):
            raise TuneError(f"pw-cli could not set {HEADROOM} on node {node.id}")
        self.runtime.suspend_sink(node.name, True)
        time.sleep(1.0)
        self.runtime.suspend_sink(node.name, False)
        rebuilt = self.session.wait_until(lambda: self.session.bridge_present("aec"),
                                          REFERENCE_TIMEOUT_SECONDS)
        if not rebuilt:
            self.report.note("the reference loopback was not rebuilt after the headroom trial")
        found = _node(self.runtime.pw_dump(), {"name": node.name})
        applied = found.props.get(HEADROOM) if found else None
        return {"node": node.name, "frames": frames, "reads": applied, "reference_rebuilt": rebuilt}

    def _reboot_array(self, verify: VerifyResult) -> None:
        """A chip reboot clears the canceller's adapted filters, so the
        verification starts from what a power cycle would; the tuning
        service then writes inventory's values, which are overwritten next."""
        runtime = self.runtime
        since = f"@{int(time.time())}"
        self.touched_array = True
        self.reference_settled = False
        # Its own exit status means nothing: the device leaves mid-answer.
        runtime.xvf_host_write("REBOOT", "1")
        verify.rebooted = True
        time.sleep(REBOOT_SETTLE_SECONDS)
        if not self.session.wait_until(lambda: runtime.xvf_host("VERSION") is not None,
                                       REBOOT_TIMEOUT_SECONDS):
            raise TuneError("the array did not answer after REBOOT")
        # Polling the service rather than the device keeps this process off
        # the control endpoint while the service writes to it.
        verify.tuning_service_ran = self.session.wait_until(
            lambda: self._tuning_service_ran(since), TUNING_SERVICE_TIMEOUT_SECONDS)
        if not verify.tuning_service_ran:
            self.report.note(f"{TUNING_SERVICE} did not finish a run after the chip reboot")
        source = self.config.voice.input_name
        if not self.session.wait_until(lambda: source in runtime.source_names(), NODE_TIMEOUT_SECONDS):
            raise TuneError(f"{source} did not come back after the chip reboot")

    def _tuning_service_ran(self, since: str) -> bool:
        """systemd unloads a finished one-shot that nothing else refers to,
        and its timestamps go with it, sometimes before the first poll; the
        journal is the record of a run that survives. `since` is an instant
        journalctl takes, from before the reboot was asked for."""
        log = self.runtime.journal(TUNING_SERVICE, since)
        return any(marker in log for marker in TUNING_SERVICE_DONE)

    def _write_recommendation(self, recommendation: Recommendation) -> dict[str, str | None]:
        wanted = {
            SYS_DELAY: recommendation.sys_delay,
            REF_GAIN: recommendation.reference_gain,
            MIC_GAIN: recommendation.mic_gain,
        }
        read: dict[str, str | None] = {}
        for name, value in wanted.items():
            target = value if value is not None else _number(self.registers.get(name))
            if target is None:
                continue
            self._write(name, _format(target))
            values = self._read(name)
            read[name] = " ".join(values) if values is not None else None
            current = _number(values)
            if current is None or abs(current - target) > 0.005:
                self.report.note(f"{name} reads back {read[name]}, not {_format(target)}")
        return read

    # Recording.

    def _settle_reference(self) -> None:
        """Silence into the music bus: it wakes an idle graph, and holds it
        awake while the reference's buffer comes to rest."""
        silence = self._stimulus("silence.wav", REFERENCE_SETTLE_SECONDS + LEAD_SECONDS, 0.0, amplitude=0.0)
        with Player(self.runtime, self.config.music_sink, silence):
            self._await_reference()
            time.sleep(REFERENCE_SETTLE_SECONDS)
        self.reference_settled = True

    def _measure_pair(self, tap: str, left: tuple[int, int], right: tuple[int, int],
                      stimulus: Path, *, sample_queues: bool = False) -> PairReading:
        reading = self._take_pair(tap, left, right, stimulus, sample_queues=sample_queues)
        if reading.heard and not reading.settled:
            self.report.note(f"{tap}: measured again")
            reading = self._take_pair(tap, left, right, stimulus)
        return reading

    def _take_pair(self, tap: str, left: tuple[int, int], right: tuple[int, int],
                   stimulus: Path, *, sample_queues: bool = False) -> PairReading:
        self._set_mux(left, right)
        try:
            data = self._record_while_playing(stimulus, LEAD_SECONDS + BURST_SECONDS + BURST_TAIL_SECONDS,
                                              sample_queues=sample_queues)
        finally:
            self._restore_mux()
        pair = self._pair(data, ONSET + ANALYSIS_END, tap)
        reading = analyse_pair(tap, left, right, pair, RATE, ONSET)
        self._judge(reading)
        return reading

    def _measure_cancellation(self, verify: VerifyResult, left: tuple[int, int],
                              right: tuple[int, int]) -> None:
        stimulus = self._stimulus("long.wav", LONG_SECONDS, LONG_TAIL_SECONDS)
        self._set_mux(left, right)
        try:
            data = self._record_while_playing(stimulus, LEAD_SECONDS + LONG_SECONDS + LONG_TAIL_SECONDS)
        finally:
            self._restore_mux()
        pair = self._pair(data, ONSET + LONG_SECONDS, "cancellation")
        mic, asr = pair[:, 0], pair[:, 1]
        found = onset(mic, RATE, ONSET - 0.5, ONSET + 1.5)
        if not found.found:
            self.report.note("cancellation: the microphone never rose with the stimulus; onset assumed")
        summary = cancellation(mic, asr, RATE, found.index)
        verify.cancellation = summary
        verify.settling = settling(mic, asr, RATE, found.index, summary, SETTLING_SPANS)
        verify.octaves = octave_suppression(mic, asr, RATE, found.index, *OCTAVE_WINDOW)
        if summary.asr_floor_db <= SILENCE_DB + 1.0:
            self.report.note("cancellation: the ASR output was digital silence before the stimulus")
        if summary.mic_floor_db > NOISY_ROOM_DB:
            self.report.note(f"cancellation: the room was loud ({summary.mic_floor_db:.1f} dBFS at the microphone)")

    def _pair(self, data: bytes, needed_seconds: float, tap: str) -> Signal:
        pair = load_s16_stereo(data)
        if len(pair) < int(needed_seconds * RATE):
            raise TuneError(f"{tap}: the capture stopped after {len(pair) / RATE:.1f} s")
        return pair

    def _record_while_playing(self, stimulus: Path, stimulus_seconds: float, *,
                              sample_queues: bool = False, source: str | None = None) -> bytes:
        seconds = PRE_ROLL_SECONDS + stimulus_seconds + RECORD_SLACK_SECONDS
        captured: list[bytes] = []
        failures: list[BaseException] = []
        source = source or self.config.voice.input_name

        def capture() -> None:
            try:
                captured.append(record(self.runtime, source, seconds, RATE, CHANNELS))
            except Exception as error:  # noqa: BLE001 - reported on the main thread
                failures.append(error)

        recorder = threading.Thread(target=capture, name="smartamp-tune-record", daemon=True)
        recorder.start()
        time.sleep(PRE_ROLL_SECONDS)
        with Player(self.runtime, self.config.music_sink, stimulus):
            self._await_reference()
            if sample_queues:
                self._sample_queues()
            recorder.join(seconds + 10.0)
        if failures:
            raise TuneError(f"recording {source} failed: {failures[0]}")
        return captured[0] if captured else b""

    def _await_reference(self) -> None:
        """The lead's silence is long enough for the manager to bring the bus
        and the reference up; one that is not up by its end is recorded."""
        session = self.session
        window = LEAD_SECONDS - 1.0
        bus = session.control.wait_for(
            lambda state: section(state, "music_bus", "available") is True, window)
        if bus is None:
            self.report.note("the music bus was not up within the stimulus's lead")
        if not session.wait_until(lambda: session.bridge_present("aec"), window):
            self.report.note("the reference loopback (SmartAmp.aec) was not up within the stimulus's lead")

    def _sample_queues(self) -> None:
        """Both playback PCMs while they run: the kernel's buffer and how
        far the application is ahead of the hardware, sampled a few times."""
        cards = {"output": self.output_card, "reference": self.reference_card}
        queues: dict[str, list[int]] = {role: [] for role, card in cards.items() if card is not None}
        delays: dict[str, list[int]] = {role: [] for role in queues}
        for _ in range(QUEUE_SAMPLES):
            for role in queues:
                card = cards[role]
                status = self.runtime.pcm_status(card) if card is not None else None
                if status is None:
                    continue
                appl, hw, delay = (_integer(status.get(key)) for key in ("appl_ptr", "hw_ptr", "delay"))
                if appl is not None and hw is not None:
                    queues[role].append(appl - hw)
                if delay is not None:
                    delays[role].append(delay)
            time.sleep(QUEUE_INTERVAL_SECONDS)
        baseline = self.report.baseline
        for role in queues:
            card = cards[role]
            if card is None or baseline is None:
                continue
            params = self.runtime.pcm_hw_params(card) or {}
            baseline.pcm[role] = PcmReading(
                card=card,
                hw_params={key: params[key] for key in ("rate", "period_size", "buffer_size")
                           if key in params},
                appl_minus_hw=_spread(queues[role]),
                delay=_spread(delays[role]),
            )

    def _judge(self, reading: PairReading) -> None:
        report = self.report
        if not reading.onset_found:
            report.note(f"{reading.tap}: the reference tap never rose with the stimulus; onset assumed")
        elif not reading.heard:
            report.note(f"{reading.tap}: a tap barely rose over its quiet; not used")
        if reading.heard and reading.sharpness < MIN_SHARPNESS:
            report.note(f"{reading.tap}: the correlation is weak (sharpness {reading.sharpness:.2f}); "
                        "its lag is not used")
        if reading.heard and not reading.settled:
            report.note(f"{reading.tap}: the reference was still settling ({reading.drift:+d} samples "
                        "between halves); its lag is not used")
        elif reading.heard and abs(reading.drift) > MAX_DRIFT:
            report.note(f"{reading.tap}: the reference drifted {reading.drift:+d} samples between halves")
        if reading.mic_clips or reading.ref_clips:
            report.note(f"{reading.tap}: clipped ({reading.mic_clips} microphone, "
                        f"{reading.ref_clips} reference samples)")
        if reading.mic_quiet_db > NOISY_ROOM_DB:
            report.note(f"{reading.tap}: the room was loud ({reading.mic_quiet_db:.1f} dBFS "
                        "at the microphone before the stimulus)")

    def _stimulus(self, name: str, noise_seconds: float, tail_seconds: float, *,
                  amplitude: float | None = None) -> Path:
        """A stimulus file the service account can read, written once."""
        if name not in self.stimuli:
            path = write_noise(self._workdir() / name, noise_seconds,
                               amplitude=self.options.amplitude if amplitude is None else amplitude,
                               lead_seconds=LEAD_SECONDS, tail_seconds=tail_seconds)
            path.chmod(0o644)
            self.stimuli[name] = path
        return self.stimuli[name]

    def _programme(self) -> Path:
        """The reference check's stimulus, as loud as the noise: steady noise
        is what a noise suppressor takes out on its own, reference or none,
        so the comparison is made on something that moves as music does."""
        name = "programme.wav"
        if name not in self.stimuli:
            path = write_programme(self._workdir() / name, LONG_SECONDS, amplitude=self.options.amplitude,
                                   lead_seconds=LEAD_SECONDS, tail_seconds=LONG_TAIL_SECONDS)
            path.chmod(0o644)
            self.stimuli[name] = path
        return self.stimuli[name]

    def _workdir(self) -> Path:
        if self.workdir is None:
            self.workdir = Path(tempfile.mkdtemp(prefix="smartamp-tune-"))
            self.workdir.chmod(0o755)
        return self.workdir

    # The array.

    def _read(self, command: str) -> list[str] | None:
        return xvf_values(command, self.runtime.xvf_host(command))

    def _write(self, command: str, *values: str) -> None:
        self.touched_array = True
        if not self.runtime.xvf_host_write(command, *values):
            raise TuneError(f"xvf_host could not write {command} {' '.join(values)}")

    def _set_mux(self, left: tuple[int, int], right: tuple[int, int]) -> None:
        for command, (category, source) in ((OP_L, left), (OP_R, right)):
            self._write(command, str(category), str(source))
            read = mux_of(self._read(command))
            if read != (category, source):
                raise TuneError(f"{command} reads back {read}, not {(category, source)}")

    def _restore_mux(self) -> None:
        if self.baseline_mux is None:
            return
        left, right = self.baseline_mux
        self._write(OP_L, str(left[0]), str(left[1]))
        self._write(OP_R, str(right[0]), str(right[1]))

    def _current_headroom(self) -> int:
        node = self.output_node
        value = _integer(node.props.get(HEADROOM)) if node else None
        if value is not None:
            return value
        return self.config.tuning.output_headroom_frames if self.config.tuning else 0

    # 6. Teardown.

    def _teardown(self) -> None:
        steps: list[tuple[str, Callable[[], str]]] = []
        if self.reference_withheld:
            steps.append(("reference", self._teardown_reference))
        if self.host_control and self.touched_array:
            steps.append(("mux", self._teardown_mux))
            steps.append(("registers", self._teardown_registers))
            steps.append(("array playback volume", self._teardown_reference_volume))
        if self.headroom_changed:
            steps.append(("output headroom", self._teardown_session))
        steps.append(("services", self._teardown_services))
        steps.append(("levels", self._teardown_levels))
        steps.append(("default source", self._teardown_default_source))
        for name, action in steps:
            try:
                self.report.restore.append(Step(name, True, action()))
            except Exception as error:  # noqa: BLE001 - restore the rest regardless
                self.report.restore.append(Step(name, False, f"{type(error).__name__}: {error}"))
        if self.workdir is not None:
            shutil.rmtree(self.workdir, ignore_errors=True)

    def _teardown_reference(self) -> str:
        """A reference left withheld is an echo canceller with nothing to
        cancel, and nothing pactl lists would show it."""
        if not self._release_reference():
            raise TuneError("the reference sink's node may still be muted; unplug the array and plug it back "
                            "in, or see \"No sound at all, and everything reads unmuted\" in docs/troubleshooting.md")
        return "the reference sink's node reads unmuted"

    def _teardown_mux(self) -> str:
        if self.baseline_mux is None:
            raise TuneError("the mux was never read, so it cannot be put back")
        self._restore_mux()
        left, right = mux_of(self._read(OP_L)), mux_of(self._read(OP_R))
        if (left, right) != self.baseline_mux:
            raise TuneError(f"reads {left} / {right}, not {self.baseline_mux[0]} / {self.baseline_mux[1]}")
        return f"{left} / {right}"

    def _teardown_registers(self) -> str:
        recommendation = self.report.recommendation if self.options.apply else None
        if self.options.apply and recommendation is None:
            self.report.note("--apply had no recommendation to apply; the registers were put back")
        wanted: dict[str, float | None] = {
            SYS_DELAY: _number(self.registers.get(SYS_DELAY)),
            REF_GAIN: _number(self.registers.get(REF_GAIN)),
            MIC_GAIN: _number(self.registers.get(MIC_GAIN)),
        }
        if recommendation is not None:
            for name, value in ((SYS_DELAY, recommendation.sys_delay),
                                (REF_GAIN, recommendation.reference_gain),
                                (MIC_GAIN, recommendation.mic_gain)):
                if value is not None:
                    wanted[name] = float(value)
        found: list[str] = []
        wrong: list[str] = []
        for name, target in wanted.items():
            if target is None:
                continue
            current = _number(self._read(name))
            if current is None or abs(current - target) > 0.005:
                self._write(name, _format(target))
                current = _number(self._read(name))
            found.append(f"{name} {_format(current) if current is not None else '?'}")
            if current is None or abs(current - target) > 0.005:
                wrong.append(f"{name} should be {_format(target)}")
        if wrong:
            raise TuneError("; ".join(wrong))
        kept = "the recommendation, applied" if recommendation is not None else "as found"
        return f"{', '.join(found)} ({kept})"

    def _teardown_reference_volume(self) -> str:
        array = self.config.respeaker
        if self.reference_volume is None or array is None:
            return "not read"
        # A chip reboot re-enumerates the card, possibly under a new number.
        card = self.runtime.alsa_card_number(array.match)
        if card is None:
            raise TuneError("the array's ALSA card is gone")
        current = self.runtime.amixer_cget(card, REFERENCE_VOLUME)
        if current != self.reference_volume:
            self.runtime.amixer_cset(card, REFERENCE_VOLUME, self.reference_volume)
            current = self.runtime.amixer_cget(card, REFERENCE_VOLUME)
        if current != self.reference_volume:
            raise TuneError(f"reads {current}, not {self.reference_volume}")
        return f"card {card} {current}"

    def _teardown_session(self) -> str:
        """The headroom trial lives in the running graph only; restarting the
        service account's session brings PipeWire back on the rule's value,
        and the units that need the session restart with it."""
        runtime = self.runtime
        unit = f"user@{self.config.uid}.service"
        if not runtime.systemctl("restart", unit):
            raise TuneError(f"could not restart {unit}")
        if self.was_active.get(AUDIO_MANAGER, True):
            runtime.systemctl("start", AUDIO_MANAGER)
        if not self.session.wait_until(self._reconnected, SESSION_TIMEOUT_SECONDS):
            raise TuneError("the audio manager's socket did not come back")
        sinks = runtime.pactl_list("sinks")
        node = _node(runtime.pw_dump(), graph.find_node(sinks, self.config.output_match))
        headroom = node.props.get(HEADROOM) if node else None
        return f"{unit} restarted; the output node's headroom reads {headroom}"

    def _reconnected(self) -> bool:
        control = self.session.control
        control.close()
        try:
            control.connect()
        except OSError:
            return False
        return True

    def _teardown_services(self) -> str:
        runtime = self.runtime
        started: list[str] = []
        down: list[str] = []
        for unit, active in self.was_active.items():
            if not active or runtime.unit_active(unit):
                continue
            runtime.systemctl("start", unit)
            started.append(unit)
        for unit, active in self.was_active.items():
            if active and not runtime.unit_active(unit):
                down.append(unit)
        if down:
            raise TuneError(f"not active again: {', '.join(down)}")
        return f"started {', '.join(started)}" if started else "all as found"

    def _teardown_levels(self) -> str:
        self.session.restore()
        return "music level, mute, ceiling and trims as found"

    def _teardown_default_source(self) -> str:
        voice = self.config.voice
        wanted = voice.capture_name or voice.input_name
        sources = self.runtime.source_names()
        default = self.runtime.pactl("get-default-source")
        if wanted not in sources:
            raise TuneError(f"{wanted} is not published")
        if default != wanted:
            raise TuneError(f"the default source is {default!r}, not {wanted}")
        return wanted


# Pure helpers: the analysis of one recording, and xvf_host's output.


def analyse_pair(tap: str, left: tuple[int, int], right: tuple[int, int], pair: Signal,
                 rate: int, expected_onset_s: float) -> PairReading:
    mic, ref = pair[:, 0], pair[:, 1]
    found = onset(ref, rate, expected_onset_s - 0.5, expected_onset_s + 1.5)
    start = found.index + int(ANALYSIS_START * rate)
    end = found.index + int(ANALYSIS_END * rate)
    mic_window, ref_window = mic[start:end], ref[start:end]
    quiet = slice(max(0, found.index + int(QUIET[0] * rate)), max(0, found.index + int(QUIET[1] * rate)))
    full = lag(mic_window, ref_window)
    halves = tuple(item.samples for item in lag_track(mic_window, ref_window, rate, HALF_SECONDS))
    track = tuple(item.samples for item in lag_track(mic_window, ref_window, rate, TRACK_SECONDS))
    return PairReading(
        tap=tap,
        left=left,
        right=right,
        onset_s=round(found.index / rate, 3),
        onset_found=found.found,
        lag=full.samples,
        sharpness=round(full.sharpness, 2),
        halves=halves,
        drift=halves[-1] - halves[0] if len(halves) >= 2 else 0,
        track=track,
        mic_peak_db=round(peak_db(mic_window), 2),
        ref_peak_db=round(peak_db(ref_window), 2),
        mic_rms_db=round(rms_db(mic_window), 2),
        ref_rms_db=round(rms_db(ref_window), 2),
        mic_quiet_db=round(rms_db(mic[quiet]), 2),
        ref_quiet_db=round(rms_db(ref[quiet]), 2),
        mic_clips=clip_count(mic_window),
        ref_clips=clip_count(ref_window),
    )


def write_programme(path: Path, seconds: float, *, amplitude: float,
                    lead_seconds: float, tail_seconds: float) -> Path:
    """The music-like programme (analysis.stereo_programme), the same on both
    channels, at the loudness uniform noise of `amplitude` has, between
    `lead_seconds` and `tail_seconds` of digital silence."""
    level_db = 20.0 * math.log10(max(amplitude, 1e-6) / math.sqrt(3.0))
    programme = stereo_programme(seconds, PLAYBACK_RATE, 0.0, level_db=level_db)
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(2)
        handle.setsampwidth(2)
        handle.setframerate(PLAYBACK_RATE)
        handle.writeframes(bytes(int(lead_seconds * PLAYBACK_RATE) * 4))
        handle.writeframes((programme * 32767.0).astype("<i2").tobytes())
        handle.writeframes(bytes(int(tail_seconds * PLAYBACK_RATE) * 4))
    return path


def xvf_values(command: str, output: str | None) -> list[str] | None:
    """The values of a read: xvf_host prints a line naming the device
    first, then `COMMAND value...` as its answer."""
    if output is None:
        return None
    for line in reversed(output.splitlines()):
        words = line.split()
        if words and words[0] == command:
            return words[1:]
    return None


def mux_of(values: list[str] | None) -> tuple[int, int] | None:
    """A mux read: `MUX_MICS_W_GAIN[3] 0` names the category, `3 0` does not."""
    if not values or len(values) < 2:
        return None
    named = re.search(r"\[(\d+)\]", values[0])
    try:
        category = int(named.group(1)) if named else int(values[0])
        return category, int(values[1])
    except ValueError:
        return None


DOCUMENTED_RANGES: dict[str, tuple[float, float]] = {
    SYS_DELAY: SYS_DELAY_RANGE,
    REF_GAIN: GAIN_RANGE,
    MIC_GAIN: GAIN_RANGE,
}


def register_ranges(listing: str | None) -> tuple[dict[str, tuple[float, float]], dict[str, str]]:
    """The writable range of each register the tool sets, from `xvf_host
    --list-commands` where it states one (`[-64 .. 256]`, as XMOS's appendix
    writes them), else XMOS's documented range or the gains' fixed bounds."""
    parsed: dict[str, tuple[float, float]] = {}
    current = ""
    for line in (listing or "").splitlines():
        named = re.match(r"\s*([A-Z][A-Z0-9_]{2,})\b", line)
        if named:
            current = named.group(1)
        bounds = re.search(r"\[\s*(-?\d+(?:\.\d+)?)\s*\.\.\s*(-?\d+(?:\.\d+)?)\s*\]", line)
        if current and bounds and current not in parsed:
            parsed[current] = (float(bounds.group(1)), float(bounds.group(2)))
    ranges: dict[str, tuple[float, float]] = {}
    sources: dict[str, str] = {}
    for name, documented in DOCUMENTED_RANGES.items():
        if name in parsed:
            ranges[name], sources[name] = parsed[name], "xvf_host --list-commands"
        else:
            ranges[name] = documented
            sources[name] = "XMOS documentation" if name == SYS_DELAY else "no documented range"
    return ranges, sources


INVENTORY_KEYS = (
    ("respeaker_sys_delay_samples", "sys_delay"),
    ("respeaker_reference_gain", "reference_gain"),
    ("respeaker_mic_gain", "mic_gain"),
    ("smartamp_output_headroom_frames", "output_headroom_frames"),
)


def differences(recommendation: Recommendation, deployed: TuningConfig | None) -> list[str]:
    changed: list[str] = []
    for key, attribute in INVENTORY_KEYS:
        value = getattr(recommendation, attribute)
        current = getattr(deployed, attribute) if deployed else None
        if value is not None and (current is None or abs(float(value) - float(current)) > 0.005):
            changed.append(key)
    return changed


def _node(dump: list[dict[str, Any]], sink: dict[str, Any] | None) -> NodeInfo | None:
    """A sink's PipeWire node, with the ALSA properties pactl does not show."""
    if sink is None:
        return None
    name = str(sink.get("name", ""))
    for entry in dump:
        props = section(entry, "info", "props")
        if not isinstance(props, dict):
            continue
        props = cast(dict[str, Any], props)
        if props.get("node.name") != name:
            continue
        fields = {
            key: value for key, value in props.items()
            if key.startswith("api.alsa.") or key in ("node.latency", "node.driver")
        }
        node_id = _integer(entry.get("id"))
        return NodeInfo(node_id if node_id is not None else -1, name, fields)
    return None


def _number(values: list[str] | str | float | None) -> float | None:
    if values is None:
        return None
    if isinstance(values, float):
        return values
    text = values[0] if isinstance(values, list) and values else values
    if not isinstance(text, str):
        return None
    try:
        return float(text)
    except ValueError:
        return None


def _integer(value: object) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, (str, float)):
        try:
            return int(float(value))
        except ValueError:
            return None
    return None


def _spread(values: list[int]) -> Spread | None:
    if not values:
        return None
    return Spread(min(values), round(sum(values) / len(values), 1), max(values), len(values))


def _format(value: float) -> str:
    return f"{value:g}"


# The report, as text.


def render_text(report: TuneReport) -> str:
    options = report.options
    lines = [
        f"smartamp-selftest tune on {report.host} ({report.array or 'no array'}), {report.started}",
        f"music level {options.level}%, noise amplitude {options.amplitude:g}, "
        f"microphones {','.join(str(mic) for mic in options.mics)}"
        + (", --apply" if options.apply else "") + (", --skip-verify" if options.skip_verify else ""),
    ]
    lines += _render_baseline(report)
    if report.delay or report.pre_delay:
        lines += ["", "== delay == (16 kHz samples; positive: the reference leads the microphone)",
                  _PAIR_HEADER]
        lines += [_render_pair(row) for row in report.delay]
        if report.pre_delay:
            lines.append(_render_pair(report.pre_delay))
            if report.pre_delay.usable_lag:
                implied = report.pre_delay.lag - TARGET_LEAD
                lines.append(f"the lead before the system delay implies {SYS_DELAY} {implied} "
                             f"for a {TARGET_LEAD}-sample lead")
    if report.levels:
        offset = worst_case_offset_db(options.level, options.amplitude)
        lines += ["", f"== levels == (worst case, bus 100% and full-scale programme: +{offset:.1f} dB)",
                  _PAIR_HEADER, _render_pair(report.levels)]
    lines += _render_recommendation(report)
    lines += _render_verify(report.verify)
    lines += _render_reference(report.reference)
    lines += _render_headrooms(report.headrooms)
    if report.skipped:
        lines += ["", "== skipped =="] + [f"{phase}: {reason}" for phase, reason in report.skipped.items()]
    if report.restore:
        lines += ["", "== restore =="]
        lines += [f"{'OK' if step.ok else 'FAIL':<5}{step.name}: {step.detail}" for step in report.restore]
    if report.notes:
        lines += ["", "== notes =="] + [f"- {note}" for note in report.notes]
    if report.errors:
        lines += ["", "== errors =="] + [f"FAIL {step.name}: {step.detail}" for step in report.errors]
    lines += ["", render_snippet(report)]
    return "\n".join(lines)


_PAIR_HEADER = (f"{'tap':<10} {'mux L / R':<15} {'onset':>6} {'lag':>5} {'sharp':>7} {'halves':>11} "
                f"{'drift':>5} {'mic pk':>7} {'ref pk':>7} {'mic fl':>7} {'clips':>7}")


def _render_pair(row: PairReading) -> str:
    mux = f"({row.left[0]},{row.left[1]}) / ({row.right[0]},{row.right[1]})"
    halves = " ".join(f"{value:+d}" for value in row.halves)
    clips = f"{row.mic_clips}/{row.ref_clips}"
    onset_text = f"{row.onset_s:.2f}" + ("" if row.onset_found else "?")
    return (f"{row.tap:<10} {mux:<15} {onset_text:>6} {row.lag:>+5d} {row.sharpness:>7.2f} {halves:>11} "
            f"{row.drift:>+5d} {row.mic_peak_db:>7.1f} {row.ref_peak_db:>7.1f} {row.mic_quiet_db:>7.1f} "
            f"{clips:>7}")


def _render_baseline(report: TuneReport) -> list[str]:
    baseline = report.baseline
    if baseline is None:
        return []
    lines = ["", "== baseline =="]
    if baseline.registers:
        lines.append("  ".join(f"{name.removeprefix('AUDIO_MGR_')} {value}"
                               for name, value in baseline.registers.items()))
    if baseline.reference_volume is not None:
        lines.append(f"array card {baseline.cards.get('reference')}: PCM Playback Volume (index 1) "
                     f"{baseline.reference_volume}")
    for role, node in baseline.nodes.items():
        if node is not None:
            lines.append(f"{role} node {node.id} {node.name}: period "
                         f"{node.props.get('api.alsa.period-size', '-')}, headroom {node.props.get(HEADROOM, '-')}")
    for role, pcm in baseline.pcm.items():
        lines.append(f"{role} pcm, card {pcm.card}: "
                     + ", ".join(f"{key} {value}" for key, value in pcm.hw_params.items())
                     + f"; appl-hw {_render_spread(pcm.appl_minus_hw)}; delay {_render_spread(pcm.delay)}")
    if baseline.services:
        lines.append("services: " + ", ".join(
            f"{unit} {'active' if active else 'inactive'}" for unit, active in baseline.services.items()))
    if baseline.stopped:
        lines.append(f"stopped for the run: {', '.join(baseline.stopped)}")
    lines += [f"  {TUNING_SERVICE}: {line}" for line in baseline.tuning_service]
    return lines


def _render_spread(spread: Spread | None) -> str:
    if spread is None:
        return "-"
    return f"{spread.min}..{spread.max} (mean {spread.mean:g}, {spread.samples} samples)"


def _render_recommendation(report: TuneReport) -> list[str]:
    recommendation = report.recommendation
    if recommendation is None:
        return []
    lines = ["", "== recommendation =="]
    delay = recommendation.delay
    if delay:
        verdict = "keep" if delay.kept else f"change, predicted lead {delay.predicted_lag:+d}"
        lines.append(f"{SYS_DELAY:<22} {delay.sys_delay:>7}   lead {delay.measured_lag:+d} on "
                     f"{recommendation.lead_tap} (the earliest microphone), target +{TARGET_LEAD}: {verdict}")
        lines.append(f"{'output headroom':<22} {delay.output_headroom_frames:>7}   frames at 48 kHz")
    gains = recommendation.gains
    if gains:
        lines.append(f"{REF_GAIN:<22} {gains.reference_gain:>7g}   worst-case peak {gains.reference_worst_db:+.1f} "
                     f"dBFS, target -1: {'keep' if gains.reference_kept else f'{gains.reference_expected_db:+.1f} after'}")
        lines.append(f"{MIC_GAIN:<22} {gains.mic_gain:>7g}   worst-case peak {gains.mic_worst_db:+.1f} "
                     f"dBFS, target -7: {'keep' if gains.mic_kept else f'{gains.mic_expected_db:+.1f} after'}")
    if recommendation.differs_from_deployed:
        lines.append(f"differs from the deployed values: {', '.join(recommendation.differs_from_deployed)}")
    else:
        lines.append("the deployed values stand")
    return lines


def _render_verify(verify: VerifyResult | None) -> list[str]:
    if verify is None:
        return []
    lines = ["", "== verify =="]
    if verify.headroom_trial:
        lines.append(f"runtime headroom trial: {verify.headroom_trial}")
    if verify.rebooted:
        lines.append("the chip was rebooted; " + (
            f"{TUNING_SERVICE} ran" if verify.tuning_service_ran else f"{TUNING_SERVICE} did not run"))
    if verify.registers:
        lines.append("written and read back: " + ", ".join(
            f"{name.removeprefix('AUDIO_MGR_')} {value}" for name, value in verify.registers.items()))
    if verify.lag:
        lines += [_PAIR_HEADER, _render_pair(verify.lag)]
    summary = verify.cancellation
    if summary:
        lines += [
            f"cancellation, onset {summary.onset_s:.2f} s (medians of 0.25 s frames, dBFS):",
            f"  {'':<10} {'floor':>7} {'1st s':>7} {'5-9.8 s':>8} {'peak':>7}",
            f"  {'mic':<10} {summary.mic_floor_db:>7.1f} {summary.mic_first_db:>7.1f} "
            f"{summary.mic_converged_db:>8.1f} {summary.mic_peak_db:>7.1f}",
            f"  {'ASR':<10} {summary.asr_floor_db:>7.1f} {summary.asr_first_db:>7.1f} "
            f"{summary.asr_converged_db:>8.1f} {summary.asr_peak_db:>7.1f}",
            f"  leak {summary.leak_db:+.1f} dB over the ASR floor; suppression {summary.suppression_db:.1f} dB",
        ]
        for window in verify.settling:
            span = f"{window.start_s:g}-{window.end_s:g} s"
            lines.append(f"  {span:<10} mic {window.mic_db:6.1f}  "
                         f"ASR {window.asr_db:6.1f}  leak {window.leak_db:5.1f}  "
                         f"suppression {window.suppression_db:5.1f}")
        if verify.octaves:
            lines.append("  per octave (Hz): " + "  ".join(
                f"{band.low_hz}: {band.suppression_db:.1f}" for band in verify.octaves))
    if verify.converged is not None:
        lines.append(f"{CONVERGED} {verify.converged} (latched; supporting evidence only)")
    return lines


def _render_reference(reference: ReferenceResult | None) -> list[str]:
    if reference is None:
        return []
    lines = ["", "== reference == (the processed output while the programme plays, as deployed and "
                 "with the reference withheld)"]
    taps = reference.taps
    lines.append(f"recorded from {reference.source}"
                 + (f", mux ({taps[0][0]},{taps[0][1]}) / ({taps[1][0]},{taps[1][1]})" if taps else "")
                 + "; withheld by muting the reference sink's node, "
                 + ("which held" if reference.withheld else "which did NOT hold"))
    comparison = reference.comparison
    if comparison is None:
        return lines
    span = f"{comparison.window[0]:g}-{comparison.window[1]:g} s"
    tapped = comparison.with_reference.tap_db is not None
    lines.append(f"  {'':<18} {'floor':>7} {span:>10} {'peak':>7}" + (f" {'ref tap':>8}" if tapped else ""))
    for label, take in (("with reference", comparison.with_reference),
                        ("reference withheld", comparison.without_reference)):
        lines.append(f"  {label:<18} {take.floor_db:>7.1f} {take.level_db:>10.1f} {take.peak_db:>7.1f}"
                     + (f" {take.tap_db:>8.1f}" if take.tap_db is not None else ""))
    worth = (f"takes {comparison.removed_db:.1f} dB off" if comparison.removed_db >= 0
             else f"adds {-comparison.removed_db:.1f} dB to")
    lines.append(f"  the reference {worth} the echo, which stood "
                 f"{comparison.rise_db:.1f} dB over the quiet without it")
    for window in comparison.windows:
        span = f"{window.start_s:g}-{window.end_s:g} s"
        lines.append(f"  {span:<10} with {window.with_db:6.1f}  withheld {window.without_db:6.1f}  "
                     f"removed {window.removed_db:5.1f}")
    if comparison.octaves:
        lines.append("  removed per octave (Hz): " + "  ".join(
            f"{band.low_hz}: {band.removed_db:.1f}" for band in comparison.octaves))
    return lines


def _render_headrooms(trials: list[HeadroomTrial]) -> list[str]:
    if not trials:
        return []
    lines = ["", "== headrooms == (the reference check at other output headrooms, 48 kHz frames; "
                 "more headroom moves the reference earlier against the echo)",
             f"  {'headroom':>8} {'reads':>6} {'pcm delay':>9} {'with':>7} {'withheld':>8} {'removed':>7}  "
             "removed per octave (Hz)"]
    for trial in trials:
        comparison = trial.reference.comparison if trial.reference else None
        head = (f"  {trial.frames:>8} {_shown(trial.applied):>6} {_shown(trial.output_delay_frames):>9}")
        if comparison is None:
            lines.append(f"{head} {trial.error or 'no comparison'}")
            continue
        octaves = "  ".join(f"{band.low_hz}: {band.removed_db:.1f}" for band in comparison.octaves)
        lines.append(f"{head} {comparison.with_reference.level_db:>7.1f} "
                     f"{comparison.without_reference.level_db:>8.1f} {comparison.removed_db:>7.1f}  {octaves}"
                     + ("  (deployed)" if trial.deployed else ""))
    return lines


def _shown(value: int | None) -> str:
    return "-" if value is None else str(value)


def render_snippet(report: TuneReport) -> str:
    """The values for the unit's host_vars, each flagged against what is
    deployed now; a value the run did not measure is the deployed one."""
    deployed = report.deployed
    recommendation = report.recommendation
    rows: list[tuple[str, float | None, float | None]] = []
    for key, attribute in INVENTORY_KEYS:
        value = getattr(recommendation, attribute) if recommendation else None
        current = getattr(deployed, attribute) if deployed else None
        rows.append((key, value, current))
    rows.append(("smartamp_aec_reference_period_frames", None,
                 deployed.reference_period_frames if deployed else None))
    date = report.started.split("T")[0]
    lines = [f"# ansible/inventory/host_vars/{report.host}.yml, from make tune on {date};",
             "# keep only the lines that differ from group_vars/all.yml"]
    width = max(len(key) for key, _, _ in rows) + 2
    for key, value, current in rows:
        if value is None and current is None:
            continue
        if value is None:
            shown, comment = current, "not measured; as deployed"
        elif current is None:
            shown, comment = value, "deployed value unknown"
        elif abs(float(value) - float(current)) > 0.005:
            shown, comment = value, f"DIFFERS: deployed {_format(float(current))}"
        else:
            shown, comment = value, "as deployed"
        text = f"{key}: {_format(float(shown)) if shown is not None else ''}"
        lines.append(f"{text:<{width + 8}}# {comment}")
    return "\n".join(lines)
