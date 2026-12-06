"""`smartamp-selftest listen`: how well the amp hears a talker over its own
music.

The control computer plays recorded speech from a second loudspeaker placed
where a person would stand, while this side plays stereo music through the
amp as a listener would have it, and records two things at once: a microphone
before the echo canceller and the ASR output the voice assistant hears. The
same speech track is played in every scene, so a scene over music is laid
over the quiet room's take of the same words, and what the canceller removed,
what it left, and what it did to the speech fall out of the comparison. Wake
phrases are counted by watching the music duck, which is the controller
answering the assistant's wake.

A wake is only a miss if the assistant was free to hear it. So the run
follows the assistant's own log (voice_log.py): it starts each scene on an
idle assistant, counts a phrase spoken into a conversation that was still
running as busy rather than missed, and says the words after a wake phrase
only once the assistant has started listening, by printing `FOLLOW` for the
control computer to answer. A conversation agent that answers with a question
reopens the microphone on its own; the follow-up is said into that as well,
which is what ends it.

A scene over music is only worth reading once the echo path has settled:
the reference takes most of a minute to come to rest after its stream starts,
and a ReSpeaker Lite fixes its delay on the first sound it is sent after it
is powered. So a scene whose music starts a cold path is given a warm-up
first, and the report says which scenes were; a plan can switch that off to
measure the cold start itself, and the scenes are then marked as cold. A plan
can also withhold the reference for the run, by muting its sink's own node as
`tune` does, which is how the canceller's worth is read off the wakes.

It is not a tier: it is as loud as the music level it is asked to test, it
needs a second loudspeaker and someone to place it, and it reports numbers
rather than passing or failing. The scenes come from a plan the control
computer writes (tools/e2e/src/listen.mjs), with the speech tracks beside it;
this side prints `READY <track>` when a scene is recording and the computer
answers by playing that track. The analysis is analysis.py's, and like `tune`
this is imported only on its own path, so the tiers never need numpy.
"""

from __future__ import annotations

import ast
import json
import re
import shutil
import socket
import tempfile
import threading
import time
import wave
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, cast

import numpy as np
from smartamp_audio import graph

from .analysis import (
    Alignment,
    Signal,
    align,
    align_takes,
    clip_count,
    load_s16_stereo,
    project,
    rms_db,
    speech_band,
    stereo_programme,
)
from .audio import RATE as PLAYBACK_RATE
from .audio import Player, record
from .control import section
from .session import Session
from .voice_log import STT_END, STT_START, INTENT_END, VoiceLog, conversations
from .tune import (
    ASR,
    AUTO_SELECTED_BEAM,
    MIC_AMPLIFIED,
    MIC_GAIN,
    OP_L,
    OP_R,
    REF_GAIN,
    SYS_DELAY,
    mux_of,
    xvf_values,
)


CONTROLLER = "smartamp-controller"
VOICE_ASSISTANT = "smartamp-voice-assistant"

# The array's capture endpoint as the mux leaves it: two DSP outputs at 16 kHz.
RATE = 16000
CHANNELS = 2

# The recording starts this long before the computer is told to play, and
# runs this long past the track's end: the slack for ssh, the player
# starting, and the room.
PRE_ROLL_SECONDS = 1.0
TAIL_SECONDS = 4.0
# Music plays this long before a scene is recorded, so the canceller is
# measured adapted to it, as it is for anyone speaking over a playing amp.
CONVERGE_SECONDS = 15.0
# A scene whose music starts the echo path cold plays this much longer first:
# the reference's buffer overshoots when its stream starts and was within two
# samples of its resting place only after fifty seconds (office-amp, November
# 2026), and a ReSpeaker Lite estimates its one delay on what it hears first.
WARM_UP_SECONDS = 45.0
# An array powered this recently has not had its first sound long enough
# ago to count as settled, whatever the graph looks like.
COLD_ARRAY_SECONDS = 120.0
# The computer's player starts within a few hundred milliseconds of being
# told to; a take is looked for this far either side of the quiet take.
TAKE_SHIFT_SECONDS = 1.0
# The synthetic programme is one seamless loop of this many seconds.
PROGRAMME_LOOP_SECONDS = 20.0
PROGRAMME_SLACK_SECONDS = 10.0
REFERENCE_TIMEOUT_SECONDS = 10.0
# A conversation the last wake opened is left to end before the next scene,
# and the assistant has to have been idle this long before one starts.
RELEASE_TIMEOUT_SECONDS = 45.0
IDLE_SECONDS = 2.0
# The words after a wake phrase are said when the assistant starts listening;
# one that never does within this long after the chime is noted.
LISTEN_WINDOW_SECONDS = 6.0
POLL_SECONDS = 0.1

# A track is found by one clear correlation peak; under this it was not.
MIN_ALIGN_SHARPNESS = 2.0
# Around each cue: the ASR output runs a little behind the microphone.
CUE_PAD_SECONDS = 0.1
# A gap between utterances is measured clear of both.
GAP_AFTER_SECONDS = 0.5
GAP_BEFORE_SECONDS = 0.15
# A wake is credited to a phrase when the music ducks from just before the
# phrase ends to a little after: the detector answers the end of the word.
WAKE_EARLY_SECONDS = 0.5
WAKE_LATE_SECONDS = 2.5
# A duck this soon after the last one ended is the same conversation going
# on: speech to text that ran into the next phrase, and the reply it earned.
CONVERSATION_GAP_SECONDS = 8.0
MUX_ATTEMPTS = 3
# In a quiet room an utterance that does not stand this far over the room
# was never played: a powered loudspeaker left silent goes to standby, and
# swallows the first words that wake it.
AUDIBLE_DB = 6.0
# A sleeping array is powered, enumerates, and has its registers written by
# the tuning service before a run may read it.
ARRAY_WAKE_SECONDS = 40.0
ARRAY_SETTLE_SECONDS = 6.0
# What the assistant made of the words after a wake, as Linux Voice
# Assistant logs it: its own clock, then the event Home Assistant sent back.
TRANSCRIPT = re.compile(
    r"^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+) .*VOICE_ASSISTANT_STT_END, data=\{'text': (.*)\}\s*$")
# A transcript belongs to the wake before it, if that was this recent.
TRANSCRIPT_WINDOW_SECONDS = 15.0


class ListenError(RuntimeError):
    """A scene that could not be measured; the teardown still runs."""


@dataclass(frozen=True)
class Cue:
    """One utterance in a track, in seconds from the track's start. `kind`
    is `speech` (measured), `wake` (counted), or `follow` (the words after a
    wake phrase, which only keep it out of the gaps)."""

    start: float
    end: float
    kind: str
    text: str
    voice: str


@dataclass(frozen=True)
class Track:
    name: str
    path: Path
    seconds: float
    cues: tuple[Cue, ...]


@dataclass(frozen=True)
class Music:
    """What the amp plays under the speech. `kind` is `synthetic`, at a
    stereo `width` (analysis.stereo_programme), or `file`, a 48 kHz stereo
    WAV beside the plan."""

    kind: str
    level: int
    width: float = 0.0
    path: Path | None = None

    def describe(self) -> str:
        if self.kind == "file":
            return f"{self.path.name if self.path else 'file'} at {self.level}%"
        shape = "the same on both channels" if self.width <= 0 else f"stereo width {self.width:g}"
        return f"synthetic programme, {shape}, at {self.level}%"


@dataclass(frozen=True)
class Scene:
    name: str
    track: str
    music: Music | None


@dataclass(frozen=True)
class ArraySetup:
    """What a run asks of an XVF3800 beyond its unused left channel, to try
    a candidate: another tap on either capture channel, and registers held
    for the run. `right` is the channel the assistant hears, so a run with
    one counts wakes through that tap. Everything is put back at the end,
    and none of it outlives the array's next enumeration anyway."""

    left: tuple[int, int] | None = None
    right: tuple[int, int] | None = None
    writes: tuple[tuple[str, tuple[str, ...]], ...] = ()


@dataclass(frozen=True)
class Plan:
    tracks: dict[str, Track]
    scenes: tuple[Scene, ...]
    array: ArraySetup = ArraySetup()
    # Warm a cold echo path up before a scene over music is recorded.
    warm_up: bool = True
    # Hold the far-end reference back from the array for the whole run.
    withhold_reference: bool = False
    # What is said once the assistant is listening after a wake, and how long
    # the longest saying of it lasts. None for a plan whose tracks carry their
    # own follow-ups at fixed times.
    follow: str | None = None
    follow_seconds: float = 0.0

    @classmethod
    def load(cls, path: Path) -> Plan:
        raw: object = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            raise ValueError(f"{path} must hold a JSON object")
        data = cast(dict[str, Any], raw)
        base = path.parent
        tracks: dict[str, Track] = {}
        for name, entry in cast(dict[str, dict[str, Any]], data.get("tracks") or {}).items():
            cues = tuple(
                Cue(start=float(cue["start"]), end=float(cue["end"]), kind=str(cue.get("kind", "speech")),
                    text=str(cue.get("text", "")), voice=str(cue.get("voice", "")))
                for cue in cast(list[dict[str, Any]], entry.get("cues") or [])
            )
            tracks[str(name)] = Track(name=str(name), path=base / str(entry["file"]),
                                      seconds=float(entry["seconds"]), cues=cues)
        scenes: list[Scene] = []
        for entry in cast(list[dict[str, Any]], data.get("scenes") or []):
            music_entry = cast(dict[str, Any] | None, entry.get("music"))
            music = None
            if music_entry:
                file = music_entry.get("file")
                music = Music(kind=str(music_entry.get("kind", "synthetic")),
                              level=int(music_entry.get("level", 60)),
                              width=float(music_entry.get("width", 0.0)),
                              path=base / str(file) if file else None)
            scene = Scene(name=str(entry["name"]), track=str(entry["track"]), music=music)
            if scene.track not in tracks:
                raise ValueError(f"scene {scene.name!r} names an unknown track {scene.track!r}")
            if music and not 1 <= music.level <= 100:
                raise ValueError(f"scene {scene.name!r}: the music level must be 1 to 100")
            if music and music.kind == "file" and music.path is None:
                raise ValueError(f"scene {scene.name!r}: a file scene needs a file")
            scenes.append(scene)
        if not scenes:
            raise ValueError(f"{path} lists no scenes")
        follow = cast(dict[str, Any] | None, data.get("follow"))
        return cls(tracks=tracks, scenes=tuple(scenes), array=_array_setup(data.get("array")),
                   warm_up=bool(data.get("warm_up", True)),
                   withhold_reference=bool(data.get("withhold_reference", False)),
                   follow=str(follow["text"]) if follow and follow.get("text") else None,
                   follow_seconds=float(follow.get("seconds", 0.0)) if follow else 0.0)


@dataclass
class ListenOptions:
    plan: Plan
    force: bool = False
    save: Path | None = None


@dataclass
class CueResult:
    start: float
    end: float
    kind: str
    text: str
    voice: str
    mic_db: float | None = None
    asr_db: float | None = None
    # Against the quiet take of the same words (analysis.project).
    mic_sdr_db: float | None = None
    asr_sdr_db: float | None = None
    asr_kept_db: float | None = None
    asr_similarity: float | None = None
    # Wake phrases only. `busy` is a phrase spoken into a conversation the
    # one before it had left open, which says nothing about the detector.
    woke: bool | None = None
    busy: bool = False
    wake_delay_s: float | None = None
    ducked_s: float | None = None
    # The words asked after the phrase, and what the assistant's speech to
    # text returned for them (None when its log held no transcript).
    asked: str | None = None
    heard: str | None = None
    # A quiet scene only: nothing of it reached the microphone.
    unheard: bool = False
    # A wake only: whether the assistant started listening after it, and
    # whether its conversation agent asked to go on, which reopens the
    # microphone with nobody having woken it.
    listened: bool | None = None
    continued: bool = False


@dataclass
class SceneResult:
    name: str
    track: str
    music: str
    level: int | None
    aligned: bool = False
    offset_s: float | None = None
    sharpness: float | None = None
    # Speech-band levels, dBFS. `noise` is what sits between the utterances:
    # the room when quiet, the music at the microphone and its residual at
    # the ASR output otherwise. `speech` is the quiet take's level of the
    # same utterances, so the ratios compare like with like.
    mic_noise_db: float | None = None
    asr_noise_db: float | None = None
    mic_speech_db: float | None = None
    asr_speech_db: float | None = None
    mic_snr_db: float | None = None
    asr_snr_db: float | None = None
    mic_sdr_db: float | None = None
    asr_sdr_db: float | None = None
    asr_kept_db: float | None = None
    asr_similarity: float | None = None
    mic_clips: int = 0
    asr_clips: int = 0
    wake_phrases: int = 0
    wakes: int = 0
    busy: int = 0
    unheard: int = 0
    # Of the wakes, how many transcripts came back and how many matched.
    transcripts: int = 0
    understood: int = 0
    # Ducks no wake phrase accounts for, in seconds from the track's start.
    false_wakes: list[float] = field(default_factory=lambda: [])
    ducks: list[tuple[float, float]] = field(default_factory=lambda: [])
    # (seconds from the track's start, text) for each transcript logged.
    heard: list[tuple[float, str]] = field(default_factory=lambda: [])
    cues: list[CueResult] = field(default_factory=lambda: [])
    recording: str | None = None
    error: str | None = None
    # A scene over music whose echo path was cold when the music started:
    # how long it was warmed up for, or `cold` when the plan said not to.
    warm_up_s: float = 0.0
    cold: bool = False
    # In a run that withholds the reference: whether it stayed withheld from
    # before this scene's music to after its recording.
    reference_withheld: bool | None = None
    # From the assistant's log, in seconds from the track's start: the spans
    # it was in a conversation, when it started listening, when an intent
    # asked to go on, and when the follow-up was asked for.
    conversations: list[tuple[float, float]] = field(default_factory=lambda: [])
    listening: list[float] = field(default_factory=lambda: [])
    continuations: list[float] = field(default_factory=lambda: [])
    follows: list[float] = field(default_factory=lambda: [])
    # Whether the scene began on an idle assistant.
    started_idle: bool = True


@dataclass
class Step:
    name: str
    ok: bool
    detail: str


@dataclass
class ListenReport:
    host: str
    array: str
    started: str
    registers: dict[str, str] = field(default_factory=lambda: {})
    mux: str = ""
    # Whether the `mic` columns are a microphone before the canceller. On an
    # array with no mux they are the processed output over again.
    raw_microphone: bool = True
    # How the run found the echo path: the array's time on the bus, and
    # whether the reference was already flowing.
    conditions: str = ""
    reference_withheld: bool = False
    wake_observable: bool = False
    # Whether the assistant's own log was followed for the run.
    voice_log: bool = False
    scenes: list[SceneResult] = field(default_factory=lambda: [])
    restore: list[Step] = field(default_factory=lambda: [])
    notes: list[str] = field(default_factory=lambda: [])
    errors: dict[str, str] = field(default_factory=lambda: {})

    @classmethod
    def refused(cls, host: str, reason: str) -> ListenReport:
        report = cls(host=host, array="", started=datetime.now().isoformat(timespec="seconds"))
        report.errors["guard"] = reason
        return report

    def note(self, text: str) -> None:
        if text not in self.notes:
            self.notes.append(text)

    @property
    def exit_code(self) -> int:
        return 0 if not self.errors and all(step.ok for step in self.restore) else 1

    def to_json(self) -> dict[str, Any]:
        return {**asdict(self), "ok": self.exit_code == 0, "text": render_text(self)}

    def render_json(self) -> str:
        return json.dumps(self.to_json(), indent=2)

    def render_text(self) -> str:
        return render_text(self)


def run_listen(session: Session, options: ListenOptions) -> ListenReport:
    return Listener(session, options).run()


@dataclass
class Take:
    """One scene's recording, as the analysis needs it."""

    scene: Scene
    mic: Signal
    asr: Signal
    offset: int
    aligned: bool
    # The starts of the cues that never reached the microphone.
    unheard: set[float] = field(default_factory=lambda: set())


class Listener:
    def __init__(self, session: Session, options: ListenOptions,
                 announce: Callable[[str], None] | None = None) -> None:
        self.session = session
        self.config = session.config
        self.runtime = session.runtime
        self.options = options
        self.announce: Callable[[str], None] = announce or _say
        array = self.config.respeaker
        self.report = ListenReport(
            host=socket.gethostname(),
            array=array.label if array else "",
            started=datetime.now().isoformat(timespec="seconds"),
        )
        self.host_control = bool(array and array.host_control)
        # The XVF3800's left channel is pointed at a microphone for the run.
        # A Lite has no mux and no raw microphone: both its channels are the
        # processed output, so its `mic` columns only repeat the ASR ones.
        self.mic_channel = 0 if self.host_control else 1
        self.withheld = False
        self.voice_log: VoiceLog | None = None
        self.baseline_left: tuple[int, int] | None = None
        self.baseline_right: tuple[int, int] | None = None
        self.baseline_writes: dict[str, list[str]] = {}
        self.touched_array = False
        self.workdir: Path | None = None
        self.programmes: dict[float, Path] = {}
        self.tracks: dict[str, Signal] = {}
        self.references: dict[str, Take] = {}
        self.reference_levels: dict[str, tuple[float, float]] = {}

    def run(self) -> ListenReport:
        refusal = self._refusal()
        if refusal:
            self.report.errors["guard"] = refusal
            return self.report
        try:
            self._baseline()
            for index, scene in enumerate(self.options.plan.scenes):
                result = SceneResult(
                    name=scene.name, track=scene.track,
                    music=scene.music.describe() if scene.music else "none",
                    level=scene.music.level if scene.music else None,
                )
                self.report.scenes.append(result)
                try:
                    self._scene(index, scene, result)
                except Exception as error:  # noqa: BLE001 - one scene must not end the run
                    result.error = f"{type(error).__name__}: {error}"
                    self.report.errors[scene.name] = result.error
        except Exception as error:  # noqa: BLE001 - the teardown still runs
            self.report.errors["baseline"] = f"{type(error).__name__}: {error}"
        finally:
            self._teardown()
        return self.report

    def _refusal(self) -> str:
        config = self.config
        if config.respeaker is None:
            return "no microphone array on this unit"
        if not config.voice.enabled:
            return "the voice capture is not configured on this unit"
        if not self._array_awake():
            return ("the microphone array does not answer, and the controller would not wake it: it cuts the "
                    "array's USB power five minutes after the room empties, so someone has to be in the room")
        if self.options.plan.withhold_reference and not config.aec_reference:
            return "the plan withholds the echo reference, and this unit sends none"
        if not self.options.force and self.session.playing():
            return "something is playing; pass --force to test anyway"
        missing = [str(track.path) for track in self.options.plan.tracks.values() if not track.path.is_file()]
        if missing:
            return f"the plan's tracks are not beside it: {', '.join(missing)}"
        return ""

    def _array_awake(self) -> bool:
        """Whether the array answers, waking a sleeping amp to find out."""
        runtime = self.runtime
        if self._array_answers():
            self._hold_awake()
            return True
        if not self._hold_awake():
            return False
        if not self.session.wait_until(self._array_answers, ARRAY_WAKE_SECONDS):
            return False
        self.session.wait_until(lambda: self.config.voice.input_name in runtime.source_names(), ARRAY_WAKE_SECONDS)
        time.sleep(ARRAY_SETTLE_SECONDS)
        self.report.note("the amp was asleep: the controller was asked to hold it awake for the run")
        return True

    def _array_answers(self) -> bool:
        """Over its control interface where it has one; an array without
        one is there when PipeWire has its capture node."""
        if self.host_control:
            return self.runtime.xvf_host("VERSION") is not None
        return self.config.voice.input_name in self.runtime.source_names()

    def _hold_awake(self) -> bool:
        """Asked again before every scene; one request lasts ten minutes."""
        return bool(self.config.controller) and self.runtime.hold_awake(CONTROLLER)

    # What is measured, and through what.

    def _baseline(self) -> None:
        runtime, report = self.runtime, self.report
        if self.host_control:
            for command in ("VERSION", SYS_DELAY, REF_GAIN, MIC_GAIN):
                values = xvf_values(command, runtime.xvf_host(command))
                report.registers[command] = " ".join(values) if values is not None else "unreadable"
            left = self._read_mux(OP_L)
            right = self._read_mux(OP_R)
            if left is None or right is None:
                raise ListenError("the array's output mux could not be read")
            self.baseline_left, self.baseline_right = left, right
            if right != (ASR, AUTO_SELECTED_BEAM):
                report.note(f"the assistant's channel is mux {right}, not the ASR output {(ASR, AUTO_SELECTED_BEAM)}")
            setup = self.options.plan.array
            for name, values in setup.writes:
                before = xvf_values(name, runtime.xvf_host(name))
                if before is None:
                    raise ListenError(f"{name} could not be read, so it is not written")
                self.baseline_writes[name] = before
                self.touched_array = True
                runtime.xvf_host_write(name, *values)
                report.registers[name] = f"{' '.join(values)} for the run (was {' '.join(before)})"
            if setup.right is not None:
                self._set_mux(OP_R, setup.right)
            left_tap = setup.left or (MIC_AMPLIFIED, 0)
            self._set_mux(OP_L, left_tap)
            report.mux = (
                (f"left {left_tap} for the run" if setup.left else f"left {left_tap} microphone 0 for the run")
                + (f", right {setup.right} for the run (deployed: {right})" if setup.right
                   else f", right {right} as deployed"))
        else:
            report.raw_microphone = False
            report.mux = ("no mux: both capture channels carry the processed output, so there is no microphone "
                          "before the canceller and the mic columns repeat the ASR ones")
        config = self.config
        report.conditions = self._conditions()
        if self.options.plan.withhold_reference:
            self._withhold_reference()
            report.reference_withheld = True
        report.wake_observable = bool(
            config.voice.ducking and config.controller
            and runtime.unit_active(CONTROLLER) and runtime.unit_active(VOICE_ASSISTANT))
        if not report.wake_observable:
            report.note("wake phrases cannot be counted: a wake is seen as the controller ducking the music, "
                        "which needs the controller, the voice assistant and ducking all on")
        if runtime.unit_active(VOICE_ASSISTANT):
            self.voice_log = VoiceLog(lambda: runtime.follow_journal(VOICE_ASSISTANT))
            self.voice_log.start()
            report.voice_log = True
        control = self.session.control
        if config.ceiling is not None:
            self.session.set_ceiling(config.ceiling.percent)
        control.command("set-music-mute", muted=False)
        for name in config.sources:
            control.command("set-source-trim", name=name, percent=100)

    # The echo path: how settled it is, and holding its reference back.

    def _conditions(self) -> str:
        config = self.config
        array = config.respeaker
        powered = self.runtime.usb_powered_seconds(array.usb_id) if array else None
        age = "for an unknown time" if powered is None else f"{_duration(powered)} ago"
        if not config.aec_reference:
            return f"the array was powered {age}; this unit sends it no echo reference"
        flowing = self.session.bridge_present("aec")
        return (f"the array was powered {age}; the echo reference was "
                + ("already flowing" if flowing else "not flowing (the graph was idle)"))

    def _cold(self) -> bool:
        """Whether music started now would start the echo path cold: the
        reference not flowing yet, or an array that has only just been
        powered and may not have heard anything to fix its delay on."""
        config = self.config
        if not config.aec_reference:
            return False
        if not self.session.bridge_present("aec"):
            return True
        array = config.respeaker
        powered = self.runtime.usb_powered_seconds(array.usb_id) if array else None
        return powered is not None and powered < COLD_ARRAY_SECONDS

    def _reference_node(self) -> int | None:
        """The reference sink's node as it is now: an array that
        re-enumerates comes back as a new one."""
        array = self.config.respeaker
        if array is None or not array.match:
            return None
        sink = graph.find_node(self.runtime.pactl_list("sinks"), array.match)
        return graph.object_id(sink) if sink else None

    def _withhold_reference(self) -> None:
        """Mute the reference sink's own node, the mute pactl shows nothing
        of, so the audio manager's pin leaves it alone and the loopback's
        timing stays where it settled (tune.py does the same)."""
        self.withheld = True
        node = self._reference_node()
        runtime = self.runtime
        if node is None:
            raise ListenError("the array's playback sink is not in the graph, so the reference cannot be withheld")
        if not runtime.pw_cli_set_node_mute(node, True) or runtime.pw_cli_node_muted(node) is not True:
            raise ListenError("could not mute the reference sink's node")

    def _reference_is_withheld(self) -> bool:
        node = self._reference_node()
        return node is not None and self.runtime.pw_cli_node_muted(node) is True

    def _read_mux(self, command: str) -> tuple[int, int] | None:
        """The controller shares the control endpoint, so a read can come
        back as its answer; an implausible one is asked again."""
        for _ in range(MUX_ATTEMPTS):
            read = mux_of(xvf_values(command, self.runtime.xvf_host(command)))
            if read is not None:
                return read
            time.sleep(0.2)
        return None

    def _set_mux(self, command: str, target: tuple[int, int]) -> None:
        self.touched_array = True
        for _ in range(MUX_ATTEMPTS):
            self.runtime.xvf_host_write(command, str(target[0]), str(target[1]))
            if self._read_mux(command) == target:
                return
            time.sleep(0.2)
        raise ListenError(f"{command} would not take {target}")

    # One scene.

    def _scene(self, index: int, scene: Scene, result: SceneResult) -> None:
        track = self.options.plan.tracks[scene.track]
        seconds = PRE_ROLL_SECONDS + track.seconds + TAIL_SECONDS
        self._hold_awake()
        result.started_idle = self._await_idle()
        if not result.started_idle:
            self.report.note(f"{scene.name}: the assistant was still in a conversation when the scene began")
        plan = self.options.plan
        withheld_before: bool | None = None
        if plan.withhold_reference:
            # An array that re-enumerated since the last scene came back
            # with its reference: take it away again before the music.
            if not self._reference_is_withheld():
                self._withhold_reference()
            withheld_before = True
        player: Player | None = None
        cold = False
        if scene.music is not None:
            cold = self._cold()
            self.session.control.command("set-music-volume", percent=scene.music.level)
            player = Player(self.runtime, self.config.music_sink, self._music(scene.music))
            player.start()
        try:
            if scene.music is not None:
                self._await_reference()
                if cold and plan.warm_up:
                    time.sleep(WARM_UP_SECONDS)
                    result.warm_up_s = WARM_UP_SECONDS
                elif cold:
                    result.cold = True
                    self.report.note(f"{scene.name}: recorded from a cold start, as the plan asked: the echo "
                                     "path had only just started, so this scene is the cold start's, not the amp's")
                time.sleep(CONVERGE_SECONDS)
            began = time.time()
            data, ducks, follows = self._record(track, seconds, began)
        finally:
            if player is not None:
                player.stop()
        self._read_log(began, follows, result)
        if withheld_before is not None:
            result.reference_withheld = self._reference_is_withheld()
            if not result.reference_withheld:
                self.report.note(f"{scene.name}: the reference did not stay withheld (the array re-enumerated "
                                 "during the scene), so this is not a scene without it")
        self._await_idle()
        heard = self._transcripts(began) if any(cue.kind == "wake" for cue in track.cues) else []
        if len(data) < int((PRE_ROLL_SECONDS + track.seconds) * RATE) * CHANNELS * 2:
            raise ListenError(f"the capture stopped after {len(data) / (RATE * CHANNELS * 2):.1f} s")
        if self.options.save is not None:
            result.recording = self._save(index, scene, data)
        self._analyse(scene, track, data, ducks, heard, result)

    def _await_reference(self) -> None:
        session = self.session
        bus = session.control.wait_for(
            lambda state: section(state, "music_bus", "available") is True, REFERENCE_TIMEOUT_SECONDS)
        if bus is None:
            self.report.note("the music bus did not come up for a scene's music")
        if self.config.aec_reference and not session.wait_until(
                lambda: session.bridge_present("aec"), REFERENCE_TIMEOUT_SECONDS):
            self.report.note("the echo reference (SmartAmp.aec) did not come up for a scene's music")

    def _record(self, track: Track, seconds: float,
                began: float) -> tuple[bytes, list[tuple[float, float]], list[float]]:
        """Records the scene while watching the music duck, and asks for the
        follow-up each time the assistant starts listening; times are seconds
        from the start of the recording."""
        captured: list[bytes] = []
        following = (self.voice_log is not None and self.options.plan.follow is not None
                     and any(cue.kind == "wake" for cue in track.cues))
        answered: set[float] = set()
        follows: list[float] = []
        failures: list[BaseException] = []
        source = self.config.voice.input_name

        def capture() -> None:
            try:
                captured.append(record(self.runtime, source, seconds, RATE, CHANNELS))
            except Exception as error:  # noqa: BLE001 - reported on the main thread
                failures.append(error)

        recorder = threading.Thread(target=capture, name="smartamp-listen-record", daemon=True)
        started = time.monotonic()
        recorder.start()
        time.sleep(PRE_ROLL_SECONDS)
        self.announce(f"READY {track.name}")
        ducks: list[tuple[float, float]] = []
        since: float | None = None
        while recorder.is_alive():
            ducked = self._ducked()
            now = time.monotonic() - started
            # Only while the scene is still being recorded: words said after
            # it would land in the next scene's quiet.
            if following and self.voice_log is not None and now < seconds:
                for event in self.voice_log.events(began):
                    if event.kind == STT_START and event.at not in answered:
                        answered.add(event.at)
                        self.announce("FOLLOW")
                        follows.append(now)
            if ducked and since is None:
                since = now
            elif ducked is False and since is not None:
                ducks.append((since, now))
                since = None
            time.sleep(POLL_SECONDS)
        recorder.join()
        if since is not None:
            ducks.append((since, seconds))
        if failures:
            raise ListenError(f"recording {source} failed: {failures[0]}")
        return (captured[0] if captured else b""), ducks, follows

    def _ducked(self) -> bool | None:
        try:
            return section(self.session.control.state(), "music_bus", "ducked") is True
        except (OSError, RuntimeError, TimeoutError):
            return None

    def _await_idle(self) -> bool:
        """Waits for the assistant to be out of every conversation, and to
        have stayed out of one for a moment: a reply that asks a question
        starts another run a second or two after the last ended."""
        if not self.report.wake_observable:
            return True
        log = self.voice_log

        def idle() -> bool:
            if self._ducked() is not False:
                return False
            return log is None or log.quiet_since(time.time()) >= IDLE_SECONDS

        return self.session.wait_until(idle, RELEASE_TIMEOUT_SECONDS)

    def _read_log(self, began: float, follows: list[float], result: SceneResult) -> None:
        """What the assistant did during the recording, in seconds from its
        start; _analyse moves them onto the track's own clock."""
        result.follows = follows
        log = self.voice_log
        if log is None:
            return
        events = log.events(began - RELEASE_TIMEOUT_SECONDS)
        result.conversations = [(start - began, end - began)
                                for start, end in conversations(events, time.time()) if end >= began]
        result.listening = [event.at - began for event in events if event.kind == STT_START and event.at >= began]
        result.continuations = [event.at - began for event in events
                                if event.kind == INTENT_END and event.continues and event.at >= began]

    # Music.

    def _music(self, music: Music) -> Path:
        if music.kind == "file":
            if music.path is None or not music.path.is_file():
                raise ListenError(f"the scene's music file is missing: {music.path}")
            return music.path
        if music.width not in self.programmes:
            # One file per width, played by every scene of that width: it
            # has to outlast the longest of them, not the first. Written for
            # the first, it ran out under the last wake phrases of a longer
            # scene, which were then counted as woken over music.
            plan = self.options.plan
            seconds = (WARM_UP_SECONDS + CONVERGE_SECONDS + PRE_ROLL_SECONDS + TAIL_SECONDS
                       + PROGRAMME_SLACK_SECONDS
                       + max(plan.tracks[scene.track].seconds for scene in plan.scenes if scene.music is not None))
            if self.workdir is None:
                self.workdir = Path(tempfile.mkdtemp(prefix="smartamp-listen-"))
                self.workdir.chmod(0o755)
            path = self.workdir / f"programme-{len(self.programmes)}.wav"
            write_programme(path, seconds, music.width)
            path.chmod(0o644)
            self.programmes[music.width] = path
        return self.programmes[music.width]

    # Analysis.

    def _track(self, track: Track) -> Signal:
        if track.name not in self.tracks:
            self.tracks[track.name] = read_mono(track.path, RATE)
        return self.tracks[track.name]

    def _save(self, index: int, scene: Scene, data: bytes) -> str:
        directory = self.options.save
        assert directory is not None
        name = f"{index + 1:02d}-{re.sub(r'[^a-z0-9]+', '-', scene.name.lower()).strip('-')}.wav"
        with wave.open(str(directory / name), "wb") as handle:
            handle.setnchannels(CHANNELS)
            handle.setsampwidth(2)
            handle.setframerate(RATE)
            handle.writeframes(data)
        (directory / name).chmod(0o644)
        return name

    def _transcripts(self, began: float) -> list[tuple[float, str]]:
        """What the assistant's speech to text returned since `began`, in
        seconds from then. Read from the assistant's own log, so it is only
        as good as that log's format: none found is reported as none."""
        if self.voice_log is not None:
            return [(event.at - began, event.text) for event in self.voice_log.events(began)
                    if event.kind == STT_END]
        found: list[tuple[float, str]] = []
        for line in self.runtime.journal(VOICE_ASSISTANT, f"@{int(began)}").splitlines():
            match = TRANSCRIPT.match(line)
            if match is None:
                continue
            try:
                at = datetime.strptime(match.group(1), "%Y-%m-%d %H:%M:%S.%f").timestamp() - began
                text: object = ast.literal_eval(match.group(2))
            except (ValueError, SyntaxError):
                continue
            if at >= 0.0:
                found.append((at, str(text).strip()))
        return found

    def _analyse(self, scene: Scene, track: Track, data: bytes, ducks: list[tuple[float, float]],
                 heard: list[tuple[float, str]], result: SceneResult) -> None:
        pair = load_s16_stereo(data)
        raw_mic, raw_asr = pair[:, self.mic_channel], pair[:, 1 - self.mic_channel]
        result.mic_clips, result.asr_clips = clip_count(raw_mic), clip_count(raw_asr)
        mic, asr = speech_band(raw_mic, RATE), speech_band(raw_asr, RATE)
        reference = self.references.get(scene.track)
        if reference is None:
            found = align(raw_mic, self._track(track), RATE, PRE_ROLL_SECONDS + TAIL_SECONDS)
        else:
            # Against the quiet take, not the file: the two share the room.
            # The canceller's output is tried where the microphone is all music.
            found = align_takes(mic, reference.mic, RATE, TAKE_SHIFT_SECONDS)
            if found.sharpness < MIN_ALIGN_SHARPNESS:
                found = max(found, align_takes(asr, reference.asr, RATE, TAKE_SHIFT_SECONDS),
                            key=lambda candidate: candidate.sharpness)
            found = Alignment(reference.offset + found.offset, found.sharpness)
        result.sharpness = round(found.sharpness, 2)
        result.aligned = found.sharpness >= MIN_ALIGN_SHARPNESS
        offset = found.offset
        if not result.aligned:
            # The words are where the computer was told to play them, give
            # or take its player starting; good enough for levels and wakes.
            offset = reference.offset if reference else int((PRE_ROLL_SECONDS + 0.3) * RATE)
            self.report.note(f"{scene.name}: the speech track was not found in the microphone's recording "
                             f"(sharpness {found.sharpness:.2f}); is the second loudspeaker on and loud enough? "
                             "Its levels are taken where the track should be, and nothing is compared")
        result.offset_s = round(offset / RATE, 3)
        take = Take(scene, mic, asr, offset, result.aligned)
        if scene.music is None and reference is None and take.aligned:
            self.references[scene.track] = take
            reference = None
        shift = offset / RATE
        result.ducks = [(round(start - shift, 2), round(end - shift, 2)) for start, end in ducks]
        result.heard = [(round(at - shift, 2), text) for at, text in heard]
        result.conversations = [(round(start - shift, 2), round(end - shift, 2))
                                for start, end in result.conversations]
        result.listening = [round(at - shift, 2) for at in result.listening]
        result.continuations = [round(at - shift, 2) for at in result.continuations]
        result.follows = [round(at - shift, 2) for at in result.follows]
        self._levels(take, track, reference, result)
        self._wakes(result)

    def _levels(self, take: Take, track: Track, reference: Take | None, result: SceneResult) -> None:
        pad = int(CUE_PAD_SECONDS * RATE)

        def window(source: Take, signal: Signal, cue: Cue) -> Signal:
            start = source.offset + int(cue.start * RATE)
            return signal[max(0, start):max(0, source.offset + int(cue.end * RATE) + pad)]

        for cue in track.cues:
            entry = CueResult(start=cue.start, end=cue.end, kind=cue.kind, text=cue.text, voice=cue.voice)
            result.cues.append(entry)
            if cue.kind == "follow":
                continue
            entry.mic_db = round(rms_db(window(take, take.mic, cue)), 1)
            entry.asr_db = round(rms_db(window(take, take.asr, cue)), 1)
            if reference is None or not take.aligned or cue.start in reference.unheard:
                continue
            mic = project(window(take, take.mic, cue), window(reference, reference.mic, cue), RATE)
            asr = project(window(take, take.asr, cue), window(reference, reference.asr, cue), RATE)
            if mic is not None:
                entry.mic_sdr_db = round(mic.sdr_db, 1)
            if asr is not None:
                entry.asr_sdr_db = round(asr.sdr_db, 1)
                entry.asr_kept_db = round(asr.kept_db, 1)
                entry.asr_similarity = round(asr.similarity, 3)
        # The assistant's replies and the follow-ups are speech too, at
        # times no track records: the room is measured clear of them.
        spoken = [*result.ducks, *result.conversations,
                  *[(at, at + self.options.plan.follow_seconds + 0.5) for at in result.follows]]
        gaps = _gaps(track, spoken)
        mic_gaps = [take.mic[take.offset + int(a * RATE):take.offset + int(b * RATE)] for a, b in gaps]
        asr_gaps = [take.asr[take.offset + int(a * RATE):take.offset + int(b * RATE)] for a, b in gaps]
        if mic_gaps:
            result.mic_noise_db = round(rms_db(np.concatenate(mic_gaps)), 1)
            result.asr_noise_db = round(rms_db(np.concatenate(asr_gaps)), 1)
        if take.scene.music is None and result.mic_noise_db is not None:
            for cue in result.cues:
                cue.unheard = cue.mic_db is not None and cue.mic_db < result.mic_noise_db + AUDIBLE_DB
            take.unheard = {cue.start for cue in result.cues if cue.unheard}
            if take.unheard:
                self.report.note(f"{take.scene.name}: {len(take.unheard)} of its utterances never reached the "
                                 "microphone; a loudspeaker left silent goes to standby and swallows what wakes it")
        measured = [cue for cue in result.cues
                    if cue.kind in ("speech", "wake") and cue.mic_db is not None and not cue.unheard]
        if take.scene.music is None and take.scene.track not in self.reference_levels and measured and take.aligned:
            self.reference_levels[take.scene.track] = (
                _median([cast(float, cue.mic_db) for cue in measured]),
                _median([cast(float, cue.asr_db) for cue in measured]),
            )
        sentences = [cue for cue in result.cues if cue.kind == "speech"]
        result.mic_sdr_db = _median_of(sentences, lambda cue: cue.mic_sdr_db)
        result.asr_sdr_db = _median_of(sentences, lambda cue: cue.asr_sdr_db)
        result.asr_kept_db = _median_of(sentences, lambda cue: cue.asr_kept_db)
        result.asr_similarity = _median_of(sentences, lambda cue: cue.asr_similarity, digits=3)
        speech = self.reference_levels.get(take.scene.track)
        if speech is not None:
            # The talker is as loud at the microphone whatever plays; what
            # reaches the assistant is the quiet level less what was lost.
            kept = result.asr_kept_db if take.scene.music is not None and result.asr_kept_db is not None else 0.0
            result.mic_speech_db, result.asr_speech_db = round(speech[0], 1), round(speech[1] + kept, 1)
            if result.mic_noise_db is not None and result.asr_noise_db is not None:
                result.mic_snr_db = round(speech[0] - result.mic_noise_db, 1)
                result.asr_snr_db = round(speech[1] + kept - result.asr_noise_db, 1)

    def _wakes(self, result: SceneResult) -> None:
        if not self.report.wake_observable:
            return
        claimed: set[int] = set()
        for cue in result.cues:
            if cue.kind != "wake":
                continue
            result.wake_phrases += 1
            if cue.unheard:
                result.unheard += 1
                continue
            earliest, latest = cue.end - WAKE_EARLY_SECONDS, cue.end + WAKE_LATE_SECONDS
            # Spoken into a conversation already running, whether the music
            # showed it (a duck) or only the assistant's log did.
            if any(start < earliest and end > cue.start for start, end in [*result.ducks, *result.conversations]):
                cue.busy = True
                result.busy += 1
                continue
            cue.woke = False
            for index, (start, end) in enumerate(result.ducks):
                if earliest <= start <= latest:
                    claimed.add(index)
                    cue.woke = True
                    cue.wake_delay_s = round(start - cue.end, 2)
                    cue.ducked_s = round(end - start, 1)
                    if self.voice_log is not None:
                        cue.listened = any(start <= at <= start + LISTEN_WINDOW_SECONDS for at in result.listening)
                        cue.continued = any(start <= at <= end + IDLE_SECONDS for at in result.continuations)
                    break
            result.wakes += int(cue.woke)
        self._understood(result)
        self._judge_understanding(result)
        result.false_wakes = [start for index, (start, _) in enumerate(result.ducks)
                              if index not in claimed and not self._inside_conversation(index, result)]

    def _understood(self, result: SceneResult) -> None:
        """Gives each wake the words asked after it and the transcript that
        followed, the earliest one inside its window."""
        cues = result.cues
        for index, cue in enumerate(cues):
            if cue.kind != "wake":
                continue
            follow = cues[index + 1] if index + 1 < len(cues) and cues[index + 1].kind == "follow" else None
            cue.asked = follow.text if follow else self.options.plan.follow
            if not cue.woke:
                continue
            for at, text in result.heard:
                if cue.end <= at <= cue.end + TRANSCRIPT_WINDOW_SECONDS:
                    cue.heard = text
                    result.transcripts += 1
                    result.understood += int(cue.asked is not None and _words(text) == _words(cue.asked))
                    break

    def _judge_understanding(self, result: SceneResult) -> None:
        """Speech to text that understands nothing in a quiet room is not the
        array: Home Assistant's pipeline is not hearing the requests, and the
        conversations it then opens are what the run has to wait out."""
        if result.music != "none" or not result.transcripts or result.understood:
            return
        said = sorted({cue.heard for cue in result.cues if cue.heard is not None})
        self.report.note(f"{result.name}: speech to text understood none of the {result.transcripts} follow-ups in "
                         f"a quiet room (it returned {', '.join(repr(text) for text in said[:3])}): Home Assistant's "
                         "voice pipeline is not hearing requests. The wake counts stand; the understood counts, and "
                         "anything a misheard request set off, do not")
        silent = [cue for cue in result.cues if cue.listened is False]
        if silent:
            self.report.note(f"{result.name}: {len(silent)} wakes were never followed by the assistant listening")

    @staticmethod
    def _inside_conversation(index: int, result: SceneResult) -> bool:
        """A duck that begins while a phrase's own conversation is still
        running is that conversation's reply, not another wake."""
        start = result.ducks[index][0]
        if index > 0 and start - result.ducks[index - 1][1] <= CONVERSATION_GAP_SECONDS:
            return True
        return any(cue.kind == "wake" and cue.start <= start <= cue.end + 15.0 and cue.woke
                   for cue in result.cues)

    # Teardown.

    def _teardown(self) -> None:
        steps: list[tuple[str, Callable[[], str]]] = []
        if self.withheld:
            steps.append(("reference", self._teardown_reference))
        if self.host_control and self.touched_array:
            steps.append(("mux", self._teardown_mux))
        steps.append(("levels", self._teardown_levels))
        for name, action in steps:
            try:
                self.report.restore.append(Step(name, True, action()))
            except Exception as error:  # noqa: BLE001 - restore the rest regardless
                self.report.restore.append(Step(name, False, f"{type(error).__name__}: {error}"))
        if self.workdir is not None:
            shutil.rmtree(self.workdir, ignore_errors=True)
        if self.voice_log is not None:
            self.voice_log.stop()

    def _teardown_reference(self) -> str:
        """A reference left withheld is an echo canceller with nothing to
        cancel, and nothing pactl lists would show it."""
        node = self._reference_node()
        runtime = self.runtime
        if node is None:
            return "the reference sink is not in the graph; a new one starts unmuted"
        if not runtime.pw_cli_set_node_mute(node, False) or runtime.pw_cli_node_muted(node) is not False:
            raise ListenError("the reference sink's node may still be muted; unplug the array and plug it back "
                              "in, or see \"No sound at all, and everything reads unmuted\" in docs/troubleshooting.md")
        return "the reference sink's node reads unmuted"

    def _teardown_mux(self) -> str:
        if self.baseline_left is None or self.baseline_right is None:
            raise ListenError("the mux was never read, so it cannot be put back")
        setup = self.options.plan.array
        detail = f"left channel back on {self.baseline_left}"
        # The assistant's channel first: it is the one something listens to.
        if setup.right is not None:
            self._set_mux(OP_R, self.baseline_right)
            detail += f", right back on {self.baseline_right}"
        self._set_mux(OP_L, self.baseline_left)
        for name, values in self.baseline_writes.items():
            self.runtime.xvf_host_write(name, *values)
            now = xvf_values(name, self.runtime.xvf_host(name))
            if now != values:
                raise ListenError(f"{name} reads {now} after being put back to {values}")
            detail += f", {name} back to {' '.join(values)}"
        return detail

    def _teardown_levels(self) -> str:
        self.session.restore()
        return "music level, mute, ceiling and trims as found"


# Pure helpers.


def _say(line: str) -> None:
    """The line the control computer is waiting on, past any buffering."""
    print(line, flush=True)


def _duration(seconds: float) -> str:
    if seconds < 90:
        return f"{seconds:.0f} s"
    if seconds < 5400:
        return f"{seconds / 60:.0f} min"
    return f"{seconds / 3600:.1f} h"


def _words(text: str) -> list[str]:
    """A sentence as speech to text is compared: its words, lower case."""
    return re.findall(r"[a-z0-9']+", text.lower())


def _array_setup(raw: object) -> ArraySetup:
    if raw is None:
        return ArraySetup()
    if not isinstance(raw, dict):
        raise ValueError("the plan's array block must be an object")
    data = cast(dict[str, Any], raw)

    def tap(name: str) -> tuple[int, int] | None:
        value = data.get(name)
        if value is None:
            return None
        if not (isinstance(value, list) and len(cast(list[object], value)) == 2):
            raise ValueError(f"the plan's array {name} must be [category, source]")
        category, source = cast(list[Any], value)
        return int(category), int(source)

    writes = tuple(
        (str(name), tuple(str(value) for value in cast(list[Any], values)))
        for name, values in cast(dict[str, Any], data.get("writes") or {}).items()
    )
    return ArraySetup(left=tap("left"), right=tap("right"), writes=writes)


def _gaps(track: Track, spoken: list[tuple[float, float]] | None = None) -> list[tuple[float, float]]:
    """The stretches of a track with nobody speaking, clear of the words on
    either side, in seconds from its start. `spoken` is speech the track does
    not hold: the assistant's replies and the follow-ups said after a wake."""
    gaps: list[tuple[float, float]] = []
    cursor = 0.0
    for start, end in sorted([(cue.start, cue.end) for cue in track.cues] + list(spoken or [])):
        if start - GAP_BEFORE_SECONDS > cursor:
            gaps.append((cursor, start - GAP_BEFORE_SECONDS))
        cursor = max(cursor, end + GAP_AFTER_SECONDS)
    if track.seconds > cursor:
        gaps.append((cursor, track.seconds))
    return [(start, end) for start, end in gaps if end - start >= 0.2]


def _median(values: list[float]) -> float:
    return float(np.median(np.array(values, dtype=np.float64)))


def _median_of(cues: list[CueResult], pick: Callable[[CueResult], float | None],
               digits: int = 1) -> float | None:
    values = [value for value in (pick(cue) for cue in cues) if value is not None]
    return round(_median(values), digits) if values else None


def read_mono(path: Path, rate: int) -> Signal:
    """A 16-bit mono WAV at `rate`, as counts."""
    with wave.open(str(path), "rb") as handle:
        if handle.getframerate() != rate or handle.getnchannels() != 1 or handle.getsampwidth() != 2:
            raise ListenError(f"{path.name} must be 16-bit mono at {rate} Hz")
        data = handle.readframes(handle.getnframes())
    return np.frombuffer(data, dtype="<i2").astype(np.float64)


def write_programme(path: Path, seconds: float, width: float) -> None:
    """The synthetic programme as a 48 kHz stereo WAV of at least `seconds`:
    one seamless loop, written as many times as it takes."""
    loop = stereo_programme(PROGRAMME_LOOP_SECONDS, PLAYBACK_RATE, width)
    frames = (loop * 32767.0).astype("<i2").tobytes()
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(2)
        handle.setsampwidth(2)
        handle.setframerate(PLAYBACK_RATE)
        for _ in range(int(seconds // PROGRAMME_LOOP_SECONDS) + 1):
            handle.writeframes(frames)


# Rendering.


def _cell(value: float | None, width: int = 7, digits: int = 1) -> str:
    return f"{'-' if value is None else format(value, f'.{digits}f'):>{width}}"


def render_text(report: ListenReport) -> str:
    lines = [f"smartamp-selftest listen on {report.host} ({report.array or 'no array'}), {report.started}"]
    if report.errors.get("guard"):
        lines.append(f"refused: {report.errors['guard']}")
        return "\n".join(lines)
    if report.registers:
        lines.append("  ".join(f"{name.removeprefix('AUDIO_MGR_')} {value}" for name, value in report.registers.items()))
    lines.append(report.mux)
    if report.conditions:
        lines.append(report.conditions)
    if report.reference_withheld:
        lines.append("THE ECHO REFERENCE WAS WITHHELD for this run: the canceller had nothing to cancel with")
    lines.append("levels are dBFS in the speech band (200-4000 Hz); "
                 + ("mic is a microphone before the canceller, " if report.raw_microphone
                    else "mic repeats ASR on this array, ")
                 + "ASR is what the assistant hears")

    spoken = [scene for scene in report.scenes if any(cue.kind == "speech" for cue in scene.cues) or scene.error]
    if spoken:
        lines += ["", "== speech over music ==",
                  "noise: between the utterances. speech: the quiet take's level, less what was lost (kept).",
                  "SNR: speech over noise. SDR and kept: each utterance against the quiet take of it - how much",
                  "of the take is that speech through any short filter, and the gain it survives at (0 is untouched).",
                  "The second quiet scene is the ceiling a repeat reaches.",
                  f"{'scene':<22} {'noise':>15} {'speech':>15} {'SNR':>15} {'SDR':>15} {'kept':>7} {'alike':>6}",
                  f"{'':<22} {'mic':>7} {'ASR':>7} {'mic':>7} {'ASR':>7} {'mic':>7} {'ASR':>7} {'mic':>7} {'ASR':>7} {'ASR':>7}"]
        for scene in spoken:
            if scene.error:
                lines.append(f"{scene.name:<22} failed: {scene.error}")
                continue
            lines.append(
                f"{scene.name:<22} {_cell(scene.mic_noise_db)} {_cell(scene.asr_noise_db)} "
                f"{_cell(scene.mic_speech_db)} {_cell(scene.asr_speech_db)} "
                f"{_cell(scene.mic_snr_db)} {_cell(scene.asr_snr_db)} "
                f"{_cell(scene.mic_sdr_db)} {_cell(scene.asr_sdr_db)} "
                f"{_cell(scene.asr_kept_db)} {_cell(scene.asr_similarity, 6, 2)}")
        for scene in spoken if report.raw_microphone else []:
            if scene.music != "none" and scene.mic_snr_db is not None and scene.asr_snr_db is not None:
                gained = scene.asr_snr_db - scene.mic_snr_db
                detail = f"{scene.name}: the canceller is worth {gained:+.1f} dB of speech over music"
                if scene.mic_sdr_db is not None and scene.asr_sdr_db is not None:
                    detail += f" by level, {scene.asr_sdr_db - scene.mic_sdr_db:+.1f} dB by SDR"
                lines.append(detail)

    waking = [scene for scene in report.scenes if any(cue.kind == "wake" for cue in scene.cues)]
    if waking:
        lines += ["", "== wake word ==" if report.wake_observable
                  else "== wake word == (not counted: see the notes)"]
        for scene in waking:
            if scene.error:
                lines.append(f"{scene.name:<22} failed: {scene.error}")
                continue
            phrases = [cue for cue in scene.cues if cue.kind == "wake"]
            levels = [cue.mic_db for cue in phrases if cue.mic_db is not None]
            level = f", phrases at {_median(levels):.1f} dBFS at the mic" if levels else ""
            counted = scene.wake_phrases - scene.busy - scene.unheard
            understood = (f", understood {scene.understood}/{scene.wakes}" if scene.transcripts
                          else ", no transcripts in the assistant's log" if scene.wakes else "")
            lines.append(f"{scene.name:<22} woke {scene.wakes}/{counted}{understood}{level}"
                         + (f", {scene.busy} spoken into an open conversation" if scene.busy else ""))
            for cue in phrases:
                if cue.unheard:
                    outcome = "not played: nothing reached the microphone"
                elif cue.busy:
                    outcome = "busy"
                elif cue.woke is None:
                    outcome = "not counted"
                elif cue.woke:
                    outcome = f"woke {cue.wake_delay_s:+.2f} s after the phrase, ducked {cue.ducked_s} s"
                    if cue.listened is False:
                        outcome += ", NEVER LISTENED"
                    if cue.continued:
                        outcome += ", the agent asked to go on"
                    if cue.heard is not None:
                        outcome += f", heard {cue.heard!r}"
                        if cue.asked is not None and _words(cue.heard) != _words(cue.asked):
                            outcome += f" for {cue.asked!r}"
                else:
                    outcome = "MISSED"
                # Against the quiet take of the same phrase, when the run has one.
                ratio = f" ({cue.asr_sdr_db:+.1f} dB over the music)" if cue.asr_sdr_db is not None else ""
                lines.append(f"  {cue.start:6.1f} s  {cue.voice:<10} {cue.text!r}{ratio}: {outcome}")
    stray = [(scene.name, at) for scene in report.scenes for at in scene.false_wakes]
    if stray:
        lines += ["", "== false wakes =="]
        lines += [f"{name}: the music ducked {at:.1f} s into the track with no wake phrase" for name, at in stray]

    lines += ["", "== scenes =="]
    for scene in report.scenes:
        found = (f"track found {scene.offset_s} s in (sharpness {scene.sharpness})" if scene.aligned
                 else f"track NOT found (sharpness {scene.sharpness})")
        clips = f", clipped samples mic {scene.mic_clips} ASR {scene.asr_clips}" if scene.mic_clips or scene.asr_clips else ""
        saved = f", saved as {scene.recording}" if scene.recording else ""
        busy_start = "" if scene.started_idle else "; began with the assistant still in a conversation"
        start = busy_start + (f"; warmed up {scene.warm_up_s:g} s from a cold start" if scene.warm_up_s
                 else "; COLD START, not warmed up" if scene.cold else "")
        withheld = ("" if scene.reference_withheld is None or scene.music == "none"
                    else "; reference withheld" if scene.reference_withheld
                    else "; REFERENCE NOT WITHHELD THROUGHOUT")
        lines.append(f"{scene.name:<22} music: {scene.music}{start}{withheld}; {found}{clips}{saved}")

    lines += ["", "== restore =="]
    lines += [f"{'OK  ' if step.ok else 'FAIL'} {step.name}: {step.detail}" for step in report.restore]
    failures = {name: detail for name, detail in report.errors.items() if name != "guard"}
    if failures:
        lines += ["", "== errors =="]
        lines += [f"{name}: {detail}" for name, detail in failures.items()]
    if report.notes:
        lines += ["", "== notes =="]
        lines += [f"- {note}" for note in report.notes]
    return "\n".join(lines)
