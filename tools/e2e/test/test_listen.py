from __future__ import annotations

import importlib.util
import io
import json
from datetime import datetime
import sys
import tempfile
import threading
import unittest
import wave
from contextlib import redirect_stderr
from pathlib import Path
from typing import TYPE_CHECKING, Any
from unittest import mock

sys.path.insert(0, str(Path(__file__).parents[1]))
sys.path.insert(0, str(Path(__file__).parents[3] / "libs/audio-common/src"))

from selftest.config import SelftestConfig
from selftest.report import Report
from selftest.runtime import Runtime
from selftest.session import Levels, Options, Session

NUMPY = importlib.util.find_spec("numpy") is not None
needs_numpy = unittest.skipUnless(NUMPY, "numpy is not installed (tools/e2e/requirements.txt)")

if TYPE_CHECKING or NUMPY:
    import numpy as np

    from selftest import analysis, listen
    from selftest import voice_log


RATE = 16000

OFFICE: dict[str, Any] = {
    "service_user": "smartamp",
    "uid": 1001,
    "runtime_dir": "/run/user/1001",
    "output_match": "HiFiBerry|snd_rpi_hifiberry|soc_sound",
    "music_sink": "smartamp_music",
    "voice_sink": "smartamp_voice",
    "ceiling": {"card": "sndrpihifiberry", "control": "Digital", "percent": 90},
    "sources": {"sendspin": {"switchable": False}},
    "voice": {"enabled": True, "input_name": "smartamp_voice_input",
              "capture_name": "smartamp_voice_capture", "ducking": True},
    "aec_reference": True,
    "respeaker": {"label": "ReSpeaker XVF3800 USB 4-Mic Array", "usb_id": "2886:001a",
                  "host_control": True, "led": True, "match": "XVF3800"},
    "services": ["smartamp-hifiberry", "smartamp-audio-manager", "smartamp-voice-assistant"],
    "controller": True,
}

LITE: dict[str, Any] = {
    **OFFICE,
    "respeaker": {"label": "ReSpeaker Lite", "usb_id": "2886:0019", "host_control": False,
                  "led": False, "match": "ReSpeaker.?Lite"},
}

SPEECH_CUES = [(1.0, 3.0), (4.5, 6.5), (8.0, 10.0)]
WAKE_CUES = [(1.0, 1.9), (15.0, 15.9), (29.0, 29.9), (43.0, 43.9)]

# The room the fake array sits in, in dBFS at the microphone: a talker, the
# amp's music at 60%, and what the canceller leaves of each at the ASR output.
SPEECH_DB = -40.0
MUSIC_DB = -30.0
RESIDUAL_DB = -52.0
FLOOR_DB = -80.0
SPEECH_KEPT = 0.8


def counts(dbfs: float) -> float:
    return 32768.0 * 10 ** (dbfs / 20.0)


def spoken(seconds: float, cues: list[tuple[float, float]], seed: int) -> Any:
    """A stand-in for a speech track: speech-band noise where the words are,
    at unit level."""
    generator = np.random.default_rng(seed)
    track = np.zeros(int(seconds * RATE))
    for start, end in cues:
        burst = analysis.speech_band(generator.normal(size=int((end - start) * RATE)), RATE)
        track[int(start * RATE):int(start * RATE) + len(burst)] = burst / np.sqrt(np.mean(burst**2))
    return track


def write_track(path: Path, track: Any) -> None:
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(RATE)
        handle.writeframes((track * 3000.0).clip(-32768, 32767).astype("<i2").tobytes())


def fake_programme(path: Path, seconds: float, width: float) -> None:
    path.write_bytes(b"RIFF")


EPOCH = 1_800_000_000.0


class Clock:
    """Time that passes only when the code under test sleeps, and a capture
    that lasts as long as it was asked to on that clock."""

    def __init__(self) -> None:
        self.now = 0.0
        self.deadline = 0.0
        self.done = threading.Event()

    def monotonic(self) -> float:
        return self.now

    def time(self) -> float:
        return EPOCH + self.now

    def sleep(self, seconds: float) -> None:
        self.now += seconds
        if self.now >= self.deadline:
            self.done.set()

    def capture(self, seconds: float) -> None:
        self.deadline = self.now + seconds
        self.done.clear()
        self.done.wait(10.0)


class FakeRoom(Runtime):
    def __init__(self, config: SelftestConfig, tracks: dict[str, Any]) -> None:
        super().__init__(config)
        self.tracks = tracks
        self.clock = Clock()
        self.mux = {"AUDIO_MGR_OP_L": (8, 0), "AUDIO_MGR_OP_R": (7, 3)}
        self.log: list[tuple[str, ...]] = []
        self.music = False
        self.speaker_on = True
        self.scene_started = 0.0
        self.scene = -1
        # Per scene: when, in seconds from the recording's start, the
        # controller ducked the music.
        self.ducks: dict[int, list[tuple[float, float]]] = {}
        self.playing_track = ""
        self.fail_scene: int | None = None
        self.registers = {"AEC_ASROUTONOFF": "1"}
        # An empty room: the array unpowered until the controller is asked.
        self.asleep = False
        self.controller_holds = True
        # A loudspeaker in standby: silent for this long into a recording.
        self.speaker_wakes_after = 0.0
        self.holds = 0
        self.heard_through: list[tuple[tuple[int, int], str]] = []
        # Per scene: what the assistant's speech to text returned, and when
        # in seconds from the recording's start.
        self.transcripts: dict[int, list[tuple[float, str]]] = {}
        # The echo path: whether the reference loopback is up (it comes up
        # with the first music), how long the array has been powered, and
        # the reference sink's own node mute, which pactl shows nothing of.
        self.reference_flowing = True
        self.array_powered = 3600.0
        self.reference_node = 70
        self.node_muted = False
        # After this many recordings the array re-enumerates: a new node,
        # unmuted, as a sleeping amp's wake leaves it.
        self.re_enumerates_after: int | None = None
        self.warm_ups: list[float] = []
        # The assistant's log. Each duck is a conversation it logged: the
        # chime, a run, listening this long after the chime, and an end.
        # `events` adds lines a scene logs beyond those, as (seconds from
        # the recording's start, kind, text, continues), and `before` lines
        # logged before the run, in seconds from the clock's start.
        self.listens_after = 1.2
        self.events: dict[int, list[tuple[float, str, str, bool]]] = {}
        self.before: list[tuple[float, str]] = []
        self.started_at: dict[int, float] = {}

    def unit_active(self, unit: str) -> bool:
        return True

    def hold_awake(self, controller: str) -> bool:
        self.holds += 1
        if self.controller_holds:
            self.asleep = False
        return self.controller_holds

    def source_names(self) -> list[str]:
        return ["smartamp_voice_input", "smartamp_voice_capture"]

    def xvf_host(self, command: str) -> str | None:
        if self.asleep:
            return None
        if command in self.mux:
            category, source = self.mux[command]
            return f"{command} MUX[{category}] {source} "
        if command in self.registers:
            return f"{command} {self.registers[command]} "
        return f"{command} 2 1 1 " if command == "VERSION" else f"{command} 11 "

    def xvf_host_write(self, command: str, *values: str) -> bool:
        self.log.append(("write", command, *values))
        if command in self.mux:
            self.mux[command] = (int(values[0]), int(values[1]))
        else:
            self.registers[command] = " ".join(values)
        return True

    def journal(self, unit: str, since: str) -> str:
        """Linux Voice Assistant's lines as the journal holds them."""
        lines = ["2027-01-15 08:00:00.000 INFO:MpvMediaPlayer:Playing 1 URL(s): wake_word_triggered.flac"]
        for at, text in self.transcripts.get(self.scene, []):
            stamp = datetime.fromtimestamp(EPOCH + self.scene_started + at).strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]
            lines.append(f"{stamp} INFO:linux_voice_assistant.satellite:Voice event: "
                         f"type=VOICE_ASSISTANT_STT_END, data={{'text': {text!r}}}")
        return "\n".join(lines)

    def pactl_list(self, kind: str) -> list[dict[str, Any]]:
        if kind == "sink-inputs":
            flowing = self.reference_flowing or self.music
            return [{"index": 9, "sink": 2, "properties": {"media.name": "SmartAmp.aec"}}] if flowing else []
        if kind == "sinks":
            array = self.config.respeaker
            product = "reSpeaker XVF3800 4-Mic Array" if array and array.host_control else "ReSpeaker Lite"
            return [{"index": 2, "name": "alsa_output.usb-array",
                     "properties": {"device.product.name": product, "object.id": str(self.reference_node)}}]
        return []

    def usb_powered_seconds(self, usb_id: str) -> float | None:
        return self.array_powered

    def pw_cli_set_node_mute(self, node_id: int, muted: bool) -> bool:
        self.log.append(("node-mute", str(node_id), str(muted)))
        if node_id != self.reference_node:
            return False
        self.node_muted = muted
        return True

    def pw_cli_node_muted(self, node_id: int) -> bool | None:
        return self.node_muted if node_id == self.reference_node else None

    def ducked(self) -> bool:
        at = self.clock.now - self.scene_started
        return any(start <= at < end for start, end in self.ducks.get(self.scene, []))

    def voice_events(self) -> list[Any]:
        """What the assistant has logged by now on the fake clock."""
        found = [voice_log.VoiceEvent(EPOCH + at, kind) for at, kind in self.before]
        for scene, started in self.started_at.items():
            lines: list[tuple[float, str, str, bool]] = []
            for start, end in self.ducks.get(scene, []):
                lines += [(start, voice_log.WAKE, "", False), (start + 0.2, voice_log.RUN_START, "", False),
                          (start + self.listens_after, voice_log.STT_START, "", False),
                          (end - 0.3, voice_log.INTENT_END, "", False), (end - 0.2, voice_log.RUN_END, "", False)]
            # LVA's log quotes the transcript with Whisper's leading space,
            # which parsing strips.
            lines += [(at, voice_log.STT_END, text.strip(), False) for at, text in self.transcripts.get(scene, [])]
            lines += self.events.get(scene, [])
            found += [voice_log.VoiceEvent(EPOCH + started + at, kind, text, continues)
                      for at, kind, text, continues in lines]
        return [event for event in found if event.at <= EPOCH + self.clock.now]

    def recording(self, seconds: float) -> bytes:
        self.scene += 1
        self.scene_started = self.clock.now
        self.started_at[self.scene] = self.clock.now
        self.log.append(("record", str(self.mux["AUDIO_MGR_OP_L"]), "music" if self.music else "quiet"))
        self.heard_through.append((self.mux["AUDIO_MGR_OP_R"], self.registers["AEC_ASROUTONOFF"]))
        self.clock.capture(seconds)
        if self.re_enumerates_after is not None and self.scene + 1 == self.re_enumerates_after:
            self.reference_node += 1
            self.node_muted = False
        if self.fail_scene == self.scene:
            raise OSError("the capture device went away")
        total = int(seconds * RATE)
        generator = np.random.default_rng(100 + self.scene)
        track = self.tracks[self.playing_track]
        # The computer starts playing a little after it is told to, and not
        # by the same amount twice.
        offset = int((listen.PRE_ROLL_SECONDS + 0.2 + 0.03 * self.scene) * RATE)
        speech = np.zeros(total)
        if self.speaker_on:
            speech[offset:offset + len(track)] = track[: total - offset]
            speech[: offset + int(self.speaker_wakes_after * RATE)] = 0.0
        music = analysis.speech_band(generator.normal(size=total), RATE) if self.music else np.zeros(total)
        music = music / (np.sqrt(np.mean(music**2)) + 1e-12)
        kept = SPEECH_KEPT if self.music else 1.0
        mic = speech * counts(SPEECH_DB) + music * counts(MUSIC_DB) + generator.normal(size=total) * counts(FLOOR_DB)
        asr = (speech * counts(SPEECH_DB) * kept + music * counts(RESIDUAL_DB)
               + generator.normal(size=total) * counts(FLOOR_DB))
        # A Lite sends its processed output on both channels.
        channels = (mic, asr) if self.config.respeaker and self.config.respeaker.host_control else (asr, asr)
        return np.stack(channels, axis=1).clip(-32768, 32767).astype("<i2").tobytes()


class Harness:
    def __init__(self, data: dict[str, Any], scenes: list[dict[str, Any]],
                 array: dict[str, Any] | None = None, **plan: Any) -> None:
        self.directory = tempfile.TemporaryDirectory()
        base = Path(self.directory.name)
        signals = {"speech": spoken(11.5, SPEECH_CUES, 1), "wake": spoken(55.0, WAKE_CUES, 2)}
        cues = {
            "speech": [{"start": a, "end": b, "kind": "speech", "text": f"sentence {i}", "voice": "Daniel"}
                       for i, (a, b) in enumerate(SPEECH_CUES)],
            "wake": [cue for a, b in WAKE_CUES for cue in (
                {"start": a, "end": b, "kind": "wake", "text": "Okay Nabu", "voice": "Daniel"},
                {"start": b + 1.5, "end": b + 2.3, "kind": "follow", "text": "Never mind.", "voice": "Daniel"})],
        }
        for name, signal in signals.items():
            write_track(base / f"{name}.wav", signal)
        (base / "plan.json").write_text(json.dumps({
            "tracks": {name: {"file": f"{name}.wav", "seconds": len(signal) / RATE, "cues": cues[name]}
                       for name, signal in signals.items()},
            "scenes": scenes,
            **({"array": array} if array else {}),
            **plan,
        }))
        self.config = SelftestConfig.from_mapping(data)
        self.room = FakeRoom(self.config, signals)
        self.session = Session(self.config, self.room, Report("office-amp"), Options())
        self.session.levels = Levels(30, False, 30, 90, {"sendspin": 100}, {})
        self.options = listen.ListenOptions(plan=listen.Plan.load(base / "plan.json"))
        self.commands: list[dict[str, Any]] = []
        self.announced: list[str] = []
        self.programmes: list[float] = []

    def programme(self, path: Path, seconds: float, width: float) -> None:
        self.programmes.append(seconds)
        fake_programme(path, seconds, width)

    def command(self, name: str, /, **fields: Any) -> dict[str, Any]:
        self.commands.append({"command": name, **fields})
        return {"event": "state"}

    def state(self) -> dict[str, Any]:
        return {"event": "state", "music_bus": {"available": True, "ducked": self.room.ducked()}}

    def announce(self, line: str) -> None:
        self.announced.append(line)
        if line.startswith("READY "):
            self.room.playing_track = line.removeprefix("READY ")

    def run(self) -> listen.ListenReport:
        session, room = self.session, self.room

        class FakePlayer:
            def __init__(self, runtime: Runtime, sink: str, path: Path) -> None:
                pass

            def start(self) -> None:
                room.music = True
                # The manager keeps the reference up for minutes after music stops.
                room.reference_flowing = True

            def stop(self) -> None:
                room.music = False

        def recorder(runtime: Runtime, source: str, seconds: float, rate: int, channels: int) -> bytes:
            return room.recording(seconds)

        class FakeVoiceLog:
            def __init__(self, spawn: Any) -> None:
                pass

            def start(self) -> None:
                pass

            def stop(self) -> None:
                room.log.append(("voice-log", "stopped"))

            def events(self, since: float = 0.0) -> list[Any]:
                return [event for event in room.voice_events() if event.at >= since]

            def busy(self, now: float) -> bool:
                spans = voice_log.conversations(self.events(), now)
                return bool(spans) and spans[-1][1] >= now

            def quiet_since(self, now: float) -> float:
                spans = voice_log.conversations(self.events(), now)
                return now if not spans else max(0.0, now - spans[-1][1])

        with mock.patch.object(listen, "time", room.clock), \
                mock.patch("selftest.session.time", room.clock), \
                mock.patch.object(listen, "record", side_effect=recorder), \
                mock.patch.object(listen, "Player", FakePlayer), \
                mock.patch.object(listen, "write_programme", side_effect=self.programme), \
                mock.patch.object(listen, "VoiceLog", FakeVoiceLog), \
                mock.patch.object(session.control, "command", side_effect=self.command), \
                mock.patch.object(session.control, "state", side_effect=self.state), \
                mock.patch.object(session.control, "wait_for", return_value={"event": "state"}), \
                mock.patch.object(session.control, "connect"), \
                mock.patch.object(type(session.control), "connected", new=True), \
                mock.patch.object(session, "playing", return_value=False):
            return listen.Listener(session, self.options, announce=self.announce).run()


QUIET = {"name": "quiet", "track": "speech", "music": None}
AGAIN = {"name": "quiet again", "track": "speech", "music": None}
STEREO = {"name": "stereo 60%", "track": "speech", "music": {"kind": "synthetic", "width": 0.5, "level": 60}}
WAKE = {"name": "wake stereo 60%", "track": "wake", "music": {"kind": "synthetic", "width": 0.5, "level": 60}}


@needs_numpy
class AnalysisTests(unittest.TestCase):
    def test_a_track_is_found_under_music_louder_than_it(self) -> None:
        generator = np.random.default_rng(3)
        track = spoken(11.5, SPEECH_CUES, 1) * 1000.0
        recording = generator.normal(size=RATE * 16) * 3000.0
        recording[20000:20000 + len(track)] += track
        found = analysis.align(recording, track, RATE, 4.0)
        self.assertEqual(found.offset, 20000)
        self.assertGreater(found.sharpness, 3.0)
        absent = analysis.align(generator.normal(size=RATE * 16), track, RATE, 4.0)
        self.assertLess(absent.sharpness, listen.MIN_ALIGN_SHARPNESS)

    def test_a_projection_finds_the_gain_and_what_else_is_there(self) -> None:
        generator = np.random.default_rng(4)
        clean = generator.normal(size=RATE * 2) * 1000.0
        noise = generator.normal(size=RATE * 2) * 1000.0
        take = np.roll(clean, 3) * 0.5 + noise * 0.05
        found = analysis.project(take, clean, RATE)
        assert found is not None
        self.assertAlmostEqual(found.kept_db, -6.02, delta=0.2)
        # Speech at half level over noise at a twentieth: 20 dB.
        self.assertAlmostEqual(found.sdr_db, 20.0, delta=1.0)
        self.assertGreater(found.similarity, 0.99)
        self.assertIsNone(analysis.project(np.zeros(100), np.zeros(100), RATE))
        self.assertIsNone(analysis.project(np.zeros(RATE), np.zeros(RATE), RATE))

    def test_a_projection_allows_the_array_a_different_beam(self) -> None:
        generator = np.random.default_rng(8)
        clean = generator.normal(size=RATE * 3) * 1000.0
        noise = generator.normal(size=RATE * 3) * 1000.0
        # Another beam is another short filter on the same words: here one
        # that turns the waveform over and smears it, at unit power.
        beam = np.array([0.0, -0.6, 0.0, 0.0, 0.5, 0.0, -0.4, 0.3])
        beam = beam / float(np.sqrt(float(np.sum(beam**2))))
        smeared: analysis.Signal = np.convolve(clean, beam)[: len(clean)]
        take = smeared * 0.5 + noise * 0.05
        found = analysis.project(take, clean, RATE)
        assert found is not None
        self.assertAlmostEqual(found.kept_db, -6.02, delta=0.3)
        self.assertAlmostEqual(found.sdr_db, 20.0, delta=1.5)
        unrelated = analysis.project(noise, clean, RATE)
        assert unrelated is not None
        self.assertLess(unrelated.sdr_db, -15.0)

    def test_a_take_is_found_against_the_quiet_take_of_it(self) -> None:
        generator = np.random.default_rng(9)
        room = generator.normal(size=400) * np.exp(-np.arange(400) / 80.0)
        said = np.convolve(spoken(11.5, SPEECH_CUES, 1), room)[: int(11.5 * RATE)] * 300.0
        quiet = np.concatenate([np.zeros(RATE), said, np.zeros(RATE)])
        music = generator.normal(size=len(quiet)) * 3000.0
        for shift in (-2300, 0, 1417):
            later = np.roll(quiet, shift) + music
            found = analysis.align_takes(later, quiet, RATE, 1.0)
            self.assertEqual(found.offset, shift)
            self.assertGreater(found.sharpness, 3.0)
        absent = analysis.align_takes(music, quiet, RATE, 1.0)
        self.assertLess(absent.sharpness, listen.MIN_ALIGN_SHARPNESS)

    def test_the_speech_band_drops_bass_and_keeps_the_voice(self) -> None:
        time_s = np.arange(RATE) / RATE
        bass = np.sin(2 * np.pi * 60 * time_s)
        voice = np.sin(2 * np.pi * 1000 * time_s)
        self.assertLess(analysis.rms_db(analysis.speech_band(bass * 10000, RATE)), -80.0)
        self.assertAlmostEqual(analysis.rms_db(analysis.speech_band(voice * 10000, RATE)),
                               analysis.rms_db(voice * 10000), delta=0.1)

    def test_the_programme_is_as_wide_as_asked_and_loops(self) -> None:
        mono = analysis.stereo_programme(4.0, 48000, 0.0)
        self.assertEqual(float(np.max(np.abs(mono[:, 0] - mono[:, 1]))), 0.0)
        stereo = analysis.stereo_programme(4.0, 48000, 0.5)
        mid, side = stereo.sum(axis=1), stereo[:, 0] - stereo[:, 1]
        # The side sits 6 dB under the mid, give or take the limiter.
        self.assertAlmostEqual(analysis.rms_db(side * 1000) - analysis.rms_db(mid * 1000), -6.0, delta=1.0)
        self.assertLessEqual(float(np.max(np.abs(stereo))), 0.9)
        self.assertAlmostEqual(analysis.rms_db(stereo.reshape(-1) * 32768), -14.0, delta=1.0)
        # Seamless: the step across the loop point is no bigger than any other.
        steps = np.abs(np.diff(stereo[:, 0]))
        self.assertLess(abs(float(stereo[0, 0] - stereo[-1, 0])), float(np.max(steps)) + 1e-9)


@needs_numpy
class ListenTests(unittest.TestCase):
    def test_speech_over_music_is_measured_against_the_quiet_take(self) -> None:
        harness = Harness(OFFICE, [QUIET, AGAIN, STEREO])
        report = harness.run()
        self.assertEqual(report.errors, {})
        self.assertEqual(report.exit_code, 0)
        self.assertEqual(harness.announced, ["READY speech"] * 3)
        quiet, again, stereo = report.scenes
        self.assertTrue(all(scene.aligned for scene in report.scenes))
        assert quiet.offset_s is not None and stereo.offset_s is not None
        self.assertAlmostEqual(quiet.offset_s, 1.2, delta=0.005)
        self.assertAlmostEqual(stereo.offset_s, 1.26, delta=0.005)
        # The quiet room: nothing to compare the first take with, and a
        # repeat of it that is the same words again.
        self.assertIsNone(quiet.asr_sdr_db)
        assert again.asr_sdr_db is not None and again.asr_kept_db is not None
        self.assertGreater(again.asr_sdr_db, 30.0)
        self.assertAlmostEqual(again.asr_kept_db, 0.0, delta=0.2)
        # Over music: 10 dB under it at the microphone, 12 dB over what is
        # left of it at the ASR output less the 1.9 dB of speech lost there.
        assert stereo.mic_snr_db is not None and stereo.asr_snr_db is not None
        assert stereo.mic_sdr_db is not None and stereo.asr_sdr_db is not None
        assert stereo.asr_kept_db is not None
        self.assertAlmostEqual(stereo.mic_snr_db, SPEECH_DB - MUSIC_DB, delta=1.0)
        self.assertAlmostEqual(stereo.asr_snr_db, SPEECH_DB - RESIDUAL_DB + 20 * np.log10(SPEECH_KEPT), delta=1.0)
        self.assertAlmostEqual(stereo.mic_sdr_db, SPEECH_DB - MUSIC_DB, delta=1.5)
        self.assertAlmostEqual(stereo.asr_sdr_db, SPEECH_DB - RESIDUAL_DB + 20 * np.log10(SPEECH_KEPT), delta=1.5)
        self.assertAlmostEqual(stereo.asr_kept_db, 20 * np.log10(SPEECH_KEPT), delta=0.3)
        self.assertIn("stereo 60%: the canceller is worth +20", report.render_text())
        self.assertIn({"command": "set-music-volume", "percent": 60}, harness.commands)

    def test_the_microphone_is_on_the_left_channel_only_for_the_run(self) -> None:
        harness = Harness(OFFICE, [QUIET, STEREO])
        report = harness.run()
        room = harness.room
        self.assertEqual([entry for entry in room.log if entry[0] == "record"],
                         [("record", "(3, 0)", "quiet"), ("record", "(3, 0)", "music")])
        self.assertEqual(room.mux, {"AUDIO_MGR_OP_L": (8, 0), "AUDIO_MGR_OP_R": (7, 3)})
        # The assistant's own channel is never written.
        self.assertFalse(any(entry[1] == "AUDIO_MGR_OP_R" for entry in room.log if entry[0] == "write"))
        self.assertEqual([step.ok for step in report.restore], [True, True])
        self.assertIn({"command": "set-music-volume", "percent": 30}, harness.commands)
        self.assertFalse(room.music)

    def test_wakes_are_the_music_ducking_after_a_phrase(self) -> None:
        harness = Harness(OFFICE, [WAKE])
        lead = listen.PRE_ROLL_SECONDS + 0.2
        harness.room.ducks[0] = [
            (lead + 2.3, lead + 8.0),      # the first phrase wakes it
            # the second is missed
            (lead + 22.0, lead + 31.5),    # nobody spoke, and it runs over the third phrase
            (lead + 44.4, lead + 50.0),    # the fourth wakes it
        ]
        report = harness.run()
        scene = report.scenes[0]
        phrases = [cue for cue in scene.cues if cue.kind == "wake"]
        self.assertEqual([cue.woke for cue in phrases], [True, False, None, True])
        self.assertEqual([cue.busy for cue in phrases], [False, False, True, False])
        self.assertEqual((scene.wakes, scene.wake_phrases, scene.busy), (2, 4, 1))
        assert phrases[0].wake_delay_s is not None
        self.assertAlmostEqual(phrases[0].wake_delay_s, 0.4, delta=0.25)
        self.assertEqual(len(scene.false_wakes), 1)
        self.assertAlmostEqual(scene.false_wakes[0], 22.0, delta=0.25)
        text = report.render_text()
        self.assertIn("woke 2/3", text)
        self.assertIn("MISSED", text)
        self.assertIn("== false wakes ==", text)

    def test_a_wake_phrase_is_compared_with_its_quiet_take_and_the_music_outlasts_it(self) -> None:
        harness = Harness(OFFICE, [QUIET, STEREO, {"name": "wake quiet", "track": "wake", "music": None}, WAKE])
        report = harness.run()
        self.assertEqual(report.errors, {})
        # One programme for both music scenes, long enough for the wake track.
        self.assertEqual(len(harness.programmes), 1)
        self.assertGreater(harness.programmes[0], 55.0 + listen.CONVERGE_SECONDS)
        over_music = [cue for cue in report.scenes[3].cues if cue.kind == "wake"]
        for cue in over_music:
            assert cue.asr_sdr_db is not None
            self.assertAlmostEqual(cue.asr_sdr_db, SPEECH_DB - RESIDUAL_DB + 20 * np.log10(SPEECH_KEPT), delta=3.0)
        self.assertIn("dB over the music)", report.render_text())

    def test_a_conversation_that_runs_on_is_not_a_false_wake(self) -> None:
        harness = Harness(OFFICE, [WAKE])
        lead = listen.PRE_ROLL_SECONDS + 0.2
        # The first phrase's conversation runs into the second phrase, ends,
        # and the reply it earned ducks the music again three seconds later.
        harness.room.ducks[0] = [(lead + 2.3, lead + 21.0), (lead + 24.0, lead + 27.0)]
        scene = harness.run().scenes[0]
        phrases = [cue for cue in scene.cues if cue.kind == "wake"]
        self.assertEqual([cue.busy for cue in phrases], [False, True, False, False])
        self.assertEqual(scene.false_wakes, [])

    def test_a_phrase_a_sleeping_loudspeaker_swallowed_is_not_counted(self) -> None:
        harness = Harness(OFFICE, [{"name": "wake quiet", "track": "wake", "music": None}, WAKE])
        harness.room.speaker_wakes_after = 20.0
        lead = listen.PRE_ROLL_SECONDS + 0.2
        harness.room.ducks[0] = [(lead + 30.3, lead + 35.0), (lead + 44.3, lead + 49.0)]
        report = harness.run()
        quiet, music = report.scenes
        phrases = [cue for cue in quiet.cues if cue.kind == "wake"]
        self.assertEqual([cue.unheard for cue in phrases], [True, True, False, False])
        self.assertEqual((quiet.wakes, quiet.wake_phrases, quiet.unheard), (2, 4, 2))
        self.assertIn("woke 2/2", report.render_text())
        self.assertIn("not played: nothing reached the microphone", report.render_text())
        self.assertTrue(any("never reached the microphone" in note for note in report.notes))
        # The quiet take has nothing to compare those two phrases with.
        over_music = [cue for cue in music.cues if cue.kind == "wake"]
        self.assertEqual([cue.asr_sdr_db is None for cue in over_music], [True, True, False, False])

    def test_a_sleeping_amp_is_woken_and_held_awake_for_the_run(self) -> None:
        harness = Harness(OFFICE, [QUIET, STEREO])
        harness.room.asleep = True
        report = harness.run()
        self.assertEqual(report.errors, {})
        self.assertTrue(all(scene.aligned for scene in report.scenes))
        # Once to wake it, and again before each scene.
        self.assertEqual(harness.room.holds, 3)
        self.assertTrue(any("the amp was asleep" in note for note in report.notes))

    def test_an_array_the_controller_will_not_wake_is_refused(self) -> None:
        harness = Harness(OFFICE, [QUIET])
        harness.room.asleep = True
        harness.room.controller_holds = False
        report = harness.run()
        self.assertIn("does not answer", report.errors["guard"])
        self.assertEqual(harness.room.log, [])

    def test_what_the_assistant_heard_after_a_wake_is_read_from_its_log(self) -> None:
        harness = Harness(OFFICE, [WAKE])
        lead = listen.PRE_ROLL_SECONDS + 0.2
        harness.room.ducks[0] = [(lead + 2.3, lead + 8.0), (lead + 16.3, lead + 21.0), (lead + 44.4, lead + 50.0)]
        harness.room.transcripts[0] = [(lead + 7.5, " Never mind."), (lead + 20.5, " Never mine"), ]
        report = harness.run()
        scene = report.scenes[0]
        phrases = [cue for cue in scene.cues if cue.kind == "wake"]
        self.assertEqual([cue.woke for cue in phrases], [True, True, False, True])
        self.assertEqual([cue.heard for cue in phrases], ["Never mind.", "Never mine", None, None])
        self.assertEqual({cue.asked for cue in phrases}, {"Never mind."})
        self.assertEqual((scene.wakes, scene.transcripts, scene.understood), (3, 2, 1))
        text = report.render_text()
        self.assertIn("woke 3/4, understood 1/3", text)
        self.assertIn("heard 'Never mine' for 'Never mind.'", text)

    def test_a_candidate_tap_is_held_for_the_run_and_put_back(self) -> None:
        harness = Harness(OFFICE, [QUIET, STEREO],
                          array={"left": [7, 0], "right": [7, 2], "writes": {"AEC_ASROUTONOFF": ["0"]}})
        report = harness.run()
        room = harness.room
        self.assertEqual(report.errors, {})
        self.assertEqual([entry for entry in room.log if entry[0] == "record"],
                         [("record", "(7, 0)", "quiet"), ("record", "(7, 0)", "music")])
        self.assertEqual(room.heard_through, [((7, 2), "0"), ((7, 2), "0")])
        self.assertEqual(room.mux, {"AUDIO_MGR_OP_L": (8, 0), "AUDIO_MGR_OP_R": (7, 3)})
        self.assertEqual(room.registers["AEC_ASROUTONOFF"], "1")
        self.assertTrue(all(step.ok for step in report.restore))
        self.assertIn("right (7, 2) for the run (deployed: (7, 3))", report.mux)
        self.assertIn("AEC_ASROUTONOFF back to 1", report.restore[0].detail)

    def test_a_silent_loudspeaker_is_said_not_measured(self) -> None:
        harness = Harness(OFFICE, [QUIET, STEREO])
        harness.room.speaker_on = False
        report = harness.run()
        self.assertFalse(any(scene.aligned for scene in report.scenes))
        self.assertIsNone(report.scenes[1].asr_sdr_db)
        self.assertTrue(any("is the second loudspeaker on" in note for note in report.notes))

    def test_a_scene_that_fails_still_puts_the_amp_back(self) -> None:
        harness = Harness(OFFICE, [QUIET, STEREO])
        harness.room.fail_scene = 1
        report = harness.run()
        self.assertIn("stereo 60%", report.errors)
        self.assertEqual(report.exit_code, 1)
        self.assertEqual(harness.room.mux["AUDIO_MGR_OP_L"], (8, 0))
        self.assertFalse(harness.room.music)
        self.assertIn({"command": "set-music-volume", "percent": 30}, harness.commands)
        self.assertTrue(report.scenes[0].aligned)

    def follow_plan(self) -> dict[str, Any]:
        return {"follow": {"text": "Never mind.", "seconds": 0.8}}

    def wake_only(self, harness: Harness) -> None:
        """The wake track as the computer now writes it: the phrases alone,
        the words after them said when the assistant listens."""
        for track in harness.options.plan.tracks.values():
            object.__setattr__(track, "cues", tuple(cue for cue in track.cues if cue.kind != "follow"))

    def test_the_follow_up_is_said_once_the_assistant_is_listening(self) -> None:
        harness = Harness(OFFICE, [WAKE], **self.follow_plan())
        self.wake_only(harness)
        lead = listen.PRE_ROLL_SECONDS + 0.2
        harness.room.ducks[0] = [(lead + 2.3, lead + 8.0), (lead + 16.3, lead + 22.0)]
        harness.room.transcripts[0] = [(lead + 5.0, "Never mind."), (lead + 19.0, "Never mind.")]
        report = harness.run()
        scene = report.scenes[0]
        self.assertEqual(harness.announced.count("FOLLOW"), 2)
        self.assertEqual(len(scene.follows), 2)
        # Asked for as the assistant started listening, not at a fixed time.
        self.assertAlmostEqual(scene.follows[0], 2.3 + harness.room.listens_after, delta=0.3)
        phrases = [cue for cue in scene.cues if cue.kind == "wake"]
        self.assertEqual([cue.listened for cue in phrases[:2]], [True, True])
        self.assertEqual([cue.asked for cue in phrases[:2]], ["Never mind.", "Never mind."])
        self.assertEqual((scene.wakes, scene.understood), (2, 2))
        self.assertIn(("voice-log", "stopped"), harness.room.log)

    def test_a_phrase_said_into_a_conversation_only_the_log_shows_is_busy_not_missed(self) -> None:
        harness = Harness(OFFICE, [WAKE], **self.follow_plan())
        self.wake_only(harness)
        lead = listen.PRE_ROLL_SECONDS + 0.2
        # The first phrase wakes it, the agent answers with a question, and
        # it listens again with the music no longer ducked, over the second.
        harness.room.ducks[0] = [(lead + 2.3, lead + 8.0)]
        harness.room.events[0] = [
            (lead + 7.6, voice_log.INTENT_END, "", True),
            (lead + 9.0, voice_log.RUN_START, "", False), (lead + 9.1, voice_log.STT_START, "", False),
            (lead + 19.0, voice_log.STT_END, " you", False), (lead + 19.5, voice_log.INTENT_END, "", False),
            (lead + 19.6, voice_log.RUN_END, "", False),
        ]
        report = harness.run()
        scene = report.scenes[0]
        phrases = [cue for cue in scene.cues if cue.kind == "wake"]
        self.assertEqual([cue.busy for cue in phrases], [False, True, False, False])
        self.assertTrue(phrases[0].continued)
        self.assertEqual(scene.busy, 1)
        # The reopened microphone was answered too.
        self.assertEqual(harness.announced.count("FOLLOW"), 2)
        self.assertIn("the agent asked to go on", report.render_text())

    def test_speech_to_text_that_understands_nothing_in_a_quiet_room_is_named(self) -> None:
        quiet_wake = {"name": "wake quiet", "track": "wake", "music": None}
        harness = Harness(OFFICE, [quiet_wake], **self.follow_plan())
        self.wake_only(harness)
        lead = listen.PRE_ROLL_SECONDS + 0.2
        harness.room.ducks[0] = [(lead + 2.3, lead + 8.0), (lead + 16.3, lead + 22.0)]
        harness.room.transcripts[0] = [(lead + 5.0, " you"), (lead + 19.0, " you")]
        report = harness.run()
        self.assertEqual(report.scenes[0].understood, 0)
        self.assertTrue(any("speech to text understood none" in note and "'you'" in note for note in report.notes))

    def test_a_wake_the_assistant_never_listened_after_is_marked(self) -> None:
        harness = Harness(OFFICE, [WAKE], **self.follow_plan())
        self.wake_only(harness)
        harness.room.listens_after = 70.0
        lead = listen.PRE_ROLL_SECONDS + 0.2
        harness.room.ducks[0] = [(lead + 2.3, lead + 8.0)]
        report = harness.run()
        first = [cue for cue in report.scenes[0].cues if cue.kind == "wake"][0]
        self.assertIs(first.listened, False)
        self.assertNotIn("FOLLOW", harness.announced)
        self.assertIn("NEVER LISTENED", report.render_text())

    def test_a_scene_waits_for_a_conversation_already_running(self) -> None:
        harness = Harness(OFFICE, [QUIET], **self.follow_plan())
        harness.room.before = [(-5.0, voice_log.RUN_START), (-4.9, voice_log.STT_START)]
        report = harness.run()
        self.assertFalse(report.scenes[0].started_idle)
        self.assertTrue(any("still in a conversation when the scene began" in note for note in report.notes))
        self.assertIn("began with the assistant still in a conversation", report.render_text())
        harness = Harness(OFFICE, [QUIET], **self.follow_plan())
        harness.room.before = [(-5.0, voice_log.RUN_START), (8.0, voice_log.RUN_END)]
        report = harness.run()
        self.assertTrue(report.scenes[0].started_idle)

    def test_a_lite_has_no_microphone_before_its_canceller(self) -> None:
        harness = Harness(LITE, [QUIET, STEREO])
        report = harness.run()
        self.assertEqual([entry for entry in harness.room.log if entry[0] == "write"], [])
        stereo = report.scenes[1]
        assert stereo.mic_snr_db is not None and stereo.asr_snr_db is not None
        # Both its channels are the processed output, so the two columns
        # are one measurement and say nothing of what the canceller is worth.
        self.assertAlmostEqual(stereo.asr_snr_db, SPEECH_DB - RESIDUAL_DB + 20 * np.log10(SPEECH_KEPT), delta=1.0)
        self.assertEqual(stereo.mic_noise_db, stereo.asr_noise_db)
        self.assertFalse(report.raw_microphone)
        text = report.render_text()
        self.assertIn("mic repeats ASR on this array", text)
        self.assertNotIn("the canceller is worth", text)
        self.assertEqual([step.name for step in report.restore], ["levels"])

    def test_a_sleeping_lite_is_woken_too(self) -> None:
        harness = Harness(LITE, [QUIET])
        names = ["smartamp_voice_capture"]
        harness.room.asleep = True

        def hold(controller: str) -> bool:
            names.append("smartamp_voice_input")
            return True

        with mock.patch.object(harness.room, "source_names", side_effect=lambda: list(names)), \
                mock.patch.object(harness.room, "hold_awake", side_effect=hold):
            report = harness.run()
        self.assertEqual(report.errors, {})
        self.assertTrue(any("the amp was asleep" in note for note in report.notes))

    def test_music_that_starts_a_cold_echo_path_is_warmed_up_first(self) -> None:
        harness = Harness(OFFICE, [QUIET, STEREO, WAKE])
        harness.room.reference_flowing = False
        report = harness.run()
        self.assertEqual(report.errors, {})
        self.assertIn("not flowing", report.conditions)
        quiet, stereo, wake = report.scenes
        self.assertEqual((quiet.warm_up_s, stereo.warm_up_s), (0.0, listen.WARM_UP_SECONDS))
        # The first scene's music brought the reference up, so the next is warm.
        self.assertEqual(wake.warm_up_s, 0.0)
        self.assertFalse(stereo.cold or wake.cold)
        self.assertIn("warmed up 45 s from a cold start", report.render_text())
        # The programme has to outlast the warm-up as well as the scene.
        self.assertGreater(harness.programmes[0], listen.WARM_UP_SECONDS + listen.CONVERGE_SECONDS + 11.5)

    def test_an_array_only_just_powered_is_cold_whatever_the_graph_says(self) -> None:
        harness = Harness(LITE, [QUIET, STEREO])
        harness.room.array_powered = 20.0
        report = harness.run()
        self.assertIn("the array was powered 20 s ago", report.conditions)
        self.assertEqual(report.scenes[1].warm_up_s, listen.WARM_UP_SECONDS)

    def test_a_cold_start_can_be_measured_on_purpose_and_is_marked(self) -> None:
        harness = Harness(OFFICE, [QUIET, STEREO], warm_up=False)
        harness.room.reference_flowing = False
        report = harness.run()
        stereo = report.scenes[1]
        self.assertTrue(stereo.cold)
        self.assertEqual(stereo.warm_up_s, 0.0)
        self.assertTrue(any("recorded from a cold start" in note for note in report.notes))
        self.assertIn("COLD START, not warmed up", report.render_text())

    def test_the_reference_is_withheld_for_the_run_and_given_back(self) -> None:
        harness = Harness(LITE, [QUIET, STEREO], withhold_reference=True)
        report = harness.run()
        self.assertEqual(report.errors, {})
        self.assertTrue(report.reference_withheld)
        self.assertEqual([scene.reference_withheld for scene in report.scenes], [True, True])
        mutes = [entry[2] for entry in harness.room.log if entry[0] == "node-mute"]
        self.assertEqual(mutes, ["True", "False"])
        self.assertFalse(harness.room.node_muted)
        self.assertEqual([step.name for step in report.restore], ["reference", "levels"])
        text = report.render_text()
        self.assertIn("THE ECHO REFERENCE WAS WITHHELD", text)
        self.assertIn("; reference withheld;", text)

    def test_an_array_that_re_enumerates_loses_the_mute_and_the_scene_says_so(self) -> None:
        harness = Harness(LITE, [QUIET, STEREO, WAKE], withhold_reference=True)
        harness.room.re_enumerates_after = 2
        report = harness.run()
        quiet, stereo, wake = report.scenes
        self.assertEqual((quiet.reference_withheld, stereo.reference_withheld, wake.reference_withheld),
                         (True, False, True))
        self.assertTrue(any("did not stay withheld" in note for note in report.notes))
        self.assertIn("REFERENCE NOT WITHHELD THROUGHOUT", report.render_text())
        self.assertFalse(harness.room.node_muted)

    def test_withholding_is_refused_on_a_unit_that_sends_no_reference(self) -> None:
        harness = Harness({**LITE, "aec_reference": False}, [QUIET], withhold_reference=True)
        report = harness.run()
        self.assertIn("sends none", report.errors["guard"])
        self.assertEqual(harness.room.log, [])

    def test_it_refuses_while_someone_is_listening(self) -> None:
        harness = Harness(OFFICE, [QUIET])
        with mock.patch.object(harness.session, "playing", return_value=True), \
                mock.patch.object(harness.session.control, "command", side_effect=harness.command):
            report = listen.Listener(harness.session, harness.options, announce=harness.announce).run()
        self.assertIn("something is playing", report.errors["guard"])
        self.assertEqual(harness.room.log, [])
        self.assertEqual(harness.commands, [])


class VoiceLogTests(unittest.TestCase):
    # Lines as office-amp's Linux Voice Assistant logged them, December 2026,
    # with the chime line as 2.1 names its player.
    LINES = [
        "2026-12-06 19:52:13.003 INFO:MpvMediaPlayer[tts]:Playing 1 URL(s): "
        "/opt/smartamp/linux-voice-assistant/sounds/wake_word_triggered.flac",
        "2026-12-06 19:52:14.225 INFO:linux_voice_assistant.satellite:Voice event: "
        "type=VOICE_ASSISTANT_STT_START, data={}",
        "2026-12-06 19:52:17.532 INFO:linux_voice_assistant.satellite:Voice event: "
        "type=VOICE_ASSISTANT_STT_END, data={'text': ' you'}",
        "2026-12-06 19:52:18.900 INFO:linux_voice_assistant.satellite:Voice event: "
        "type=VOICE_ASSISTANT_INTENT_END, data={'conversation_id': '01M96ECCKHWHQAP9MY9XE5FJNV', "
        "'continue_conversation': '1', 'speech': 'Yes, Matt?'}",
        "2026-12-06 19:52:18.904 INFO:linux_voice_assistant.satellite:Voice event: "
        "type=VOICE_ASSISTANT_RUN_END, data={}",
        "2026-12-06 19:52:21.277 INFO:linux_voice_assistant.satellite:Voice event: "
        "type=VOICE_ASSISTANT_STT_START, data={}",
        "2026-12-06 19:52:46.261 INFO:linux_voice_assistant.satellite:Voice event: "
        "type=VOICE_ASSISTANT_STT_END, data={'text': ' you'}",
        "2026-12-06 19:52:47.719 INFO:linux_voice_assistant.satellite:Voice event: "
        "type=VOICE_ASSISTANT_INTENT_END, data={'conversation_id': 'x', 'continue_conversation': '0'}",
        "2026-12-06 19:52:47.783 INFO:linux_voice_assistant.satellite:Voice event: "
        "type=VOICE_ASSISTANT_RUN_END, data={}",
        "2026-12-06 19:52:48.000 INFO:linux_voice_assistant.satellite:Something else entirely",
    ]

    def test_the_assistants_lines_are_read_as_events(self) -> None:
        events = [event for event in map(voice_log.parse, self.LINES) if event is not None]
        self.assertEqual([event.kind for event in events], [
            "WAKE", "STT_START", "STT_END", "INTENT_END", "RUN_END", "STT_START", "STT_END", "INTENT_END", "RUN_END"])
        self.assertEqual(events[2].text, "you")
        self.assertEqual([event.continues for event in events if event.kind == "INTENT_END"], [True, False])

    def test_a_conversation_the_agent_continued_is_one_conversation(self) -> None:
        events = [event for event in map(voice_log.parse, self.LINES) if event is not None]
        spans = voice_log.conversations(events, events[-1].at + 10.0)
        self.assertEqual(len(spans), 1)
        self.assertAlmostEqual(spans[0][1] - spans[0][0], 34.78, delta=0.01)
        log = voice_log.VoiceLog(lambda: mock.MagicMock())
        for line in self.LINES[:6]:
            log.add(line)
        last = voice_log.parse(self.LINES[5])
        assert last is not None
        self.assertTrue(log.busy(last.at + 1.0))
        for line in self.LINES[6:]:
            log.add(line)
        self.assertFalse(log.busy(last.at + 40.0))
        self.assertAlmostEqual(log.quiet_since(last.at + 40.0), 40.0 - (47.783 - 21.277), delta=0.01)


@needs_numpy
class PlanTests(unittest.TestCase):
    def write(self, plan: dict[str, Any]) -> Path:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        path = Path(directory.name) / "plan.json"
        path.write_text(json.dumps(plan))
        return path

    def test_a_scene_must_name_a_track_and_a_sane_level(self) -> None:
        track: dict[str, Any] = {"file": "speech.wav", "seconds": 5, "cues": []}
        with self.assertRaisesRegex(ValueError, "unknown track"):
            listen.Plan.load(self.write({"tracks": {}, "scenes": [QUIET]}))
        with self.assertRaisesRegex(ValueError, "1 to 100"):
            listen.Plan.load(self.write({"tracks": {"speech": track}, "scenes": [
                {"name": "loud", "track": "speech", "music": {"kind": "synthetic", "level": 140}}]}))
        with self.assertRaisesRegex(ValueError, "no scenes"):
            listen.Plan.load(self.write({"tracks": {"speech": track}, "scenes": []}))

    def test_the_gaps_are_clear_of_the_words(self) -> None:
        track = listen.Track("speech", Path("speech.wav"), 12.0, tuple(
            listen.Cue(start, end, "speech", "", "") for start, end in SPEECH_CUES))
        self.assertEqual(listen._gaps(track), [  # pyright: ignore[reportPrivateUsage]
            (0.0, 0.85), (3.5, 4.35), (7.0, 7.85), (10.5, 12.0)])

    def test_listen_is_a_subcommand_that_needs_a_plan(self) -> None:
        from selftest.__main__ import main

        with self.assertRaises(SystemExit), redirect_stderr(io.StringIO()):
            main(["--config", "/nonexistent.json", "listen"])


if __name__ == "__main__":
    unittest.main()
