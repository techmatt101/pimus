"""The parsed audio.json contract.

The file is generated from `roles/smartamp/templates/audio.json.j2`, which
always writes every key. The defaults here exist so a section that is switched
off stays parseable, and so a hand-written file for testing stays short.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping, cast

from smartamp_audio import volume


DEFAULT_LATENCY_MS = 40
DEFAULT_RESYNC_SECONDS = 900.0


@dataclass(frozen=True)
class BusConfig:
    enabled: bool
    sink_name: str
    latency_ms: int


@dataclass(frozen=True)
class MusicBusConfig(BusConfig):
    # Whether the assistant dips this bus while it talks. The bus is the music
    # path whatever the answer, because its sink volume is the music level's
    # public face; ducking is only something that happens to it.
    ducking_enabled: bool
    duck_volume_percent: int
    fade_ms: int


@dataclass(frozen=True)
class VoiceBusConfig(BusConfig):
    volume_percent: int


@dataclass(frozen=True)
class EchoReferenceConfig:
    """The output's monitor, looped into whichever sink matches.

    What the assistant records is not here: the voice capture source is
    PipeWire's own configuration, deployed beside this daemon rather than
    built by it.
    """

    enabled: bool
    # Matched against the reference sink's node name, description and
    # properties; the array's row in boards.yml is the usual source.
    sink_match: str
    latency_ms: int
    # How many reference channels the device's canceller reads, which is the
    # array's row in boards.yml. The XVF3800 takes the left and ignores the
    # right: a stereo loopback would hand it only the left half of the
    # room's playback, so anything panned right was never cancelled, and a
    # mono loopback has PipeWire mix both output channels into the one
    # reference and play it on both endpoint channels (measured on
    # office-amp: centred content reaches the DSP at the same level as
    # before, one-sided content 5.7 dB lower). A canceller that reads both,
    # as the ReSpeaker Lite's does, is sent the stereo it can describe.
    channels: int = 1


@dataclass(frozen=True)
class RoomNoiseConfig:
    """How loud the room is, and how far the assistant speaks up over it.

    The level is read from the source named here, which inventory points at
    the one the assistant already records. The daemon builds no capture path
    for it and learns nothing of the device behind the name; it only reads
    how loud that source is while the amp itself is silent.
    """

    enabled: bool
    source: str
    # How much of the recent past the reading is the median of.
    window_seconds: float
    # The reading, in dBFS, at or below which nothing is added, and the one
    # at or above which the whole boost is. Both are the room's own, read off
    # its history; they move with the array's microphone gain.
    quiet_db: float
    loud_db: float
    # What a loud room adds to the voice level, as a percent of that level,
    # until the control socket moves it.
    boost_percent: int


@dataclass(frozen=True)
class OutputCeilingConfig:
    """The card's hardware playback ceiling.

    Every day-to-day gain lives in the graph; the ceiling sits under all of
    them and is the amplifier's protection. It boots at the inventory value
    (hifiberry-init.sh writes it) and the control socket may move it from
    there, within a floor the daemon holds, until the next boot puts it back.
    Reading it is what lets a control surface show the level the speakers are
    actually driven at beside the ones it holds itself.
    """

    card: str
    control: str

    @property
    def readable(self) -> bool:
        return bool(self.card and self.control)


@dataclass(frozen=True)
class SourceConfig:
    """One channel of the mixer: a name inventory gave a music input.

    The daemon never learns how the input reaches the bus - a stream is this
    source's because its `smartamp.source` property says so. All it holds is
    the input's trim, and, for an input the deck can switch, its toggle.
    """

    # This input's own trim, as a percent of the music level.
    volume_percent: int
    # The resting position of the toggle, or None for an input with nothing
    # to switch, such as the players that stream straight into the bus.
    enabled: bool | None

    @property
    def switchable(self) -> bool:
        return self.enabled is not None


@dataclass(frozen=True)
class AudioConfig:
    output_match: str
    echo_reference: EchoReferenceConfig
    startup_volume_percent: int
    resync_seconds: float
    # Seconds of silence before the persistent bridges are released so the
    # audio devices can suspend; 0 keeps every bridge loaded permanently.
    idle_teardown_seconds: float
    # Whether this unit runs the inputs app, whose word the first unmute
    # after a start waits for (see AudioManager._waiting_for_inputs).
    await_inputs: bool
    music_bus: MusicBusConfig
    voice_bus: VoiceBusConfig
    room_noise: RoomNoiseConfig
    output_ceiling: OutputCeilingConfig
    # The source a bus stream with no `smartamp.source` tag belongs to: the
    # players pointed at the bus by their own units, and anything playing at
    # the default sink. The daemon names no product; inventory calls it what
    # it is on this unit.
    default_source: str
    sources: dict[str, SourceConfig]

    @classmethod
    def load(cls, path: Path) -> AudioConfig:
        return cls.from_mapping(json.loads(path.read_text(encoding="utf-8")))

    @classmethod
    def from_mapping(cls, raw: Mapping[str, Any]) -> AudioConfig:
        music_bus = _section(raw, "music_bus")
        voice_bus = _section(raw, "voice_bus")
        return cls(
            output_match=str(raw.get("output_match", "")),
            echo_reference=_echo_reference(_section(raw, "echo_reference")),
            startup_volume_percent=volume.clamp(raw.get("startup_volume_percent", 100)),
            resync_seconds=float(raw.get("resync_seconds", DEFAULT_RESYNC_SECONDS)),
            idle_teardown_seconds=max(
                0.0, float(raw.get("idle_teardown_seconds", 0))
            ),
            await_inputs=bool(raw.get("await_inputs", False)),
            music_bus=MusicBusConfig(
                enabled=bool(music_bus.get("enabled", False)),
                sink_name=str(music_bus.get("sink_name", "smartamp_music")),
                latency_ms=int(music_bus.get("latency_ms", DEFAULT_LATENCY_MS)),
                ducking_enabled=bool(music_bus.get("ducking_enabled", False)),
                duck_volume_percent=volume.clamp(
                    music_bus.get("duck_volume_percent", 15)
                ),
                fade_ms=max(0, int(music_bus.get("fade_ms", 250))),
            ),
            voice_bus=VoiceBusConfig(
                enabled=bool(voice_bus.get("enabled", False)),
                sink_name=str(voice_bus.get("sink_name", "smartamp_voice")),
                latency_ms=int(voice_bus.get("latency_ms", DEFAULT_LATENCY_MS)),
                volume_percent=volume.clamp(voice_bus.get("volume_percent", 100)),
            ),
            room_noise=_room_noise(_section(raw, "room_noise")),
            output_ceiling=OutputCeilingConfig(
                card=str(_section(raw, "output_ceiling").get("card", "")),
                control=str(_section(raw, "output_ceiling").get("control", "")),
            ),
            default_source=str(raw.get("default_source", "players")),
            sources={
                str(name): _source(source)
                for name, source in _section(raw, "sources").items()
            },
        )


def _source(raw: object) -> SourceConfig:
    section: Mapping[str, Any] = (
        cast(Mapping[str, Any], raw) if isinstance(raw, Mapping) else {}
    )
    return SourceConfig(
        volume_percent=volume.clamp(section.get("volume_percent", 100)),
        enabled=bool(section["enabled"]) if "enabled" in section else None,
    )


def _echo_reference(raw: Mapping[str, Any]) -> EchoReferenceConfig:
    return EchoReferenceConfig(
        enabled=bool(raw.get("enabled", False)),
        # A pattern that can never match, so a disabled reference also
        # reports no candidate sink.
        sink_match=str(raw.get("sink_match", "a^")),
        latency_ms=int(raw.get("latency_ms", DEFAULT_LATENCY_MS)),
        channels=_reference_channels(raw.get("channels", 1)),
    )


def _room_noise(raw: Mapping[str, Any]) -> RoomNoiseConfig:
    config = RoomNoiseConfig(
        enabled=bool(raw.get("enabled", False)),
        source=str(raw.get("source", "")),
        window_seconds=float(raw.get("window_seconds", 30)),
        quiet_db=float(raw.get("quiet_db", -60)),
        loud_db=float(raw.get("loud_db", -40)),
        boost_percent=volume.clamp(raw.get("boost_percent", 0)),
    )
    if not config.enabled:
        return config
    # Preflight refuses these too; a hand-written file gets the same answer
    # here rather than a reading that can never move the level.
    if not config.source:
        raise ValueError("room_noise.source must name the source to read")
    if config.window_seconds <= 0:
        raise ValueError("room_noise.window_seconds must be above 0")
    if config.quiet_db >= config.loud_db:
        raise ValueError("room_noise.quiet_db must be below room_noise.loud_db")
    return config


def _reference_channels(value: object) -> int:
    if isinstance(value, bool) or value not in (1, 2):
        raise ValueError("echo_reference.channels must be 1 or 2")
    return int(cast(int, value))


def _section(raw: Mapping[str, Any], key: str) -> Mapping[str, Any]:
    section = raw.get(key)
    return cast(Mapping[str, Any], section) if isinstance(section, Mapping) else {}
