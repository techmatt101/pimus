from __future__ import annotations

import importlib.util
import io
import json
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


class Clock:
    """Time that passes only when the code under test sleeps, and a capture
    that lasts as long as it was asked to on that clock."""

    def __init__(self) -> None:
        self.now = 0.0
        self.deadline = 0.0
        self.done = threading.Event()

    def monotonic(self) -> float:
        return self.now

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

    def unit_active(self, unit: str) -> bool:
        return True

    def xvf_host(self, command: str) -> str | None:
        if command in self.mux:
            category, source = self.mux[command]
            return f"{command} MUX[{category}] {source} "
        return f"{command} 2 1 1 " if command == "VERSION" else f"{command} 11 "

    def xvf_host_write(self, command: str, *values: str) -> bool:
        self.log.append(("write", command, *values))
        self.mux[command] = (int(values[0]), int(values[1]))
        return True

    def pactl_list(self, kind: str) -> list[dict[str, Any]]:
        if kind == "sink-inputs":
            return [{"index": 9, "sink": 2, "properties": {"media.name": "SmartAmp.aec"}}]
        return []

    def ducked(self) -> bool:
        at = self.clock.now - self.scene_started
        return any(start <= at < end for start, end in self.ducks.get(self.scene, []))

    def recording(self, seconds: float) -> bytes:
        self.scene += 1
        self.scene_started = self.clock.now
        self.log.append(("record", str(self.mux["AUDIO_MGR_OP_L"]), "music" if self.music else "quiet"))
        self.clock.capture(seconds)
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
        music = analysis.speech_band(generator.normal(size=total), RATE) if self.music else np.zeros(total)
        music = music / (np.sqrt(np.mean(music**2)) + 1e-12)
        kept = SPEECH_KEPT if self.music else 1.0
        mic = speech * counts(SPEECH_DB) + music * counts(MUSIC_DB) + generator.normal(size=total) * counts(FLOOR_DB)
        asr = (speech * counts(SPEECH_DB) * kept + music * counts(RESIDUAL_DB)
               + generator.normal(size=total) * counts(FLOOR_DB))
        channels = (mic, asr) if self.config.respeaker and self.config.respeaker.host_control else (asr, mic)
        return np.stack(channels, axis=1).clip(-32768, 32767).astype("<i2").tobytes()


class Harness:
    def __init__(self, data: dict[str, Any], scenes: list[dict[str, Any]]) -> None:
        self.directory = tempfile.TemporaryDirectory()
        base = Path(self.directory.name)
        signals = {"speech": spoken(11.5, SPEECH_CUES, 1), "wake": spoken(55.0, WAKE_CUES, 2)}
        cues = {
            "speech": [{"start": a, "end": b, "kind": "speech", "text": f"sentence {i}", "voice": "Daniel"}
                       for i, (a, b) in enumerate(SPEECH_CUES)],
            "wake": [{"start": a, "end": b, "kind": "wake", "text": "Okay Nabu", "voice": "Daniel"}
                     for a, b in WAKE_CUES],
        }
        for name, signal in signals.items():
            write_track(base / f"{name}.wav", signal)
        (base / "plan.json").write_text(json.dumps({
            "tracks": {name: {"file": f"{name}.wav", "seconds": len(signal) / RATE, "cues": cues[name]}
                       for name, signal in signals.items()},
            "scenes": scenes,
        }))
        self.config = SelftestConfig.from_mapping(data)
        self.room = FakeRoom(self.config, signals)
        self.session = Session(self.config, self.room, Report("office-amp"), Options())
        self.session.levels = Levels(30, False, 30, 90, {"sendspin": 100}, {})
        self.options = listen.ListenOptions(plan=listen.Plan.load(base / "plan.json"))
        self.commands: list[dict[str, Any]] = []
        self.announced: list[str] = []

    def command(self, name: str, /, **fields: Any) -> dict[str, Any]:
        self.commands.append({"command": name, **fields})
        return {"event": "state"}

    def state(self) -> dict[str, Any]:
        return {"event": "state", "music_bus": {"available": True, "ducked": self.room.ducked()}}

    def announce(self, line: str) -> None:
        self.announced.append(line)
        self.room.playing_track = line.removeprefix("READY ")

    def run(self) -> listen.ListenReport:
        session, room = self.session, self.room

        class FakePlayer:
            def __init__(self, runtime: Runtime, sink: str, path: Path) -> None:
                pass

            def start(self) -> None:
                room.music = True

            def stop(self) -> None:
                room.music = False

        def recorder(runtime: Runtime, source: str, seconds: float, rate: int, channels: int) -> bytes:
            return room.recording(seconds)

        with mock.patch.object(listen, "time", room.clock), \
                mock.patch("selftest.session.time.sleep"), \
                mock.patch.object(listen, "record", side_effect=recorder), \
                mock.patch.object(listen, "Player", FakePlayer), \
                mock.patch.object(listen, "write_programme", side_effect=fake_programme), \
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
        found = analysis.project(take, clean)
        assert found is not None
        self.assertEqual(found.shift, 3)
        self.assertAlmostEqual(found.kept_db, -6.02, delta=0.1)
        # Speech at half level over noise at a twentieth: 20 dB.
        self.assertAlmostEqual(found.sdr_db, 20.0, delta=0.5)
        self.assertGreater(found.similarity, 0.99)
        self.assertIsNone(analysis.project(np.zeros(100), np.zeros(100)))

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
        # Over music: 10 dB under it at the microphone, 14 dB over what is
        # left of it at the ASR output, with the speech 1.9 dB down.
        assert stereo.mic_snr_db is not None and stereo.asr_snr_db is not None
        assert stereo.mic_sdr_db is not None and stereo.asr_sdr_db is not None
        assert stereo.asr_kept_db is not None
        self.assertAlmostEqual(stereo.mic_snr_db, SPEECH_DB - MUSIC_DB, delta=1.0)
        self.assertAlmostEqual(stereo.asr_snr_db, SPEECH_DB - RESIDUAL_DB, delta=1.0)
        self.assertAlmostEqual(stereo.mic_sdr_db, SPEECH_DB - MUSIC_DB, delta=1.5)
        self.assertAlmostEqual(stereo.asr_sdr_db, SPEECH_DB - RESIDUAL_DB + 20 * np.log10(SPEECH_KEPT), delta=1.5)
        self.assertAlmostEqual(stereo.asr_kept_db, 20 * np.log10(SPEECH_KEPT), delta=0.3)
        self.assertIn("stereo 60%: the canceller is worth +22", report.render_text())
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

    def test_a_lite_is_measured_on_its_own_two_channels(self) -> None:
        harness = Harness(LITE, [QUIET, STEREO])
        report = harness.run()
        self.assertEqual([entry for entry in harness.room.log if entry[0] == "write"], [])
        stereo = report.scenes[1]
        assert stereo.mic_snr_db is not None and stereo.asr_snr_db is not None
        self.assertAlmostEqual(stereo.mic_snr_db, SPEECH_DB - MUSIC_DB, delta=1.0)
        self.assertAlmostEqual(stereo.asr_snr_db, SPEECH_DB - RESIDUAL_DB, delta=1.0)
        self.assertEqual([step.name for step in report.restore], ["levels"])

    def test_it_refuses_while_someone_is_listening(self) -> None:
        harness = Harness(OFFICE, [QUIET])
        with mock.patch.object(harness.session, "playing", return_value=True), \
                mock.patch.object(harness.session.control, "command", side_effect=harness.command):
            report = listen.Listener(harness.session, harness.options, announce=harness.announce).run()
        self.assertIn("something is playing", report.errors["guard"])
        self.assertEqual(harness.room.log, [])
        self.assertEqual(harness.commands, [])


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
