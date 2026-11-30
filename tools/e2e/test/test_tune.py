from __future__ import annotations

import importlib.util
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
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

    from selftest import analysis, tune


OUTPUT_SINK = "alsa_output.platform-soc_sound.stereo-fallback"
REFERENCE_SINK = "alsa_output.usb-Seeed_Studio_reSpeaker_XVF3800_4-Mic_Array-00.analog-stereo"
LITE_SINK = "alsa_output.usb-Seeed_Studio_ReSpeaker_Lite_0000000001-00.analog-stereo"
REFERENCE_NODE = 70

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
                  "host_control": True, "led": True, "match": "reSpeaker.*XVF3800|XVF3800|2886.*001A"},
    "tuning": {"sys_delay": 184, "reference_gain": 1.5, "mic_gain": 32.0,
               "output_headroom_frames": 1920, "reference_period_frames": 64},
    "services": ["smartamp-hifiberry", "smartamp-audio-manager", "smartamp-sendspin",
                 "smartamp-voice-assistant"],
    "controller": True,
}

LITE: dict[str, Any] = {
    **OFFICE,
    "respeaker": {"label": "ReSpeaker Lite", "usb_id": "2886:0019", "host_control": False,
                  "led": False, "match": "ReSpeaker.?Lite|2886.*0019"},
    "tuning": {"sys_delay": None, "reference_gain": None, "mic_gain": None,
               "output_headroom_frames": 1920, "reference_period_frames": 64},
}

# The campaign's level runs (October 2026, office-amp): Seeed's gains 8 and 90
# with the bus at 100% and 0.3-amplitude noise, while the card's second
# playback volume still held AEC_FAR_EXTGAIN at -20 dB.
CAMPAIGN_MIC_PEAK_DB = -9.3
CAMPAIGN_REF_PEAK_DB = -17.4
# The same run once the deployed set was in place: gains 1.5 and 32, 0 dB.
DEPLOYED_MIC_PEAK_DB = -17.89
DEPLOYED_REF_PEAK_DB = -12.21

FIRMWARE_DEFAULTS = {"AUDIO_MGR_SYS_DELAY": "12", "AUDIO_MGR_REF_GAIN": "8", "AUDIO_MGR_MIC_GAIN": "90"}
INVENTORY = {"AUDIO_MGR_SYS_DELAY": "184", "AUDIO_MGR_REF_GAIN": "1.5", "AUDIO_MGR_MIC_GAIN": "32"}
BASELINE_MUX = {"AUDIO_MGR_OP_L": (8, 0), "AUDIO_MGR_OP_R": (7, 3)}
MUX_NAMES = {3: "MUX_MICS_W_GAIN", 4: "MUX_FAR_END", 5: "MUX_FAR_END_SYSDELAY", 7: "MUX_AEC_RESIDUALS",
             8: "MUX_USER_CHOSEN_CHANNELS", 11: "MUX_DELAYED_MICS", 12: "MUX_FAR_END_W_GAIN"}


def counts(dbfs: float) -> float:
    return 32768.0 * 10 ** (dbfs / 20.0)


class FakeArray(Runtime):
    """An XVF3800 behind xvf_host and a graph behind pactl, as the tool sees
    them. The echo reaches each microphone `lead[mic]` samples after the
    reference with the registers at inventory's values; the system delay and
    the output headroom move it the way the campaign measured."""

    def __init__(self, config: SelftestConfig, lead: dict[int, int] | None = None) -> None:
        super().__init__(config)
        self.lead = lead or {0: 32, 1: 34, 2: 36, 3: 33}
        self.registers: dict[str, str] = {**INVENTORY, "VERSION": "2 0 10", "AEC_FAR_EXTGAIN": "0.0000000",
                                          "AEC_AECCONVERGED": "1", "AEC_PCD_COUPLINGI": "-1.0000000",
                                          "AEC_ASROUTONOFF": "1"}
        self.mux = dict(BASELINE_MUX)
        self.headroom = 1920
        self.active = {unit: True for unit in [*config.services, "smartamp-controller"]}
        self.log: list[tuple[str, ...]] = []
        self.rebooted = False
        # How many recordings from now catch the reference still moving.
        self.unsettled = 0
        array = config.respeaker
        self.host_control = bool(array and array.host_control)
        self.reference_sink = REFERENCE_SINK if self.host_control else LITE_SINK
        # The reference sink's own node mute, which pactl shows nothing of.
        self.node_muted = False
        self.mute_holds = True
        # Whether the canceller makes any use of the reference it is sent,
        # and the least output headroom it arrives early enough at.
        self.cancels = True
        self.cancels_from = 0

    def unit_active(self, unit: str) -> bool:
        return self.active.get(unit, False)

    def systemctl(self, *argv: str) -> bool:
        self.log.append(("systemctl", *argv))
        if argv[0] in ("stop", "start"):
            self.active[argv[1]] = argv[0] == "start"
        if argv == ("restart", f"user@{self.config.uid}.service"):
            self.headroom = 1920
        return True

    def hold_awake(self, controller: str) -> bool:
        return True

    def xvf_host(self, command: str) -> str | None:
        if command in self.mux:
            category, source = self.mux[command]
            value = f"{MUX_NAMES.get(category, 'MUX')}[{category}] {source}"
        elif command in self.registers:
            value = self.registers[command]
        else:
            return None
        return f"Device (USB)::device_init() -- Found device VID: 10374 PID: 26 interface: 3\n{command} {value} "

    def xvf_host_write(self, command: str, *values: str) -> bool:
        self.log.append(("write", command, *values))
        if command == "REBOOT":
            # The firmware's start-up values, then the tuning service's run.
            self.mux = dict(BASELINE_MUX)
            self.registers.update(FIRMWARE_DEFAULTS)
            self.registers.update(INVENTORY)
            self.rebooted = True
        elif command in self.mux:
            self.mux[command] = (int(values[0]), int(values[1]))
        else:
            self.registers[command] = values[0]
        return True

    def xvf_host_list_commands(self) -> str | None:
        return ("AUDIO_MGR_SYS_DELAY  READ/WRITE  1  int32  Delay applied to the reference. "
                "Valid range: val0: [-64 .. 256]. Default value(s): -32\n"
                "AUDIO_MGR_REF_GAIN  READ/WRITE  1  float  Audio Mgr pre SHF reference gain.\n")

    def journal(self, unit: str, since: str) -> str:
        # The tool asks for the lines since an instant ("@<epoch>") to see
        # whether the service ran after the reboot it asked for.
        if since.startswith("@") and not self.rebooted:
            return ""
        return ("Device (USB)::device_init() -- Found device\nAUDIO_MGR_SYS_DELAY 184\n"
                "Finished smartamp-xvf3800-tuning.service - Apply the tuning.\n")

    def alsa_card_number(self, match: str) -> int | None:
        return 1 if "hifiberry" in match else 0

    def pcm_status(self, card: int) -> dict[str, str] | None:
        return {"state": "RUNNING", "delay": "560", "hw_ptr": "1000", "appl_ptr": "1280"}

    def pcm_hw_params(self, card: int) -> dict[str, str] | None:
        return {"rate": "16000 (16000/1)", "period_size": "64", "buffer_size": "1024"}

    def amixer_cget(self, card: int, control_id: str) -> str | None:
        return "60"

    def amixer_cset(self, card: int, control_id: str, value: str) -> bool:
        return True

    def pw_dump(self) -> list[dict[str, Any]]:
        return [
            {"id": 55, "info": {"props": {"node.name": OUTPUT_SINK, "api.alsa.headroom": self.headroom}}},
            {"id": REFERENCE_NODE, "info": {"props": {"node.name": self.reference_sink,
                                                      "api.alsa.period-size": 64, "api.alsa.headroom": 0}}},
        ]

    def pw_cli_set_node_mute(self, node_id: int, muted: bool) -> bool:
        self.log.append(("node-mute", str(node_id), str(muted)))
        if node_id != REFERENCE_NODE:
            return False
        self.node_muted = muted and self.mute_holds
        return True

    def pw_cli_node_muted(self, node_id: int) -> bool | None:
        return self.node_muted if node_id == REFERENCE_NODE else None

    def pw_cli_set_props(self, node_id: int, params: dict[str, int]) -> bool:
        self.log.append(("pw-cli", str(node_id), json.dumps(params)))
        self.headroom = params.get("api.alsa.headroom", self.headroom)
        return True

    def suspend_sink(self, name: str, suspended: bool) -> bool:
        return True

    def pactl_list(self, kind: str) -> list[dict[str, Any]]:
        listings: dict[str, list[dict[str, Any]]] = {
            "sinks": [
                {"index": 1, "name": OUTPUT_SINK, "properties": {"api.alsa.card.name": "snd_rpi_hifiberry_dacplus"}},
                {"index": 2, "name": self.reference_sink,
                 "properties": {"device.product.name": "reSpeaker XVF3800 4-Mic Array"
                                if self.host_control else "ReSpeaker Lite"}},
            ],
            "sink-inputs": [{"index": 9, "sink": 2, "properties": {"media.name": "SmartAmp.aec"}}],
            "sources": [{"name": "smartamp_voice_input"}, {"name": "smartamp_voice_capture"}],
        }
        return listings.get(kind, [])

    def pactl(self, *argv: str) -> str:
        return "smartamp_voice_capture" if argv == ("get-default-source",) else ""

    # What the two capture channels carry for the mux as it stands.

    def recording(self, seconds: float) -> bytes:
        self.log.append(("record", f"{self.mux['AUDIO_MGR_OP_L']}", f"{self.mux['AUDIO_MGR_OP_R']}"))
        rate = tune.RATE
        total = int(seconds * rate)
        start = int((tune.ONSET + 0.05) * rate)
        burst = tune.LONG_SECONDS if seconds > 25 else tune.BURST_SECONDS
        end = min(total, start + int(burst * rate))
        generator = np.random.default_rng(11)
        reference = np.zeros(total)
        reference[start:end] = generator.uniform(-1.0, 1.0, end - start)
        room = generator.normal(0.0, 1.0, total)
        left, right = self.mux["AUDIO_MGR_OP_L"], self.mux["AUDIO_MGR_OP_R"]
        shift = int(self.registers["AUDIO_MGR_SYS_DELAY"]) - 184 - (self.headroom - 1920) // 3
        if not self.host_control or (left, right) == tune.REFERENCE_TAPS:
            # The reference check: what the assistant hears, 17 dB quieter
            # for a reference the canceller uses, and on an array with a mux
            # the reference itself beside it. A Lite sends the processed
            # output on both channels.
            cancelled = self.cancels and not self.node_muted and self.headroom >= self.cancels_from
            processed = reference * counts(-62.0 if cancelled else -45.0) + room * counts(-75.0)
            tap = reference * (0.0 if self.node_muted else counts(-29.0))
            channels = (processed, tap if self.host_control else processed)
        elif left[0] == tune.ASR or right[0] == tune.ASR:
            mic = reference * counts(-41.0) + room * counts(-75.0)
            residual = np.where(np.arange(total) >= start + rate, 0.0, 1.0) * reference * counts(-50.0)
            channels = (mic, residual + room * counts(-82.0))
        elif left[0] == tune.MIC_BEFORE_DELAY:
            mic = np.roll(reference, 216) * counts(-70.0) + room * counts(-95.0)
            channels = (mic, reference * counts(-30.0))
        else:
            echo = np.roll(reference, self.lead[left[1]] - shift)
            if self.unsettled:
                self.unsettled -= 1
                middle = start + int(5.0 * rate)
                echo = np.where(np.arange(total) < middle, np.roll(echo, -80), echo)
            mic = echo * counts(-31.3) + room * counts(-75.0)
            level = -25.5 if right[0] == tune.FAR_END_AMPLIFIED else -29.0
            channels = (mic, reference * counts(level))
        pair = np.stack(channels, axis=1).clip(-32768, 32767).astype("<i2")
        return pair.tobytes()


class FakePlayer:
    def __init__(self, runtime: Runtime, sink: str, path: Path) -> None:
        self.path = path

    def __enter__(self) -> FakePlayer:
        return self

    def __exit__(self, *_: object) -> None:
        return None


def fake_noise(path: Path, seconds: float, **_: Any) -> Path:
    path.write_bytes(b"RIFF")
    return path


class Harness:
    """A tuning run against the fake array, with the socket and every
    pause stubbed so a run takes as long as its arithmetic."""

    def __init__(self, data: dict[str, Any], options: tune.TuneOptions | None = None,
                 lead: dict[int, int] | None = None) -> None:
        self.config = SelftestConfig.from_mapping(data)
        self.array = FakeArray(self.config, lead)
        self.session = Session(self.config, self.array, Report("office-amp"), Options())
        self.session.levels = Levels(30, False, 30, 90, {"sendspin": 100}, {})
        self.options = options or tune.TuneOptions()
        self.commands: list[dict[str, Any]] = []

    def command(self, name: str, /, **fields: Any) -> dict[str, Any]:
        self.commands.append({"command": name, **fields})
        return {"event": "state", "music_bus": {"available": True}}

    def run(self, **patches: Any) -> tune.TuneReport:
        session = self.session
        array = self.array

        def recorder(runtime: Runtime, source: str, seconds: float, rate: int, channels: int) -> bytes:
            return array.recording(seconds)

        with mock.patch("time.sleep"), \
                mock.patch.object(tune, "record", side_effect=recorder), \
                mock.patch.object(tune, "Player", FakePlayer), \
                mock.patch.object(tune, "write_noise", side_effect=fake_noise), \
                mock.patch.object(tune, "write_programme", side_effect=fake_noise), \
                mock.patch.object(session.control, "command", side_effect=self.command), \
                mock.patch.object(session.control, "wait_for", return_value={"event": "state"}), \
                mock.patch.object(session.control, "connect"), \
                mock.patch.object(type(session.control), "connected", new=True), \
                mock.patch.object(session, "playing", return_value=False):
            if patches:
                with mock.patch.multiple(tune.Tuner, **patches):
                    return tune.run_tune(session, self.options)
            return tune.run_tune(session, self.options)


@needs_numpy
class LagTests(unittest.TestCase):
    def test_a_reference_that_leads_is_a_positive_lag(self) -> None:
        generator = np.random.default_rng(5)
        reference = generator.uniform(-1.0, 1.0, 16000 * 8) * 3000.0
        room = np.concatenate([[1.0], generator.uniform(-0.4, 0.4, 4)])
        echo = np.convolve(reference, room)[: len(reference)]
        mic = np.roll(echo, 37) + generator.normal(0.0, 30.0, len(reference))
        found = analysis.lag(mic, reference)
        self.assertEqual(found.samples, 37)
        self.assertGreater(found.sharpness, 3.0)
        self.assertEqual(analysis.lag(np.roll(reference, -37), reference).samples, -37)
        halves = analysis.lag_track(mic, reference, 16000, 4.0)
        self.assertEqual([half.samples for half in halves], [37, 37])

    def test_uncorrelated_noise_is_not_sharp(self) -> None:
        generator = np.random.default_rng(6)
        found = analysis.lag(generator.normal(size=64000), generator.normal(size=64000))
        self.assertLess(found.sharpness, tune.MIN_SHARPNESS)

    def test_the_onset_is_the_first_sustained_rise(self) -> None:
        generator = np.random.default_rng(7)
        signal = generator.normal(0.0, 3.0, 16000 * 12)
        signal[16000 * 6:] += generator.uniform(-3000.0, 3000.0, 16000 * 6)
        found = analysis.onset(signal, 16000, 5.5, 7.5)
        self.assertTrue(found.found)
        self.assertAlmostEqual(found.index / 16000, 6.0, delta=0.05)


@needs_numpy
class ReferenceComparisonTests(unittest.TestCase):
    def take(self, echo_db: float, seed: int) -> Any:
        rate = 16000
        generator = np.random.default_rng(seed)
        total = rate * 28
        signal = generator.normal(0.0, counts(-90.0), total)
        start = rate * 6
        beat = np.where((np.arange(rate * 20) % (rate // 2)) < rate // 4, 1.0, 0.4)
        signal[start:start + rate * 20] += generator.uniform(-1.0, 1.0, rate * 20) * beat * counts(echo_db)
        return signal

    def test_the_difference_between_the_takes_is_what_the_reference_removes(self) -> None:
        found = analysis.reference_comparison(
            self.take(-60.0, 1), self.take(-42.0, 2), 16000, 6.0, (10.0, 19.5), [(0.0, 5.0), (15.0, 19.5)])
        self.assertTrue(found.onset_found)
        self.assertAlmostEqual(found.onset_s, 6.0, delta=0.1)
        self.assertAlmostEqual(found.removed_db, 18.0, delta=1.0)
        self.assertGreater(found.rise_db, 20.0)
        self.assertAlmostEqual(found.with_reference.floor_db, found.without_reference.floor_db, delta=1.0)
        self.assertEqual(len(found.windows), 2)
        self.assertAlmostEqual(found.windows[1].removed_db, 18.0, delta=1.0)
        for band in found.octaves[2:]:
            self.assertAlmostEqual(band.removed_db, 18.0, delta=2.5)
        self.assertIsNone(found.with_reference.tap_db)

    def test_node_mute_is_read_from_pw_cli(self) -> None:
        from selftest.runtime import node_mute

        listing = ("  Object: size 600, type Spa:Pod:Object:Param:Props (262146), id Spa:Enum:ParamId:Props (2)\n"
                   "    Prop: key Spa:Pod:Object:Param:Props:volume (65539), flags 00000000\n"
                   "      Float 1.000000\n"
                   "    Prop: key Spa:Pod:Object:Param:Props:mute (65540), flags 00000000\n"
                   "      Bool {}\n"
                   "    Prop: key Spa:Pod:Object:Param:Props:softMute (65551), flags 00000000\n"
                   "      Bool false\n")
        self.assertIs(node_mute(listing.format("true")), True)
        self.assertIs(node_mute(listing.format("false")), False)
        self.assertIsNone(node_mute("Error: \"enum-params <object-id> <param-id>\""))


@needs_numpy
class RecommendationTests(unittest.TestCase):
    def test_a_lead_within_the_register_moves_only_the_register(self) -> None:
        found = analysis.recommend_delay(60, 184, 1920)
        self.assertEqual((found.sys_delay, found.output_headroom_frames, found.kept), (212, 1920, False))
        self.assertEqual(found.predicted_lag, 32)
        # The lead settles differently each time the reference starts, by
        # about a millisecond, so the register is kept inside that band.
        self.assertTrue(analysis.recommend_delay(17, 184, 1920).kept)
        self.assertTrue(analysis.recommend_delay(47, 184, 1920).kept)
        self.assertFalse(analysis.recommend_delay(15, 184, 1920).kept)

    def test_a_lead_past_the_top_of_the_register_takes_headroom_away(self) -> None:
        found = analysis.recommend_delay(120, 200, 1920)
        self.assertEqual(found.sys_delay, 256)
        self.assertEqual(found.output_headroom_frames, 1920 - 3 * 32)
        self.assertEqual(found.predicted_lag, 32)

    def test_a_late_reference_gets_more_headroom(self) -> None:
        found = analysis.recommend_delay(-480, 184, 1920)
        self.assertEqual(found.sys_delay, -64)
        self.assertEqual(found.output_headroom_frames, 1920 + 3 * 264)
        self.assertEqual(found.predicted_lag, 32)

    def test_the_campaigns_seeed_gains_come_out_near_the_deployed_ones(self) -> None:
        found = analysis.recommend_gains(CAMPAIGN_REF_PEAK_DB, CAMPAIGN_MIC_PEAK_DB, 8.0, 90.0,
                                         100, 0.3, far_extgain_db=-20.0)
        self.assertAlmostEqual(found.reference_gain, 1.5, delta=0.15)
        self.assertAlmostEqual(found.mic_gain, 32.0, delta=4.0)
        self.assertAlmostEqual(found.reference_expected_db, -1.0, delta=0.1)
        self.assertAlmostEqual(found.mic_expected_db, -7.0, delta=0.1)

    def test_the_deployed_gains_are_kept(self) -> None:
        found = analysis.recommend_gains(DEPLOYED_REF_PEAK_DB, DEPLOYED_MIC_PEAK_DB, 1.5, 32.0, 100, 0.3)
        self.assertTrue(found.reference_kept and found.mic_kept)
        self.assertEqual((found.reference_gain, found.mic_gain), (1.5, 32.0))
        at_sixty = analysis.recommend_gains(DEPLOYED_REF_PEAK_DB - 13.31, DEPLOYED_MIC_PEAK_DB - 13.31,
                                            1.5, 32.0, 60, 0.3)
        self.assertTrue(at_sixty.reference_kept and at_sixty.mic_kept)


@needs_numpy
class CancellationTests(unittest.TestCase):
    def test_the_summary_reads_the_floor_and_the_converged_level(self) -> None:
        rate = 16000
        generator = np.random.default_rng(8)
        total = rate * 20
        start = rate * 6
        mic = generator.normal(0.0, counts(-70.0), total)
        mic[start:] = generator.normal(0.0, counts(-44.0), total - start)
        asr = generator.normal(0.0, counts(-80.0), total)
        asr[start:start + rate] = generator.normal(0.0, counts(-50.0), rate)
        asr[start + rate:] = generator.normal(0.0, counts(-65.0), total - start - rate)
        found = analysis.cancellation(mic, asr, rate, start)
        self.assertAlmostEqual(found.mic_floor_db, -70.0, delta=0.5)
        self.assertAlmostEqual(found.asr_floor_db, -80.0, delta=0.5)
        self.assertAlmostEqual(found.asr_first_db, -50.0, delta=0.5)
        self.assertAlmostEqual(found.mic_converged_db, -44.0, delta=0.5)
        self.assertAlmostEqual(found.asr_converged_db, -65.0, delta=0.5)
        self.assertAlmostEqual(found.leak_db, 15.0, delta=1.0)
        self.assertAlmostEqual(found.suppression_db, 26.0 - 15.0, delta=1.0)


@needs_numpy
class ParsingTests(unittest.TestCase):
    def test_a_read_is_the_line_that_names_the_command(self) -> None:
        output = "Device (USB)::device_init() -- Found device\nAUDIO_MGR_OP_L MUX_MICS_W_GAIN[3] 2 \n"
        self.assertEqual(tune.xvf_values("AUDIO_MGR_OP_L", output), ["MUX_MICS_W_GAIN[3]", "2"])
        self.assertEqual(tune.mux_of(tune.xvf_values("AUDIO_MGR_OP_L", output)), (3, 2))
        self.assertEqual(tune.mux_of(["7", "3"]), (7, 3))
        self.assertIsNone(tune.xvf_values("VERSION", output))

    def test_ranges_come_from_the_listing_or_the_documentation(self) -> None:
        listing = ("AUDIO_MGR_SYS_DELAY  int32  Delay applied to the reference.\n"
                   "    Valid range: val0: [-32 .. 128]. Default value(s): -32\n"
                   "AUDIO_MGR_MIC_GAIN  float  Valid range: [0.0 .. 1000.0]\n")
        ranges, sources = tune.register_ranges(listing)
        self.assertEqual(ranges["AUDIO_MGR_SYS_DELAY"], (-32.0, 128.0))
        self.assertEqual(ranges["AUDIO_MGR_MIC_GAIN"], (0.0, 1000.0))
        self.assertEqual(sources["AUDIO_MGR_REF_GAIN"], "no documented range")
        fallback, _ = tune.register_ranges(None)
        self.assertEqual(fallback["AUDIO_MGR_SYS_DELAY"], (-64.0, 256.0))


@needs_numpy
class TuningRunTests(unittest.TestCase):
    def test_the_deployed_set_on_office_amp_is_kept(self) -> None:
        harness = Harness(OFFICE)
        report = harness.run()
        self.assertEqual(report.errors, [])
        self.assertEqual([row.lag for row in report.delay], [32, 34, 36, 33])
        recommendation = report.recommendation
        assert recommendation is not None
        self.assertEqual((recommendation.sys_delay, recommendation.output_headroom_frames), (184, 1920))
        self.assertEqual(recommendation.differs_from_deployed, ())
        self.assertEqual(report.exit_code, 0)
        text = report.render_text()
        self.assertIn("respeaker_sys_delay_samples: 184", text)
        self.assertNotIn("DIFFERS", text)
        self.assertTrue(text.rstrip().endswith("# not measured; as deployed"))
        self.assertIsNotNone(json.loads(report.render_json())["snippet"])

    def test_a_reading_taken_while_the_reference_settles_is_taken_again(self) -> None:
        harness = Harness(OFFICE, tune.TuneOptions(skip_verify=True))
        harness.array.unsettled = 1
        report = harness.run()
        self.assertEqual(report.errors, [])
        self.assertEqual([row.lag for row in report.delay], [32, 34, 36, 33])
        self.assertTrue(any("mic 0: the reference was still settling" in note for note in report.notes))
        self.assertIn("mic 0: measured again", report.notes)
        assert report.recommendation is not None and report.recommendation.delay is not None
        self.assertTrue(report.recommendation.delay.kept)
        delay_takes = [entry for entry in harness.array.log
                       if entry[0] == "record" and entry[1].startswith(f"({tune.MIC_AMPLIFIED},")
                       and entry[2] == str((tune.FAR_END_DELAYED, 0))]
        self.assertEqual(len(delay_takes), len(tune.MICS) + 1)

    def test_a_reference_that_never_settles_recommends_nothing_from_it(self) -> None:
        harness = Harness(OFFICE, tune.TuneOptions(skip_verify=True, mics=(0,)))
        harness.array.unsettled = 2
        report = harness.run()
        self.assertEqual([error.name for error in report.errors], ["delay"])
        self.assertIn("no microphone gave a usable lag", report.errors[0].detail)
        self.assertTrue(all(step.ok for step in report.restore))

    def test_the_services_are_stopped_before_any_write_and_started_after(self) -> None:
        harness = Harness(OFFICE)
        harness.run()
        log = harness.array.log
        first_write = next(index for index, entry in enumerate(log) if entry[0] == "write")
        stops = [index for index, entry in enumerate(log) if entry[:2] == ("systemctl", "stop")]
        self.assertEqual([log[index][2] for index in stops], ["smartamp-controller", "smartamp-voice-assistant"])
        self.assertLess(max(stops), first_write)
        self.assertTrue(harness.array.active["smartamp-controller"])
        self.assertTrue(harness.array.active["smartamp-voice-assistant"])

    def test_a_phase_that_raises_still_tears_everything_down(self) -> None:
        harness = Harness(OFFICE)
        report = harness.run(_delay=mock.Mock(side_effect=RuntimeError("the array fell off the bus")))
        self.assertEqual(report.errors[0].name, "delay")
        self.assertIn("fell off the bus", report.errors[0].detail)
        self.assertEqual(report.exit_code, 1)
        self.assertTrue(harness.array.active["smartamp-controller"])
        self.assertTrue(harness.array.active["smartamp-voice-assistant"])
        self.assertEqual(harness.array.mux, BASELINE_MUX)
        self.assertTrue(all(step.ok for step in report.restore), report.restore)
        self.assertIn({"command": "set-music-volume", "percent": 30}, harness.commands)

    def test_the_mux_is_put_back_after_every_recording(self) -> None:
        harness = Harness(OFFICE)
        harness.run()
        log = harness.array.log
        recordings = [index for index, entry in enumerate(log) if entry[0] == "record"]
        # Four microphones, the pre-delay pair, the levels, the verify's lag
        # and cancellation, and the reference check's two takes.
        self.assertEqual(len(recordings), 10)
        for index in recordings:
            following = [entry for entry in log[index + 1:] if entry[0] == "write"][:2]
            self.assertEqual(following, [("write", "AUDIO_MGR_OP_L", "8", "0"),
                                         ("write", "AUDIO_MGR_OP_R", "7", "3")])

    def test_without_apply_the_registers_go_back(self) -> None:
        harness = Harness(OFFICE, lead={0: 60, 1: 62, 2: 64, 3: 61})
        report = harness.run()
        recommendation = report.recommendation
        assert recommendation is not None and report.verify is not None and report.verify.lag
        self.assertEqual(recommendation.sys_delay, 212)
        self.assertEqual(recommendation.differs_from_deployed, ("respeaker_sys_delay_samples",))
        self.assertEqual(report.verify.lag.lag, 32)
        self.assertEqual(harness.array.registers["AUDIO_MGR_SYS_DELAY"], "184")
        self.assertIn("respeaker_sys_delay_samples: 212", report.render_text())
        self.assertIn("DIFFERS: deployed 184", report.render_text())

    def test_apply_leaves_the_recommendation(self) -> None:
        harness = Harness(OFFICE, tune.TuneOptions(apply=True), lead={0: 60, 1: 62, 2: 64, 3: 61})
        report = harness.run()
        self.assertEqual(report.errors, [])
        self.assertEqual(harness.array.registers["AUDIO_MGR_SYS_DELAY"], "212")
        self.assertEqual(harness.array.mux, BASELINE_MUX)

    def test_a_late_reference_is_trialled_with_more_headroom_and_the_session_restarted(self) -> None:
        harness = Harness(OFFICE, lead={0: -100, 1: -98, 2: -96, 3: -99})
        report = harness.run()
        recommendation = report.recommendation
        assert recommendation is not None
        self.assertEqual(recommendation.sys_delay, 52)
        self.assertEqual(recommendation.output_headroom_frames, 1920)
        late = Harness(OFFICE, lead={0: -400, 1: -398, 2: -396, 3: -399})
        report = late.run()
        recommendation = report.recommendation
        assert recommendation is not None
        self.assertEqual(recommendation.sys_delay, -64)
        self.assertEqual(recommendation.output_headroom_frames, 1920 + 3 * (432 - 248))
        self.assertIn(("systemctl", "restart", "user@1001.service"), late.array.log)
        self.assertTrue(any(entry[0] == "pw-cli" for entry in late.array.log))

    def test_a_lite_measures_only_what_it_can(self) -> None:
        harness = Harness(LITE)
        report = harness.run()
        self.assertEqual(report.errors, [])
        self.assertFalse(any(entry[0] == "write" for entry in harness.array.log))
        self.assertIn("no control interface", report.skipped["delay"])
        # Both its channels are the processed output, so there is no
        # suppression to read off the device; the reference check stands in.
        self.assertIn("no raw microphone", report.skipped["verify"])
        self.assertIsNone(report.verify)
        reference = report.reference
        assert reference is not None and reference.comparison is not None
        self.assertEqual(reference.source, "smartamp_voice_capture")
        self.assertIsNone(reference.taps)
        self.assertAlmostEqual(reference.comparison.removed_db, 17.0, delta=1.0)
        self.assertIsNone(reference.comparison.with_reference.tap_db)
        snippet = tune.render_snippet(report)
        self.assertNotIn("respeaker_sys_delay_samples", snippet)
        self.assertIn("smartamp_output_headroom_frames: 1920", snippet)

    def test_the_reference_is_withheld_for_one_take_and_given_back(self) -> None:
        harness = Harness(OFFICE)
        report = harness.run()
        self.assertEqual(report.errors, [])
        reference = report.reference
        assert reference is not None and reference.comparison is not None
        comparison = reference.comparison
        self.assertTrue(reference.withheld)
        self.assertEqual(reference.taps, tune.REFERENCE_TAPS)
        self.assertEqual(reference.source, "smartamp_voice_input")
        self.assertAlmostEqual(comparison.removed_db, 17.0, delta=1.0)
        self.assertGreater(comparison.rise_db, 25.0)
        # The chip's own tap shows the reference there, then gone.
        assert comparison.with_reference.tap_db is not None and comparison.without_reference.tap_db is not None
        self.assertGreater(comparison.with_reference.tap_db - comparison.without_reference.tap_db, 60.0)
        mutes = [entry for entry in harness.array.log if entry[0] == "node-mute"]
        self.assertEqual([entry[2] for entry in mutes][:2], ["True", "False"])
        self.assertFalse(harness.array.node_muted)
        self.assertEqual(harness.array.mux, BASELINE_MUX)
        self.assertIn(tune.Step("reference", True, "the reference sink's node reads unmuted"), report.restore)
        text = report.render_text()
        self.assertIn("== reference ==", text)
        self.assertRegex(text, r"the reference takes 1[67]\.\d dB off the echo")
        json.dumps(report.to_json())

    def test_a_canceller_that_ignores_its_reference_is_named(self) -> None:
        harness = Harness(LITE)
        harness.array.cancels = False
        report = harness.run()
        reference = report.reference
        assert reference is not None and reference.comparison is not None
        self.assertAlmostEqual(reference.comparison.removed_db, 0.0, delta=1.0)
        self.assertTrue(any("not making use of it" in note for note in report.notes))

    def test_a_reference_that_makes_the_output_louder_is_named(self) -> None:
        harness = Harness(LITE)
        report = harness.run()
        reference = report.reference
        assert reference is not None and reference.comparison is not None
        comparison = reference.comparison
        swapped = tune.replace(comparison, removed_db=-comparison.removed_db)
        tuner = tune.Tuner(harness.session, harness.options)
        self.assertTrue(tuner._judge_reference("reference", swapped))  # pyright: ignore[reportPrivateUsage]
        self.assertTrue(any("louder with the reference" in note for note in tuner.report.notes))
        text = "\n".join(tune._render_reference(  # pyright: ignore[reportPrivateUsage]
            tune.ReferenceResult(reference.source, None, True, swapped)))
        self.assertRegex(text, r"the reference adds 1[67]\.\d dB to the echo")

    def test_the_reference_check_is_repeated_at_each_headroom_and_the_rule_put_back(self) -> None:
        harness = Harness(LITE, tune.TuneOptions(headrooms=(480, 1920, 3840)))
        harness.array.cancels_from = 3840
        report = harness.run()
        self.assertEqual(report.errors, [])
        removed = {trial.frames: trial.reference.comparison.removed_db
                   for trial in report.headrooms if trial.reference and trial.reference.comparison}
        self.assertEqual(sorted(removed), [480, 1920, 3840])
        self.assertAlmostEqual(removed[480], 0.0, delta=1.0)
        self.assertAlmostEqual(removed[1920], 0.0, delta=1.0)
        self.assertAlmostEqual(removed[3840], 17.0, delta=1.0)
        deployed = [trial for trial in report.headrooms if trial.deployed]
        self.assertEqual([trial.frames for trial in deployed], [1920])
        self.assertIs(deployed[0].reference, report.reference)
        self.assertEqual([trial.applied for trial in report.headrooms], [480, 1920, 3840])
        # Two trials, so four more takes than the deployed check's two.
        self.assertEqual(len([entry for entry in harness.array.log if entry[0] == "record"]), 6)
        self.assertIn(("systemctl", "restart", "user@1001.service"), harness.array.log)
        self.assertEqual(harness.array.headroom, 1920)
        self.assertFalse(harness.array.node_muted)
        text = report.render_text()
        self.assertIn("== headrooms ==", text)
        self.assertIn("(deployed)", text)
        self.assertTrue(any("headroom 480: having the reference took only" in note for note in report.notes))
        json.dumps(report.to_json())

    def test_a_mute_that_does_not_hold_is_an_error_not_a_result(self) -> None:
        harness = Harness(LITE)
        harness.array.mute_holds = False
        report = harness.run()
        self.assertTrue(any(step.name == "reference" for step in report.errors))
        self.assertIsNone(report.reference)
        self.assertNotIn("== reference ==", report.render_text())
        self.assertFalse(harness.array.node_muted)

    def test_a_unit_without_an_array_is_refused_untouched(self) -> None:
        harness = Harness({**OFFICE, "respeaker": None})
        report = harness.run()
        self.assertEqual(report.errors[0].name, "guard")
        self.assertEqual(harness.array.log, [])


class EntryPointTests(unittest.TestCase):
    def config_file(self, base: str) -> Path:
        config = Path(base) / "selftest.json"
        config.write_text(json.dumps(OFFICE), encoding="utf-8")
        return config

    def test_tune_is_a_subcommand_and_the_tier_check_still_holds(self) -> None:
        from selftest.__main__ import main

        with tempfile.TemporaryDirectory() as base:
            config = self.config_file(base)
            output = io.StringIO()
            with mock.patch("os.geteuid", return_value=0), redirect_stdout(output), \
                    self.assertRaises(SystemExit) as raised:
                main(["--config", str(config), "tune", "--help"])
            self.assertEqual(raised.exception.code, 0)
            self.assertIn("--skip-verify", output.getvalue())
            with mock.patch("os.geteuid", return_value=0), mock.patch("sys.stderr"), \
                    self.assertRaises(SystemExit) as raised:
                main(["--config", str(config), "--only", "nowhere", "tune"])
            self.assertEqual(raised.exception.code, 2)

    @needs_numpy
    def test_tune_refuses_a_microphone_the_array_lacks(self) -> None:
        from selftest.__main__ import main

        with tempfile.TemporaryDirectory() as base:
            config = self.config_file(base)
            with mock.patch("os.geteuid", return_value=0), mock.patch("sys.stderr"), \
                    self.assertRaises(SystemExit) as raised:
                main(["--config", str(config), "tune", "--mics", "0,7"])
            self.assertEqual(raised.exception.code, 2)

    def test_the_deployed_tuning_is_parsed(self) -> None:
        tuning = SelftestConfig.from_mapping(OFFICE).tuning
        assert tuning is not None
        self.assertEqual((tuning.sys_delay, tuning.reference_gain, tuning.mic_gain), (184, 1.5, 32.0))
        lite = SelftestConfig.from_mapping(LITE).tuning
        assert lite is not None
        self.assertIsNone(lite.sys_delay)
        self.assertEqual(lite.output_headroom_frames, 1920)
        self.assertIsNone(SelftestConfig.from_mapping({**OFFICE, "tuning": None}).tuning)


if __name__ == "__main__":
    unittest.main()
