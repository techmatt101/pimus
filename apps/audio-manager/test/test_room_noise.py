"""The room's level is read only while the amp is silent, and raises only the voice."""

from __future__ import annotations

# pyright: reportPrivateUsage=false

import array
import math
import os
import selectors
import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

from test_audio_manager import ManagerTestCase, fake_run
from smartamp_audio import process
from audio_manager import pcm, room_noise
from audio_manager.config import AudioConfig, RoomNoiseConfig


def block(decibels: float) -> bytes:
    """One capture block of a square wave at the given level."""
    amplitude = round(pcm.FULL_SCALE * 10 ** (decibels / 20))
    samples = array.array(
        "h",
        [amplitude if index % 2 else -amplitude for index in range(room_noise.BLOCK_SAMPLES)],
    )
    return samples.tobytes()


def config(**overrides: Any) -> RoomNoiseConfig:
    settings: dict[str, Any] = {
        "enabled": True,
        "source": "smartamp_voice_capture",
        "window_seconds": 10,
        "quiet_db": -60,
        "loud_db": -40,
        "boost_percent": 40,
    }
    return RoomNoiseConfig(**{**settings, **overrides})


FOLLOWING: dict[str, Any] = {
    "voice_bus": {"enabled": True, "volume_percent": 50},
    "room_noise": {
        "enabled": True,
        "source": "smartamp_voice_capture",
        "window_seconds": 10,
        "quiet_db": -60,
        "loud_db": -40,
        "boost_percent": 40,
    },
}


class LevelTests(unittest.TestCase):
    def test_a_block_reads_its_level_in_decibels_and_silence_reads_nothing(self) -> None:
        loud = pcm.rms_decibels(block(-20))
        quiet = pcm.rms_decibels(block(-50))
        assert loud is not None and quiet is not None
        self.assertAlmostEqual(loud, -20, delta=0.1)
        self.assertAlmostEqual(quiet, -50, delta=0.5)
        # A source with nothing behind it is not a very quiet room.
        self.assertIsNone(pcm.rms_decibels(bytes(room_noise.BLOCK_BYTES)))
        self.assertIsNone(pcm.rms_decibels(b""))

    def test_the_boost_is_a_straight_line_between_the_quiet_and_loud_levels(self) -> None:
        settings = config()
        self.assertEqual(room_noise.boost_for(None, settings, 40), 0)
        self.assertEqual(room_noise.boost_for(-70, settings, 40), 0)
        self.assertEqual(room_noise.boost_for(-60, settings, 40), 0)
        self.assertEqual(room_noise.boost_for(-50, settings, 40), 20)
        self.assertEqual(room_noise.boost_for(-40, settings, 40), 40)
        self.assertEqual(room_noise.boost_for(-10, settings, 40), 40)
        # In steps, so a decibel of drift is not a write to the bridge.
        self.assertEqual(room_noise.boost_for(-51, settings, 40), 20)
        # A strength of nothing still reads the room and adds nothing.
        self.assertEqual(room_noise.boost_for(-40, settings, 0), 0)
        # And one that is not a whole step is never exceeded.
        self.assertEqual(room_noise.boost_for(-40, settings, 37), 37)


class RoomNoiseTests(unittest.TestCase):
    def setUp(self) -> None:
        self.now = 1000.0
        self.captured: list[str] = []
        self.selector = selectors.DefaultSelector()
        self.addCleanup(self.selector.close)
        self.write_fd = -1

    def capture(self, source: str) -> Any:
        self.captured.append(source)
        read_fd, self.write_fd = os.pipe()
        self.addCleanup(os.close, self.write_fd)
        running = mock.Mock(stdout=open(read_fd, "rb", buffering=0))
        running.poll.return_value = None
        return running

    def make(self, **overrides: Any) -> room_noise.RoomNoise:
        noise = room_noise.RoomNoise(
            config(**overrides), self.selector, 40,
            capture=self.capture, clock=lambda: self.now,
        )
        self.addCleanup(noise.close)
        return noise

    def started(self, **overrides: Any) -> room_noise.RoomNoise:
        noise = self.make(**overrides)
        noise.set_present(True)
        noise.tick()
        return noise

    def hear(self, noise: room_noise.RoomNoise, decibels: float, blocks: int = 1) -> None:
        for _ in range(blocks):
            os.write(self.write_fd, block(decibels))
            noise._read()

    def test_the_capture_starts_only_once_its_source_exists(self) -> None:
        noise = self.make()
        noise.tick()
        self.assertEqual(self.captured, [])
        self.assertIsNone(noise.deadline())

        noise.set_present(True)
        self.assertIsNotNone(noise.deadline())
        noise.tick()
        self.assertEqual(self.captured, ["smartamp_voice_capture"])
        self.assertTrue(noise.status()["available"])
        self.assertIsNone(noise.deadline())

    def test_a_capture_that_dies_is_started_again_after_a_pause(self) -> None:
        noise = self.started()
        os.close(self.write_fd)
        self.write_fd = os.open(os.devnull, os.O_WRONLY)
        noise._read()
        self.assertFalse(noise.running)

        noise.tick()
        self.assertEqual(len(self.captured), 1)
        self.assertEqual(noise.deadline(), 1000.0 + room_noise.RETRY_SECONDS)
        self.now += room_noise.RETRY_SECONDS
        noise.tick()
        self.assertEqual(len(self.captured), 2)

    def test_a_disabled_reader_never_captures(self) -> None:
        noise = self.make(enabled=False)
        noise.set_present(True)
        noise.tick()
        self.assertEqual(self.captured, [])
        self.assertIsNone(noise.deadline())
        self.assertEqual(noise.boost, 0)

    def test_there_is_no_reading_until_enough_of_the_room_has_been_heard(self) -> None:
        noise = self.started()
        noise.listen(True)
        self.now += room_noise.HANGOVER_SECONDS
        # A ten second window is twenty blocks; a quarter of it is five, and
        # the newest two are always held back.
        self.hear(noise, -50, blocks=6)
        self.assertIsNone(noise.level)
        self.assertEqual(noise.boost, 0)
        self.hear(noise, -50)
        self.assertEqual(noise.level, -50)
        self.assertEqual(noise.boost, 20)

    def test_the_reading_is_a_median_so_a_bang_does_not_move_it(self) -> None:
        noise = self.started()
        noise.listen(True)
        self.now += room_noise.HANGOVER_SECONDS
        self.hear(noise, -55, blocks=10)
        self.hear(noise, -10, blocks=2)
        self.hear(noise, -55, blocks=4)
        self.assertEqual(noise.level, -55)

    def test_a_steady_noise_moves_the_reading_within_the_window(self) -> None:
        noise = self.started()
        noise.listen(True)
        self.now += room_noise.HANGOVER_SECONDS
        self.hear(noise, -60, blocks=22)
        self.assertEqual(noise.level, -60)
        self.hear(noise, -40, blocks=22)
        self.assertEqual(noise.level, -40)
        self.assertEqual(noise.boost, 40)

    def test_nothing_is_heard_while_the_amp_plays_or_just_after(self) -> None:
        noise = self.started()
        noise.listen(True)
        self.now += room_noise.HANGOVER_SECONDS
        self.hear(noise, -60, blocks=22)

        noise.listen(False)
        self.hear(noise, -20, blocks=30)
        self.assertEqual(noise.level, -60)

        # The room rings on after the speakers stop.
        noise.listen(True)
        self.hear(noise, -20, blocks=30)
        self.assertEqual(noise.level, -60)

        self.now += room_noise.HANGOVER_SECONDS
        self.hear(noise, -60, blocks=4)
        self.assertEqual(noise.level, -60)

    def test_what_was_heard_as_the_amp_started_playing_is_dropped(self) -> None:
        noise = self.started(window_seconds=2)
        noise.listen(True)
        self.now += room_noise.HANGOVER_SECONDS
        self.hear(noise, -60, blocks=6)
        # A stream is on the graph before a pass has listed it: these two
        # blocks are the start of a song, heard before anyone said so.
        self.hear(noise, -20, blocks=room_noise.HELD_BLOCKS)
        noise.listen(False)
        noise.listen(True)
        self.now += room_noise.HANGOVER_SECONDS
        self.hear(noise, -60, blocks=6)
        self.assertEqual(noise.level, -60)

    def test_a_room_between_two_values_does_not_flick_the_reading(self) -> None:
        noise = self.started(window_seconds=2)
        noise.listen(True)
        self.now += room_noise.HANGOVER_SECONDS
        self.hear(noise, -50, blocks=8)
        self.assertEqual(noise.level, -50)
        self.hear(noise, -50.6, blocks=8)
        self.assertEqual(noise.level, -50)
        self.hear(noise, -52, blocks=8)
        self.assertEqual(noise.level, -52)

    def test_a_source_with_nothing_behind_it_leaves_the_reading_alone(self) -> None:
        noise = self.started()
        noise.listen(True)
        self.now += room_noise.HANGOVER_SECONDS
        self.hear(noise, -45, blocks=22)
        for _ in range(30):
            os.write(self.write_fd, bytes(room_noise.BLOCK_BYTES))
            noise._read()
        self.assertEqual(noise.level, -45)


class VoiceBoostTests(ManagerTestCase):
    def following(self, **overrides: Any) -> Any:
        manager = self.make_manager(
            {**FOLLOWING, "room_noise": {**FOLLOWING["room_noise"], **overrides}}
        )
        self.addCleanup(manager.room_noise.close)
        manager.voice_bus.stream_index = 33
        return manager

    def test_the_boost_is_a_share_of_the_voice_level_carried_by_the_bridge(self) -> None:
        manager = self.following()
        with mock.patch.object(process, "run") as run:
            manager.voice_bus.set_boost(40)
        run.assert_called_once_with("pactl", "set-sink-input-volume", "33", "70%")
        # The level every control surface shows is still the one that was set.
        self.assertEqual(manager.voice_bus.volume, 50)
        self.assertEqual(manager.document()["voice_bus"]["volume"], 50)
        self.assertEqual(manager.document()["voice_bus"]["boost"], 40)

    def test_a_boosted_level_stops_at_full(self) -> None:
        manager = self.following()
        with mock.patch.object(process, "run") as run:
            manager.voice_bus.set_volume(80)
            manager.voice_bus.set_boost(40)
        self.assertEqual(run.call_args.args, ("pactl", "set-sink-input-volume", "33", "100%"))

    def test_a_noisy_room_raises_the_voice_once_the_amp_is_silent(self) -> None:
        manager = self.following()
        manager.room_noise._level = -40
        manager._streams_playing = True
        with mock.patch.object(process, "run") as run:
            manager.follow_room_noise()
        run.assert_not_called()
        self.assertEqual(manager.voice_bus.boost, 0)

        manager._streams_playing = False
        with mock.patch.object(process, "run") as run, self.assertLogs(
            "audio_manager.daemon", level="INFO"
        ):
            manager.follow_room_noise()
        run.assert_called_once_with("pactl", "set-sink-input-volume", "33", "70%")
        self.assertEqual(manager.voice_bus.boost, 40)

    def test_a_reply_keeps_one_level_from_its_first_word_to_its_last(self) -> None:
        manager = self.following()
        manager._streams_playing = False
        connection = mock.Mock()
        manager.control.clients[connection] = b""
        with mock.patch.object(process, "run"):
            manager.commands.apply(connection, {"command": "set-duck", "active": True})
            # The room got louder while the assistant was being spoken to.
            manager.room_noise._level = -40
            manager.follow_room_noise()
            self.assertEqual(manager.voice_bus.boost, 0)

            manager.commands.apply(connection, {"command": "set-duck", "active": False})
            with self.assertLogs("audio_manager.daemon", level="INFO"):
                manager.follow_room_noise()
        self.assertEqual(manager.voice_bus.boost, 40)

    def test_a_duck_let_go_does_not_make_playing_music_look_like_silence(self) -> None:
        manager = self.following()
        connection = mock.Mock()
        manager.control.clients[connection] = b""
        playing = {
            "index": 500,
            "properties": {"media.name": "ALSA Playback"},
            "volume": {"mono": {"value_percent": "100%"}},
        }
        listings: dict[str, Any] = {
            "sink-inputs": [playing],
            "sources": [{"name": "smartamp_voice_capture"}],
        }
        with self._patched_graph(listings, fake_run), mock.patch.object(
            manager.room_noise, "tick"
        ):
            manager.commands.apply(connection, {"command": "set-duck", "active": True})
            manager._note_room_noise()
            manager.commands.apply(connection, {"command": "set-duck", "active": False})
            manager.room_noise._level = -40
            manager.follow_room_noise()
        self.assertTrue(manager._streams_playing)
        self.assertEqual(manager.voice_bus.boost, 0)

    def test_a_pass_says_whether_the_source_is_there_to_capture(self) -> None:
        manager = self.following()
        with self._patched_graph({"sources": []}, fake_run):
            manager._note_room_noise()
        self.assertIsNone(manager.room_noise.deadline())
        with self._patched_graph(
            {"sources": [{"name": "smartamp_voice_capture"}]}, fake_run
        ):
            manager.graph.invalidate()
            manager._note_room_noise()
        self.assertIsNotNone(manager.room_noise.deadline())
        self.assertFalse(manager._streams_playing)

    def test_the_strength_is_moved_over_the_socket_and_applies_at_once(self) -> None:
        manager = self.following()
        manager._streams_playing = False
        manager.room_noise._level = -40
        with mock.patch.object(process, "run"), mock.patch.object(
            manager.room_noise, "tick"
        ), self.assertLogs("audio_manager.daemon", level="INFO"):
            reply, reconcile = manager.commands.apply(
                mock.Mock(), {"command": "set-room-noise-boost", "percent": 20}
            )
        self.assertFalse(reconcile)
        self.assertEqual(reply["room_noise"]["strength"], 20)
        self.assertEqual(reply["room_noise"]["level"], -40)
        self.assertEqual(reply["voice_bus"]["boost"], 20)

    def test_a_hand_on_the_slider_is_heard_even_while_something_plays(self) -> None:
        manager = self.following()
        manager.room_noise._level = -40
        with mock.patch.object(process, "run"), self.assertLogs(
            "audio_manager.daemon", level="INFO"
        ):
            manager.voice_bus.set_boost(40)
            manager._streams_playing = True
            manager.commands.apply(
                mock.Mock(), {"command": "set-room-noise-boost", "percent": 0}
            )
        self.assertEqual(manager.voice_bus.boost, 0)

    def test_the_strength_rejects_anything_but_a_percent(self) -> None:
        manager = self.following()
        for percent in ("50", True, -1, 101, None):
            reply, reconcile = manager.commands.apply(
                mock.Mock(), {"command": "set-room-noise-boost", "percent": percent}
            )
            self.assertEqual(reply["event"], "error")
            self.assertFalse(reconcile)
        self.assertEqual(manager.room_noise.strength, 40)

    def test_a_unit_that_does_not_read_the_room_says_nothing_about_it(self) -> None:
        manager = self.make_manager({"voice_bus": {"enabled": True}})
        document = manager.document()
        self.assertNotIn("room_noise", document)
        self.assertNotIn("boost", document["voice_bus"])
        self.assertNotIn(manager.room_noise.deadline(), (0.0,))
        reply, _ = manager.commands.apply(
            mock.Mock(), {"command": "set-room-noise-boost", "percent": 20}
        )
        self.assertEqual(reply["event"], "error")

    def test_the_strength_survives_a_clean_restart(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        state_path = Path(directory.name) / "state.json"
        manager = self.make_manager(FOLLOWING, state_path=state_path)
        manager.room_noise.strength = 15
        with mock.patch.object(manager, "_run", return_value=0):
            self.assertEqual(manager.execute(), 0)

        restored = self.make_manager(FOLLOWING, state_path=state_path)
        self.assertEqual(restored.room_noise.strength, 15)

        # A provision that moves the default wins over what was saved under
        # the old one, as it does for every other level.
        moved = {**FOLLOWING, "room_noise": {**FOLLOWING["room_noise"], "boost_percent": 60}}
        self.assertEqual(
            self.make_manager(moved, state_path=state_path).room_noise.strength, 60
        )


class RoomNoiseConfigTests(unittest.TestCase):
    def test_a_section_that_could_never_move_the_level_is_refused(self) -> None:
        base: dict[str, Any] = FOLLOWING["room_noise"]
        for broken in (
            {"source": ""},
            {"window_seconds": 0},
            {"quiet_db": -40, "loud_db": -40},
            {"quiet_db": -30, "loud_db": -40},
        ):
            with self.assertRaises(ValueError):
                AudioConfig.from_mapping({"room_noise": {**base, **broken}})

    def test_a_unit_without_the_section_does_not_read_the_room(self) -> None:
        self.assertFalse(AudioConfig.from_mapping({}).room_noise.enabled)
        # Switched off, nothing in the section is held against it.
        off = AudioConfig.from_mapping({"room_noise": {"enabled": False, "source": ""}})
        self.assertFalse(off.room_noise.enabled)
        self.assertTrue(math.isfinite(off.room_noise.window_seconds))


if __name__ == "__main__":
    unittest.main()
