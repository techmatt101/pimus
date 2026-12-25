from __future__ import annotations

# These tests drive a few private daemon methods directly, standing where a
# selector callback or the shutdown path would.
# pyright: reportPrivateUsage=false

import json
import re
import socket
import subprocess
from typing import Any
from unittest import mock

from test_audio_manager import (
    Listings,
    ManagerTestCase,
    completed,
    fake_run,
    volume_writes,
)
from smartamp_audio import graph, process, volume
from smartamp_audio.status import write as write_status
from audio_manager import glide
from audio_manager.system import pw_cli


def stereo(left: int, right: int) -> graph.Node:
    return {
        "volume": {
            "front-left": {"value_percent": f"{left}%"},
            "front-right": {"value_percent": f"{right}%"},
        }
    }


class AudioReliabilityTests(ManagerTestCase):
    def test_all_output_channels_are_pinned_to_unity_behind_the_guard(self) -> None:
        sink: graph.Node = {
            "name": "hifi", "description": "HiFiBerry", "index": 1, **stereo(0, 100)
        }
        self.assertEqual(graph.volume_state(sink), (100, False))
        self.assertFalse(graph.volume_is(sink, 100))
        manager = self.make_manager({})
        with self._patched_graph({"sinks": [sink]}, fake_run) as run:
            manager.output.prepare()
        self.assertEqual(
            [call.args for call in run.call_args_list],
            [
                ("pactl", "set-sink-mute", "hifi", "1"),
                ("pactl", "set-sink-volume", "hifi", "100%"),
            ],
        )
        self.assertTrue(manager.output.guarded)

    def test_music_command_updates_direct_clients_immediately(self) -> None:
        manager = self.make_manager({})
        listings: Listings = {
            "sinks": [{"index": 1, "name": "hifi", "description": "HiFiBerry"}],
            "sink-inputs": [
                {"index": 10, "sink": 1, **stereo(50, 100)},
                {"index": 11, "sink": 2, **stereo(100, 100)},
                {
                    "index": 12,
                    "sink": 1,
                    "properties": {"media.name": "SmartAmp.voice_bridge"},
                },
            ],
        }
        with self._patched_graph(listings, fake_run) as run:
            reply, reconcile = manager.commands.apply(
                mock.Mock(), {"command": "set-music-volume", "percent": 25}
            )
        self.assertEqual(reply["music_bus"]["volume"], 25)
        self.assertFalse(reconcile)
        self.assertEqual(volume_writes(run), [("10", "25%")])

    def test_malformed_socket_messages_do_not_break_the_next_command(self) -> None:
        manager = self.make_manager({})
        connection, client = socket.socketpair()
        self.addCleanup(connection.close)
        self.addCleanup(client.close)
        client.settimeout(1)
        for line in (
            b'{"command": []}',
            b'{"command": {}}',
            b"\xff",
            b"[" * 2000 + b"]" * 2000,
        ):
            with self.subTest(line=line[:40]):
                manager.control._handle(connection, line)
                self.assertEqual(json.loads(client.recv(4096))["event"], "error")
                manager.control._handle(connection, b'{"command":"get-state"}')
                self.assertEqual(json.loads(client.recv(4096))["event"], "state")

    def test_immediate_reconcile_advances_an_existing_deadline(self) -> None:
        manager = self.make_manager({})
        with mock.patch("audio_manager.daemon.time.monotonic", return_value=100.0):
            manager.schedule_reconcile(0.3)
            manager.schedule_reconcile(0.0)
            manager.schedule_reconcile(0.3)
        self.assertEqual(manager.schedule.booked, 100.0)

    def test_aec_readiness_requires_a_stream_and_repairs_every_channel_and_mute(
        self,
    ) -> None:
        manager = self.make_manager(
            {"echo_reference": {"enabled": True, "sink_match": "XVF"}}
        )
        sink: graph.Node = {"name": "xvf", **stereo(0, 100), "mute": False}
        listings: Listings = {
            "sinks": [sink],
            "sources": [{"name": "hifi.monitor"}],
            "modules": [
                {
                    "index": 4,
                    "name": "module-loopback",
                    "argument": "source=hifi.monitor sink=xvf channels=1",
                }
            ],
            "sink-inputs": [],
        }
        with self._patched_graph(listings, fake_run) as run:
            status = manager.echo_reference.reconcile({"name": "hifi"})
        self.assertTrue(status["endpoints_available"])
        self.assertFalse(status["available"])
        self.assertIn(
            mock.call("pactl", "set-sink-volume", "xvf", "100%"), run.call_args_list
        )

        listings["sink-inputs"] = [
            {"index": 5, "owner_module": 4, **stereo(0, 100), "mute": True}
        ]
        manager.graph.invalidate()
        with self._patched_graph(listings, fake_run) as run:
            status = manager.echo_reference.reconcile({"name": "hifi"})
        self.assertTrue(status["available"])
        self.assertIn(
            mock.call("pactl", "set-sink-input-volume", "5", "100%"), run.call_args_list
        )
        self.assertIn(
            mock.call("pactl", "set-sink-input-mute", "5", "0"), run.call_args_list
        )

        with self._patched_graph(listings, fake_run):
            status = manager.echo_reference.reconcile({"name": "hifi"}, wanted=False)
        self.assertTrue(status["endpoints_available"])
        self.assertFalse(status["available"])


class RebuildSafetyTests(ManagerTestCase):
    def setUp(self) -> None:
        self.manager = self._make_manager()
        self.sink: graph.Node = {
            "name": "hifiberry",
            "description": "HiFiBerry",
            "index": 1,
            "mute": False,
            **stereo(80, 80),
        }
        # The music bus's bridge into the output, which appears once its
        # loopback module loads and starts at full volume until held.
        self.stream: graph.Node = {
            "index": 51,
            "owner_module": 50,
            "sink": 1,
            "properties": {"media.name": "SmartAmp.music_bridge"},
            **stereo(100, 100),
        }
        self.listings: Listings = {
            "sinks": [self.sink],
            "sources": [],
            "sink-inputs": [],
            "modules": [],
            "cards": [],
        }
        self.calls: list[tuple[str, ...]] = []
        self.publish_stream = True
        self.fail_gain = False
        self.fail_unmute = False
        self.fail_ramp = False
        # The half of the bridge's level pactl cannot see.
        self.master = 1.0
        # The DAC's own switch, as the boot script leaves it.
        self.dac_on = False
        patches = [
            self._patched_graph(self.listings, self.run_command),
            mock.patch("smartamp_audio.status.write"),
        ]
        for patch in patches:
            patch.__enter__()
            self.addCleanup(patch.__exit__, None, None, None)

    def _make_manager(self) -> Any:
        return self.make_manager(
            {
                "startup_volume_percent": 10,
                "music_bus": {"enabled": True, "sink_name": "background"},
            }
        )

    def run_command(self, *args: str, check: bool = True) -> Any:
        self.calls.append(args)
        command = args[1]
        if args[0] == "amixer":
            if "sset" in args:
                self.dac_on = args[-1] == "unmute"
                return completed(*args)
            switch = "on" if self.dac_on else "off"
            line = f"  Front {{}}: Playback 186 [90%] [-10.50dB] [{switch}]\n"
            return completed(*args, stdout=line.format("Left") + line.format("Right"))
        if args[0] == "pw-cli":
            props = args[4]
            if self.fail_ramp and "volumeRampSamples" in props:
                raise RuntimeError("ramp write failed")
            if levels := re.search(r"channelVolumes: \[([\d.]+)", props):
                percent = round(float(levels[1]) ** (1 / 3) * 100)
                self.stream.update(stereo(percent, percent))
            if master := re.search(r"(?<![A-Za-z])volume: ([\d.]+)", props):
                self.master = float(master[1])
            return completed(*args)
        if command == "load-module":
            if args[2] == "module-null-sink":
                self.listings["modules"].append(
                    {"index": 20, "name": args[2], "argument": " ".join(args[3:])}
                )
                self.listings["sinks"].append(
                    {"name": "background", "index": 2, "owner_module": 20}
                )
                self.listings["sources"].append({"name": "background.monitor"})
                return completed(*args, stdout="20\n")
            self.listings["modules"].append(
                {"index": 50, "name": args[2], "argument": " ".join(args[3:])}
            )
            if self.publish_stream:
                self.listings["sink-inputs"].append(self.stream)
            return completed(*args, stdout="50\n")
        if command == "get-default-sink":
            return completed(*args, stdout="background\n")
        if command == "set-sink-mute":
            if self.fail_unmute and args[3] == "0":
                raise RuntimeError("unmute write failed")
            self.sink["mute"] = args[3] == "1"
        if command == "set-sink-volume":
            self.sink.update(stereo(int(args[3][:-1]), int(args[3][:-1])))
        if command == "set-sink-input-volume":
            if self.fail_gain:
                raise RuntimeError("gain write failed")
            self.stream.update(stereo(int(args[3][:-1]), int(args[3][:-1])))
        return fake_run(*args, check=check)

    def test_boot_protects_before_pinning_or_connecting_and_settled_pass_does_not_mute(
        self,
    ) -> None:
        self.manager.reconcile()
        self.finish_fades(self.manager)
        commands = [call[1] for call in self.calls]
        self.assertLess(
            commands.index("set-sink-mute"), commands.index("set-sink-volume")
        )
        self.assertLess(commands.index("set-sink-mute"), commands.index("load-module"))
        # The bridge comes up from silence only after the unmute, so the lift
        # itself is silent and the music arrives as a fade.
        unmuted = self.calls.index(("pactl", "set-sink-mute", "hifiberry", "0"))
        self.assertTrue(
            all(call[1] == "set-sink-input-volume" for call in self.calls[unmuted + 1 :])
        )
        self.assertGreater(len(self.calls) - unmuted - 1, 1)
        self.assertTrue(graph.volume_is(self.stream, 10))
        self.calls.clear()
        self.manager.reconcile()
        self.assertFalse(any(call[1].startswith("set-") for call in self.calls))

    def test_a_bridge_rebuilt_while_active_is_also_protected(self) -> None:
        self.manager.reconcile()
        self.finish_fades(self.manager)
        # PipeWire drops the bridge module underneath the daemon; the fresh
        # one starts at full volume, so the output is guarded while it lands.
        self.listings["modules"] = [
            module for module in self.listings["modules"] if module["index"] != 50
        ]
        self.listings["sink-inputs"].clear()
        self.stream.update(stereo(100, 100))
        self.calls.clear()
        self.manager.reconcile()
        self.finish_fades(self.manager)
        commands = [call[1] for call in self.calls]
        self.assertLess(commands.index("set-sink-mute"), commands.index("load-module"))
        self.assertFalse(self.sink["mute"])
        self.assertTrue(graph.volume_is(self.stream, 10))

    def test_failed_gain_keeps_output_muted_until_recovery(self) -> None:
        self.fail_gain = True
        self.stream.update(stereo(100, 100))
        self.manager.output.find()
        self.manager.output.guard()
        with self.assertLogs("audio_manager.daemon", level="WARNING"):
            self.assertFalse(self.manager.safe_reconcile())
        self.assertTrue(self.sink["mute"])
        self.fail_gain = False
        self.assertTrue(self.manager.safe_reconcile())
        self.assertFalse(self.sink["mute"])

    def test_a_new_output_guard_pauses_an_existing_wake_fade_until_all_buses_settle(self) -> None:
        self.manager.reconcile()
        deadline = self.manager.fades.deadline()
        self.assertIsNotNone(deadline)
        with mock.patch.object(self.manager.fades, "_clock", return_value=deadline):
            self.manager.fades.tick()
        self.assertFalse(graph.volume_is(self.stream, 0))
        self.manager.output.guard()
        self.manager.voice_bus.settled = False
        with mock.patch.object(self.manager, "_reconcile_graph"):
            self.manager.reconcile()
        self.assertTrue(self.sink["mute"])
        self.assertTrue(graph.volume_is(self.stream, 0))
        self.assertIsNone(self.manager.fades.deadline())
        self.assertTrue(self.manager.music_bus.fresh)
        self.manager.reconcile()
        self.assertFalse(self.sink["mute"])
        self.assertTrue(graph.volume_is(self.stream, 0))
        self.finish_fades(self.manager)
        self.assertTrue(graph.volume_is(self.stream, 10))

    def test_an_unsettled_voice_bus_leaves_music_playing_to_an_open_output(self) -> None:
        self.manager.reconcile()
        self.finish_fades(self.manager)
        self.assertTrue(graph.volume_is(self.stream, 10))
        # The voice bridge's stream is missing for a pass with nothing
        # guarding the output: cutting the music would be the very step the
        # wake fade exists to avoid.
        self.manager.voice_bus.settled = False
        self.calls.clear()
        with mock.patch.object(self.manager, "_reconcile_graph"):
            self.manager.reconcile()
        self.assertFalse(self.sink["mute"])
        self.assertTrue(graph.volume_is(self.stream, 10))
        self.assertFalse(self.manager.music_bus.fresh)
        self.assertNotIn("set-sink-input-volume", {call[1] for call in self.calls})

    def test_unpublished_bridge_keeps_the_guard_and_the_rest_of_the_pass(self) -> None:
        # The stream not being listed yet is not a failure: the pass completes,
        # publishes, and books a retry, with the output held muted meanwhile.
        self.publish_stream = False
        with mock.patch("audio_manager.daemon.time.monotonic", return_value=100.0):
            self.assertTrue(self.manager.safe_reconcile())
        self.assertTrue(self.sink["mute"])
        self.assertEqual(self.manager.schedule.booked, 101.0)
        self.listings["sink-inputs"].append(self.stream)
        self.assertTrue(self.manager.safe_reconcile())
        self.finish_fades(self.manager)
        self.assertFalse(self.sink["mute"])
        self.assertTrue(graph.volume_is(self.stream, 10))

    def test_a_mute_left_on_the_sink_is_released_once_the_pass_settles(self) -> None:
        # A daemon killed mid-guard, or WirePlumber restoring an old mute,
        # leaves the sink muted with nobody to unmute it: the next daemon owns
        # it, so sound always comes back. Silence is a music level, not a mute.
        self.sink["mute"] = True
        self.manager.reconcile()
        self.assertFalse(self.sink["mute"])
        self._restart_manager()
        self.assertFalse(self.sink["mute"])
        self.sink["mute"] = True
        self.manager.reconcile()
        self.assertFalse(self.sink["mute"])

    def test_failed_unmute_retains_guard_until_the_write_succeeds(self) -> None:
        self.fail_unmute = True
        with self.assertLogs("audio_manager.daemon", level="WARNING"):
            self.assertFalse(self.manager.safe_reconcile())
        self.assertTrue(self.manager.output.guarded)
        self.assertTrue(self.sink["mute"])
        self.fail_unmute = False
        self.assertTrue(self.manager.safe_reconcile())
        self.assertFalse(self.manager.output.guarded)
        self.assertFalse(self.sink["mute"])

    def test_failed_pass_withdraws_status_and_recovery_publishes_again(self) -> None:
        with mock.patch("smartamp_audio.status.write", wraps=write_status):
            self.assertTrue(self.manager.safe_reconcile())
            self.assertTrue(self.manager.status_path.exists())
            self.fail_gain = True
            self.stream.update(stereo(100, 100))
            with self.assertLogs("audio_manager.daemon", level="WARNING"):
                self.assertFalse(self.manager.safe_reconcile())
            self.assertFalse(self.manager.status_path.exists())
            self.fail_gain = False
            self.assertTrue(self.manager.safe_reconcile())
            self.assertEqual(
                json.loads(self.manager.status_path.read_text())["sink"], "hifiberry"
            )

    def _name_the_bridge(self) -> None:
        """Give the bridge the PipeWire id a ramped move is written to, and
        bring it up to the startup level."""
        self.stream["properties"]["object.id"] = "77"
        self.manager.reconcile()
        self.finish_fades(self.manager)
        self.assertTrue(graph.volume_is(self.stream, 10))
        self.calls.clear()

    def _bridge_writes(self) -> list[str]:
        """What was written to the bridge, in order: the Props objects sent
        to PipeWire, or a pactl percent."""
        return [
            call[4] if call[0] == "pw-cli" else call[3]
            for call in self.calls
            if call[:3] == ("pw-cli", "set-param", "77")
            or call[:3] == ("pactl", "set-sink-input-volume", "51")
        ]

    @staticmethod
    def _pair(percent: int, master: float) -> str:
        level = f"{volume.gain(percent):.9f}"
        return f"{{ channelVolumes: [{level}, {level}], volume: {master:.9f} }}"

    @staticmethod
    def _ramp(master: float) -> str:
        return (
            f"{{ volume: {master:.9f}, volumeRampSamples: {glide.RAMP_SAMPLES},"
            f" volumeRampStepSamples: {glide.STEP_SAMPLES} }}"
        )

    def test_a_level_move_on_a_playing_bridge_is_ramped_and_leaves_the_master_at_rest(
        self,
    ) -> None:
        self._name_the_bridge()
        # Each move here stands on its own, a second after the last.
        clock = iter(range(1000, 2000))
        self.manager.music_bus._clock = lambda: float(next(clock))
        with mock.patch("audio_manager.glide.time.sleep") as sleep:
            # Up a detent: the pair is swapped so the sound has not moved,
            # then the master ramps the sound to its new level.
            self.manager.set_music_volume(15)
            self.assertEqual(
                self._bridge_writes(),
                [self._pair(15, volume.gain(10) / volume.gain(15)), self._ramp(1.0)],
            )
            self.assertTrue(graph.volume_is(self.stream, 15))
            self.assertEqual(self.master, 1.0)

            # Down a detent is the same two writes, the master above 1 for
            # as long as the ramp lasts.
            self.calls.clear()
            self.manager.set_music_volume(10)
            self.assertEqual(
                self._bridge_writes(),
                [self._pair(10, volume.gain(15) / volume.gain(10)), self._ramp(1.0)],
            )

            # To nothing there is no ratio to start from: the master ramps
            # down, the ramp is waited out, and only then is the pair swapped.
            self.calls.clear()
            sleep.reset_mock()
            self.manager.set_music_mute(True)
            self.assertEqual(self._bridge_writes(), [self._ramp(0.0), self._pair(0, 1.0)])
            self.assertIn(mock.call(glide.SETTLE_SECONDS), sleep.call_args_list)
            self.assertTrue(graph.volume_is(self.stream, 0))

            self.calls.clear()
            self.manager.set_music_mute(False)
            self.assertEqual(self._bridge_writes(), [self._pair(10, 0.0), self._ramp(1.0)])

            # A long way down would need more master than PipeWire allows,
            # so it goes the way a mute does.
            self.manager.set_music_volume(60)
            self.calls.clear()
            self.manager.set_music_volume(20)
            self.assertEqual(
                self._bridge_writes(),
                [self._ramp(volume.gain(20) / volume.gain(60)), self._pair(20, 1.0)],
            )
        self.assertTrue(graph.volume_is(self.stream, 20))
        self.assertEqual(self.master, 1.0)
        self.assertEqual(self.manager.music_bus.gain_applied, 20)
        # The level pactl shows is the level held, so a pass finds nothing to do.
        self.calls.clear()
        self.manager.reconcile()
        self.assertEqual(self._bridge_writes(), [])

    def test_a_dial_being_spun_is_written_whole_and_only_a_move_on_its_own_is_ramped(
        self,
    ) -> None:
        self._name_the_bridge()
        now = {"at": 100.0}
        self.manager.music_bus._clock = lambda: now["at"]
        self.manager.set_music_volume(15)
        self.assertEqual(len(self._bridge_writes()), 2)
        # The next detents arrive as fast as the amp can take them: one
        # process each, the way the dial was before there was a ramp.
        for percent in (20, 25, 20, 0, 30):
            now["at"] += 0.1
            self.calls.clear()
            self.manager.set_music_volume(percent)
            self.assertEqual(self._bridge_writes(), [f"{percent}%"])
            self.assertTrue(graph.volume_is(self.stream, percent))
        # The dial rests, and the next detent is on its own again.
        now["at"] += 0.4
        self.calls.clear()
        self.manager.set_music_volume(35)
        self.assertEqual(
            self._bridge_writes(),
            [self._pair(35, volume.gain(30) / volume.gain(35)), self._ramp(1.0)],
        )
        self.assertEqual(self.master, 1.0)

    def test_a_ramped_move_that_fails_part_way_is_put_right_by_the_next_pass(self) -> None:
        self._name_the_bridge()
        self.fail_ramp = True
        with self.assertLogs("audio_manager.daemon", level="WARNING"):
            self.manager.set_music_volume(15)
        # The pair was swapped and the ramp never ran: pactl shows the new
        # level while the room still hears the old one.
        self.assertTrue(graph.volume_is(self.stream, 15))
        self.assertNotEqual(self.master, 1.0)
        self.fail_ramp = False
        self.calls.clear()
        with self.assertLogs("audio_manager.buses.bus", level="WARNING"):
            self.manager.reconcile()
        self.assertEqual(self._bridge_writes(), ["{ volume: 1.000000000 }"])
        self.assertEqual(self.master, 1.0)
        self.assertEqual(self.manager.music_bus.gain_applied, 15)

    def test_an_idle_bridge_is_parked_at_nothing_and_the_next_one_wakes_without_a_write(
        self,
    ) -> None:
        self.manager = self.make_manager(
            {
                "startup_volume_percent": 10,
                "idle_teardown_seconds": 60,
                "music_bus": {"enabled": True, "sink_name": "background"},
            }
        )
        self._name_the_bridge()
        self.manager.idle.expire()
        self.manager.reconcile()
        # Parked before the unload, so what WirePlumber remembers of this
        # bridge, and gives the next one, is silence.
        self.assertEqual(self._bridge_writes(), [self._pair(0, 1.0)])
        parked = self.calls.index(("pw-cli", "set-param", "77", "Props", self._pair(0, 1.0)))
        self.assertLess(parked, self.calls.index(("pactl", "unload-module", "50")))

        self.listings["modules"] = [
            module for module in self.listings["modules"] if module["index"] != 50
        ]
        self.listings["sink-inputs"].clear()
        self.calls.clear()
        self.manager.notice_voice_activity()
        self.manager.reconcile()
        loaded = next(
            index for index, call in enumerate(self.calls)
            if call[1:3] == ("load-module", "module-loopback")
        )
        unmuted = self.calls.index(("pactl", "set-sink-mute", "hifiberry", "0"))
        # Born at nothing: nothing is written to it until the fade that
        # follows the unmute.
        self.assertFalse(
            any(
                call[0] == "pw-cli" or call[1] == "set-sink-input-volume"
                for call in self.calls[loaded:unmuted]
            )
        )
        self.finish_fades(self.manager)
        self.assertTrue(graph.volume_is(self.stream, 10))

    def test_a_held_output_stays_shut_until_the_inputs_app_lets_go(self) -> None:
        inputs = mock.Mock()
        self.manager.commands.apply(inputs, {"command": "set-output-hold", "active": True})
        with mock.patch("audio_manager.daemon.time.monotonic", return_value=100.0):
            self.manager.reconcile()
        # Everything is ready but the input: the mute stays, the bridge
        # stays silent with no fade begun, and a pass is booked for the
        # moment the hold lapses.
        self.assertTrue(self.sink["mute"])
        self.assertTrue(graph.volume_is(self.stream, 0))
        self.assertIsNone(self.manager.fades.deadline())
        self.assertEqual(self.manager.schedule.booked, 103.0)
        # Letting go runs the pass that opens it, there and then.
        _, reconcile_now = self.manager.commands.apply(
            inputs, {"command": "set-output-hold", "active": False}
        )
        self.assertTrue(reconcile_now)
        self.manager.reconcile()
        self.assertFalse(self.sink["mute"])
        self.finish_fades(self.manager)
        self.assertTrue(graph.volume_is(self.stream, 10))

    def test_a_hold_never_lasts_past_its_limit_or_its_connection(self) -> None:
        inputs = mock.Mock()
        self.manager.commands.apply(inputs, {"command": "set-output-hold", "active": True})
        with mock.patch("audio_manager.daemon.time.monotonic", return_value=100.0):
            self.manager.reconcile()
        self.assertTrue(self.sink["mute"])
        with mock.patch("audio_manager.daemon.time.monotonic", return_value=103.1):
            with self.assertLogs("audio_manager.daemon", level="WARNING"):
                self.manager.reconcile()
        self.assertFalse(self.sink["mute"])

        # A client that dies holding it lets go like any other lease.
        self._restart_manager_holding(inputs)
        self.assertTrue(self.sink["mute"])
        with mock.patch("audio_manager.daemon.time.monotonic", return_value=200.5):
            self.manager.commands.client_gone(inputs)
        self.assertEqual(self.manager.schedule.booked, 200.5)
        self.manager.reconcile()
        self.assertFalse(self.sink["mute"])

    def test_the_first_unmute_waits_to_hear_from_an_inputs_app_the_unit_runs(self) -> None:
        self.manager = self.make_manager(
            {
                "startup_volume_percent": 10,
                "await_inputs": True,
                "music_bus": {"enabled": True, "sink_name": "background"},
            }
        )
        self.manager.reconcile()
        self.assertTrue(self.sink["mute"])
        # Saying it holds nothing is still being heard from.
        _, reconcile_now = self.manager.commands.apply(
            mock.Mock(), {"command": "set-output-hold", "active": False}
        )
        self.assertTrue(reconcile_now)
        self.manager.reconcile()
        self.assertFalse(self.sink["mute"])

    def test_a_wake_is_published_before_the_rebuild_so_the_inputs_start_alongside_it(
        self,
    ) -> None:
        self.manager = self.make_manager(
            {
                "startup_volume_percent": 10,
                "idle_teardown_seconds": 60,
                "music_bus": {"enabled": True, "sink_name": "background"},
            }
        )
        self.manager.reconcile()
        self.finish_fades(self.manager)
        self.manager.idle.expire()
        self.manager.reconcile()
        self.listings["modules"] = [
            module for module in self.listings["modules"] if module["index"] != 50
        ]
        self.listings["sink-inputs"].clear()
        self.calls.clear()
        published: list[tuple[bool, bool]] = []

        def write(_: Any, document: dict[str, Any]) -> None:
            loaded = any(call[1:3] == ("load-module", "module-loopback") for call in self.calls)
            published.append((document["idle"], loaded))

        self.manager.notice_voice_activity()
        with mock.patch("smartamp_audio.status.write", side_effect=write), mock.patch.object(
            self.manager.control, "broadcast"
        ) as broadcast:
            self.manager.reconcile()
            # Awake is said, to the file and to every client, while the
            # bridges are still down; the pass then publishes what it built.
            self.assertEqual(published, [(False, False), (False, True)])
            self.assertFalse(broadcast.call_args.args[0]["idle"])

    def test_the_output_reads_open_only_once_its_guard_has_lifted(self) -> None:
        self.assertFalse(self.manager.document()["output_open"])
        self.manager.reconcile()
        self.assertTrue(self.manager.document()["output_open"])
        self.manager.output.guard()
        self.assertFalse(self.manager.document()["output_open"])

    def test_an_output_that_appears_is_published_before_anything_is_built_on_it(
        self,
    ) -> None:
        published: list[tuple[str | None, bool, bool]] = []

        def write(_: Any, document: dict[str, Any]) -> None:
            loaded = any(call[1:3] == ("load-module", "module-loopback") for call in self.calls)
            published.append((document["sink"], bool(self.sink["mute"]), loaded))

        with mock.patch("smartamp_audio.status.write", side_effect=write), mock.patch.object(
            self.manager.control, "broadcast"
        ) as broadcast:
            self.manager.reconcile()
            # The inputs app opens its capture on this word, so it is said
            # once the output is muted and before a bridge is on it; the pass
            # then publishes what it built, and a later one says it once.
            self.assertEqual(published[0], ("hifiberry", True, False))
            self.assertEqual(broadcast.call_args_list[0].args[0]["sink"], "hifiberry")
            self.assertEqual(len(published), 2)
            self.manager.reconcile()
            self.assertEqual(len(published), 3)

    def test_the_dac_is_opened_behind_the_guard_once_there_is_an_output_and_shut_without_one(
        self,
    ) -> None:
        # The boot script leaves the DAC's own switch off so that WirePlumber
        # probing the card is not heard; the sink only exists once that is over.
        self.manager = self.make_manager(
            {
                "startup_volume_percent": 10,
                "output_ceiling": {"card": "sndrpihifiberry", "control": "Digital"},
                "music_bus": {"enabled": True, "sink_name": "background"},
            }
        )
        opened = ("amixer", "-q", "-c", "sndrpihifiberry", "sset", "Digital", "unmute")
        with self.assertLogs("audio_manager.output", level="INFO"):
            self.manager.reconcile()
        self.assertTrue(self.dac_on)
        guarded = self.calls.index(("pactl", "set-sink-mute", "hifiberry", "1"))
        linked = next(i for i, call in enumerate(self.calls) if call[1] == "load-module")
        self.assertLess(guarded, self.calls.index(opened))
        self.assertLess(self.calls.index(opened), linked)
        self.assertEqual(self.manager.document()["output_volume"], 90)
        # A pass that finds it open writes nothing; one that finds a hand has
        # shut it opens it again.
        self.calls.clear()
        self.manager.reconcile()
        self.assertNotIn(opened, self.calls)
        self.dac_on = False
        self.manager.reconcile()
        self.assertTrue(self.dac_on)
        # No output is no reason to leave it open: whatever opens the card
        # next may be a probe again.
        self.listings["sinks"][:] = [
            sink for sink in self.listings["sinks"] if sink is not self.sink
        ]
        self.manager.reconcile()
        self.assertFalse(self.dac_on)

    def test_the_unmute_clears_the_nodes_own_mute_as_well_as_the_ports(self) -> None:
        # A guard taken in a node's first moments lands on the node, where
        # pactl neither reads it back nor clears it; the unmute has to.
        self.sink["properties"] = {"object.id": "62"}
        self.manager.reconcile()
        unmuted = self.calls.index(("pactl", "set-sink-mute", "hifiberry", "0"))
        self.assertEqual(
            self.calls[unmuted + 1], ("pw-cli", "set-param", "62", "Props", "{ mute: false }")
        )

    def test_a_node_mute_that_cannot_be_cleared_is_said_and_is_not_a_failed_pass(self) -> None:
        self.sink["properties"] = {"object.id": "62"}
        refused = RuntimeError("pw-cli set-param 62: Error: unknown global")
        with mock.patch.object(pw_cli, "clear_mute", side_effect=refused):
            with self.assertLogs("audio_manager.output", level="WARNING"):
                self.manager.reconcile()
        self.assertFalse(self.sink["mute"])
        self.finish_fades(self.manager)
        self.assertTrue(graph.volume_is(self.stream, 10))

    def test_a_hold_does_not_cut_an_open_output_or_keep_the_graph_awake(self) -> None:
        self.manager.reconcile()
        self.finish_fades(self.manager)
        self.manager.commands.apply(mock.Mock(), {"command": "set-output-hold", "active": True})
        self.manager.reconcile()
        self.assertFalse(self.sink["mute"])
        self.assertTrue(graph.volume_is(self.stream, 10))
        self.assertFalse(self.manager._audio_active())

    def _restart_manager_holding(self, inputs: Any) -> None:
        self.listings["modules"].clear()
        self.listings["sink-inputs"].clear()
        self.listings["sinks"][:] = [self.sink]
        self.listings["sources"].clear()
        self.stream.update(stereo(100, 100))
        self.manager = self._make_manager()
        self.manager.commands.apply(inputs, {"command": "set-output-hold", "active": True})
        with mock.patch("audio_manager.daemon.time.monotonic", return_value=200.0):
            self.manager.reconcile()

    def test_pw_cli_saying_it_failed_is_a_failure_whatever_it_exits_with(self) -> None:
        refused = subprocess.CompletedProcess(
            (), 0, stdout="", stderr="Error: \"set-param: unknown global '77'\"\n"
        )
        with mock.patch.object(process, "run", return_value=refused):
            with self.assertRaisesRegex(RuntimeError, "unknown global"):
                pw_cli.set_master(77, 1.0)

    def _restart_manager(self) -> None:
        self.manager = self._make_manager()
        self.manager.reconcile()
