"""The reconcile loop: one place that decides what the graph should look like."""

from __future__ import annotations

import json
import logging
import selectors
import subprocess
import time
from pathlib import Path
from typing import Any, Callable

from . import output
from smartamp_audio import status, volume
from smartamp_audio import monitors, pactl
from .buses.music import MusicBus
from .buses.music_level import MusicLevel
from .buses.voice import VoiceBus
from .buses.voice_meter import VoiceLevelMeter
from .config import AudioConfig
from .control.commands import CommandHandler
from .control.leases import Leases
from .echo_reference import EchoReference
from .fades import Fades
from smartamp_audio.server import ControlServer
from smartamp_audio.graph import Graph, Node
from .idle import IdleTracker, playing_clients
from .modules import ModuleRegistry
from .room_noise import RoomNoise
from .schedule import EVENT_DEBOUNCE_SECONDS, ReconcileSchedule
from .sources import SourceMixer
from .state import SavedState


LOG = logging.getLogger(__name__)

# How long a rebuilt output stays shut for the inputs app before it is opened
# regardless. On a HiFiBerry with an ADC, opening the capture side makes the
# kernel reconfigure the DAC's clocks while it plays (hifiberry_dacplusadcpro
# runs the DAC's hw_params for a capture stream too), which is silent into a
# muted output and a pop into music. So the aux capture is started behind the
# guard, and the guard waits for it; but never for long, because an inputs
# app that has died must not be able to keep the amp silent.
INPUT_HOLD_SECONDS = 3.0

# Failures that mean the graph moved under us or a helper is missing: log them
# and try again on the next pass rather than terminating the daemon.
GRAPH_ERRORS = (subprocess.SubprocessError, json.JSONDecodeError, RuntimeError, OSError)


class AudioManager:
    def __init__(
        self, config: AudioConfig, socket_path: Path, status_path: Path,
        *, state_path: Path | None = None,
    ) -> None:
        self.config = config
        self.status_path = status_path
        self.state_path = state_path
        self.running = True
        saved = SavedState.load(config, state_path)
        self.music = MusicLevel(saved.music_volume, saved.music_muted)

        self.graph = Graph()
        self.output = output.OutputSink(config.output_match, self.graph)
        self.ceiling = output.OutputCeiling(config.output_ceiling)
        self.modules = ModuleRegistry(self.graph, self._guard_output)
        self.fades = Fades()
        self.music_bus = MusicBus(config.music_bus, self.graph, self.modules, self.fades)
        self.selector = selectors.DefaultSelector()
        self.voice_meter = VoiceLevelMeter(self.selector, self._publish_voice_level)
        self.voice_bus = VoiceBus(
            config.voice_bus, self.graph, self.modules, self.voice_meter, self.fades,
            saved.voice_volume,
        )
        self.echo_reference = EchoReference(
            config.echo_reference, self.graph, self.modules
        )
        self.room_noise = RoomNoise(config.room_noise, self.selector, saved.noise_boost)
        # Whether the last pass found a client stream playing. With the
        # leases, which change between passes, it is what says the amp is
        # making sound of its own and the room must not be read.
        self._streams_playing = True
        self.mixer = SourceMixer(saved.sources, config.default_source, self.graph, self.fades)
        # What the last pass found of the reference path; the document
        # reports it between passes, as it does everything a pass settles.
        self.aec_reference: dict[str, Any] = self.echo_reference.status()
        self.idle = IdleTracker(config.idle_teardown_seconds)

        self.leases = Leases()
        # Whether the inputs app has spoken since this daemon started. Until
        # it has, a unit that runs one cannot tell "no input is starting"
        # from "the inputs app has not connected yet".
        self.inputs_checked_in = False
        self._input_hold_began: float | None = None
        self.commands = CommandHandler(self, self.leases)
        self.control = ControlServer(
            socket_path, self.selector, self.commands, self._reconcile_and_broadcast
        )
        self.graph_events = monitors.graph_events(
            self.selector, self.schedule_reconcile, self._subscribe_restarted,
            # A new input is already playing at zero. Batching its arrival
            # with graph changes can silence an entire notification.
            on_new_stream=lambda: self.schedule_reconcile(0.0),
        )

        self.schedule = ReconcileSchedule(config.resync_seconds)
        # Everything the loop must wake for without an event: a fade step, a
        # monitor restart, and the meter starting once its monitor appears or
        # stopping once its hold lapses, and the room's capture starting once
        # its source appears. The quiet spell that earns an idle teardown is
        # a booked pass instead (see reconcile).
        self._timed = (
            self.fades, self.graph_events, self.voice_meter, self.room_noise
        )
        self._last_broadcast = self.state_event()

    def stop(self, *_args: object) -> None:
        self.running = False

    def execute(self) -> int:
        try:
            result = self._run()
            if result == 0:
                self._guard("Saving audio state", self._save_state)
            return result
        finally:
            self._close()

    def _save_state(self) -> None:
        if self.state_path is None:
            return
        SavedState(
            self.music.volume,
            self.music.muted,
            self.voice_bus.volume,
            self.mixer.requested(),
            self.room_noise.strength,
        ).save(self.state_path, SavedState.defaults(self.config))

    def _run(self) -> int:
        self.wait_for_pulse()
        if not self.running:
            return 0
        self.control.start()
        self.graph_events.start()
        self.safe_reconcile()
        while self.running:
            self._wait_for_work()
            self.graph_events.tick()
            self._reconcile_when_due()
            self._apply_or_retry("Audio fade", self.fades.tick)
            # After the reconcile, so a pass that just published the voice
            # monitor can start metering it without waiting for the next wake.
            self.voice_meter.tick()
            self.follow_room_noise()
            # A client can move the bus volume independently of the controller.
            self._broadcast_changes()
        return 0

    def _close(self) -> None:
        self.running = False
        self.fades.clear()
        self._guard("Fading the bridges out", self._fade_bridges_out)
        self._guard(
            "Withdrawing audio status", lambda: self.status_path.unlink(missing_ok=True)
        )
        for description, close in (
            ("Stopping graph events", self.graph_events.stop),
            ("Closing control socket", self.control.close),
            ("Closing voice meter", self.voice_meter.close),
            ("Closing room noise capture", self.room_noise.close),
            ("Closing selector", self.selector.close),
        ):
            self._guard(description, close)
        for role in reversed(self.modules.roles()):
            self._guard(
                f"Releasing {role}",
                lambda role=role: self.modules.unload(role),
            )
        # Nothing of this daemon's plays any more, and whatever opens the
        # card next (a restarted WirePlumber probing it, the next boot's)
        # should find the DAC's own mute on. A shutdown stores it that way.
        self._guard("Shutting the DAC", lambda: self.ceiling.gate(False))

    def _fade_bridges_out(self) -> None:
        """Take whatever is still playing down before the bridges go. The
        loop has stopped, so the fades are stepped here rather than by its
        deadlines; a write that fails drops its fade, and the unload that
        follows is then no worse than it always was."""
        for bus in (self.music_bus, self.voice_bus):
            bus.fade_out()
        try:
            while (due := self.fades.deadline()) is not None:
                time.sleep(max(0.0, due - time.monotonic()))
                self.fades.tick()
        finally:
            self.fades.clear()

    def wait_for_pulse(self) -> None:
        while self.running:
            if pactl.server_ready():
                return
            LOG.info("Waiting for PipeWire Pulse")
            time.sleep(1)

    def document(self) -> dict[str, Any]:
        """Everything this daemon says about the graph, in one shape.

        The status file is this document; a state event is this document
        with `event` in front. Each bus section carries its own level, and
        each source its own trim, so a reader never joins two maps by name.
        """
        # Only a unit that reads the room says anything about it, as only
        # the sources a unit has are listed. The voice level stays the one
        # that was set; the boost is what the room is adding to it now.
        following = self.room_noise.enabled
        return {
            "sink": self.output.name,
            "output_volume": self.ceiling.volume,
            "music_bus": {
                **self.music_bus.status(),
                "ducked": self.desired_ducking(),
                "volume": self.music.volume,
                "muted": self.music.muted,
            },
            "voice_bus": {
                "enabled": self.config.voice_bus.enabled,
                **self.voice_bus.status(),
                "volume": self.voice_bus.volume,
                **({"boost": self.voice_bus.boost} if following else {}),
            },
            **({"room_noise": self.room_noise.status()} if following else {}),
            "aec_reference": self.aec_reference,
            "sources": self.mixer.status(),
            "idle": self.idle.idle,
            # Whether what reaches the output now is heard. With a bus's own
            # `available` it says that bus can be played into, which is what
            # an announcement to an idle amp waits for (smartamp_lva.py).
            "output_open": self.output.open,
        }

    def state_event(self) -> dict[str, Any]:
        return {"event": "state", **self.document()}

    def set_source_trim(self, name: str, percent: float) -> None:
        self.mixer.set_trim(name, volume.clamp(percent))
        self._apply_or_retry("Source trim", lambda: self._apply_source(name))

    def set_source_enabled(self, name: str, enabled: bool) -> bool:
        """Switch a route; returns whether that changed anything."""
        if not self.mixer.set_enabled(name, enabled):
            return False
        if enabled:
            # A route coming on is someone back in the room: rebuild an idle
            # graph now rather than fade a stream up into an unbridged bus.
            self.notice_voice_activity()
        self._apply_or_retry("Source toggle", lambda: self._apply_source(name))
        return True

    def desired_ducking(self) -> bool:
        return self.config.music_bus.ducking_enabled and self.leases.duck_requested

    def apply_ducking(self) -> bool:
        ducked = self.desired_ducking()
        self.music_bus.apply_ducking(self.music.level, ducked)
        return ducked

    def safe_apply_ducking(self) -> None:
        self._apply_or_retry("Audio ducking", self.apply_ducking)

    def apply_voice_meter(self) -> None:
        self.voice_meter.request(self.leases.meter_requested)
        self.voice_meter.tick()

    def set_voice_volume(self, percent: float) -> None:
        self._apply_or_retry(
            "Voice volume", lambda: self.voice_bus.set_volume(percent)
        )

    def set_room_noise_boost(self, percent: int) -> None:
        self.room_noise.strength = percent
        # A hand on the slider is heard at once, whatever is playing: it is
        # the room moving the level mid-reply that would be wrong, not this.
        self._carry_room_noise()

    def follow_room_noise(self) -> None:
        """Read the room while the amp is silent, and carry what it earns to
        the voice bus. The boost is left alone while anything plays, so a
        reply is one level from its first word to its last."""
        noise = self.room_noise
        if not noise.enabled:
            return
        silent = not (self._streams_playing or self.leases.held)
        noise.listen(silent)
        noise.tick()
        if silent:
            self._carry_room_noise()

    def _carry_room_noise(self) -> None:
        noise = self.room_noise
        boost = noise.boost
        if boost == self.voice_bus.boost:
            return
        LOG.info(
            "The room reads %s dBFS; adding %s%% to the voice level",
            noise.level, boost,
        )
        self._apply_or_retry("Voice boost", lambda: self.voice_bus.set_boost(boost))

    def set_music_volume(self, percent: float) -> None:
        self.music.set_volume(percent)
        self._apply_or_retry("Music volume", self._apply_music_volume)

    def set_output_ceiling(self, percent: int) -> None:
        self._guard("Output ceiling", lambda: self.ceiling.set(percent))

    def set_music_mute(self, muted: bool) -> None:
        self.music.set_muted(muted)
        self._apply_or_retry("Volume mute", self._apply_music_volume)

    def schedule_reconcile(self, delay: float = EVENT_DEBOUNCE_SECONDS) -> None:
        self.schedule.book(time.monotonic(), delay)

    def safe_reconcile(self) -> bool:
        self.schedule.begin()
        succeeded = self._guard("Audio reconciliation", self.reconcile)
        if not succeeded:
            self._guard(
                "Clearing stale audio status",
                lambda: self.status_path.unlink(missing_ok=True),
            )
        self.schedule.settle(time.monotonic(), succeeded)
        return succeeded

    def reconcile(self) -> None:
        self.graph.invalidate()
        self.modules.drop_released()
        sink = self.output.prepare()
        self.ceiling.read()
        # After the guard, which prepare() has just put on a sink it had not
        # seen: the DAC opens behind the mute, and before anything is linked.
        self.ceiling.gate(sink is not None)
        was_idle = self.idle.idle
        self._note_room_noise()
        idle = self.idle.update(self._audio_active())
        if (was_idle and not idle) or self.output.appeared:
            # Said before the rebuild rather than after it: the inputs app
            # starts its capture on this word, and what it starts now is up
            # by the time the bridges are, instead of that much later. An
            # output that has just appeared is said the same way as a wake,
            # because the app opens no capture until there is an output, and
            # so a guard, to open it behind: at boot the buses exist a pass
            # before the card does.
            self._publish()
            self.broadcast_state()
        self._book_idle_teardown()
        self._reconcile_graph(sink, idle)
        settled = self.music_bus.settled and self.voice_bus.settled
        if not settled:
            self.schedule.retry(time.monotonic())
            for bus in (self.music_bus, self.voice_bus):
                bus.hold_until_settled(self.output.guarded)
        opening = settled and not self._waiting_for_inputs()
        self.output.settle(opening)
        # Only once the guard has lifted: a fresh bridge is silent while the
        # output unmutes, and the fade is what brings the music in.
        if opening:
            self.music_bus.fade_in()
            self.voice_bus.fade_in()
        self._publish()

    def _waiting_for_inputs(self) -> bool:
        """Whether a guarded output stays shut a little longer for the inputs
        app: while it holds the output, or, on a unit that runs one, until it
        has first been heard from. The hold only ever delays lifting a guard
        that is already up; it never takes one, so nothing playing is cut."""
        wanted = self.leases.output_held or (
            self.config.await_inputs and not self.inputs_checked_in
        )
        # An idle graph has no input coming: the app holds the output through
        # the whole of a quiet spell so that the hold is there before a wake.
        if not (self.output.guarded and wanted) or self.idle.idle:
            self._input_hold_began = None
            return False
        now = time.monotonic()
        if self._input_hold_began is None:
            self._input_hold_began = now
            LOG.info("Holding the output shut for the inputs")
        remaining = self._input_hold_began + INPUT_HOLD_SECONDS - now
        if remaining <= 0:
            LOG.warning(
                "Opening the output without the inputs: no release in %.0fs",
                INPUT_HOLD_SECONDS,
            )
            self._input_hold_began = None
            return False
        self.schedule.book(now, remaining)
        return True

    def _book_idle_teardown(self) -> None:
        # Booked by the pass that measured it, not tested by the loop: a pass
        # that fails before measuring the quiet spell again must fall back to
        # the schedule's retry, not find the lapsed instant still due and
        # reconcile on every wake.
        remaining = self.idle.remaining()
        if remaining is not None:
            self.schedule.book(time.monotonic(), max(0.0, remaining))

    def _guard_output(self, sink_name: str) -> None:
        if sink_name in (
            self.output.name,
            self.music_bus.sink_name,
            self.voice_bus.sink_name,
        ):
            self.output.guard()

    def _reconcile_graph(self, sink: Node | None, idle: bool) -> None:
        """Put the buses, echo reference and mixer back where they belong."""
        music_sink = self.music_bus.reconcile(sink, bridged=not idle)
        self.music.sync_register(music_sink, self.graph)
        self.voice_bus.reconcile(sink, bridged=not idle)
        self.voice_bus.apply_level()
        self.aec_reference = self.echo_reference.reconcile(sink, wanted=not idle)
        self.apply_ducking()
        self._adopt_default_sink(sink, music_sink)
        self.mixer.reconcile(music_sink)
        output.hold_client_streams(self.graph, sink, self.music.level)

    def _publish(self) -> None:
        published = self.document()
        status.write(self.status_path, published)
        LOG.debug("reconciled: %s", json.dumps(published))

    def _audio_active(self) -> bool:
        """Anything that means sound is, or is about to be, in flight.

        A duck or meter request marks a voice session well before its first
        TTS stream exists, and everything else shows up as a client stream
        playing somewhere. A stream of a source that is switched off is
        silence, however busy the computer behind it: it must not keep the
        bridges up.
        """
        return self.leases.held or self._clients_playing()

    def _clients_playing(self) -> bool:
        owned = {str(self.modules.id_of(role)) for role in self.modules.roles()}
        audible = [
            stream for stream in self.graph.sink_inputs if not self.mixer.silenced(stream)
        ]
        return playing_clients(audible, owned)

    def _note_room_noise(self) -> None:
        noise = self.room_noise
        if not noise.enabled:
            return
        # Asked apart from the leases, which are read afresh on every wake: a
        # duck let go between passes must not make the music it was dipping
        # look like silence. The streams are only as this pass listed them,
        # which is why a block is held back before it counts.
        self._streams_playing = self._clients_playing()
        # The sources are listed only while there is no capture to keep: a
        # running one says for itself that its source is there.
        if not noise.running:
            noise.set_present(
                self.graph.source_named(noise.config.source) is not None
            )

    def notice_voice_activity(self) -> None:
        self.idle.touch()
        if self.idle.idle:
            self.schedule_reconcile(0.0)

    def force_idle(self) -> None:
        """Release the bridges now if nothing is playing, to test the idle
        state without waiting out the quiet spell."""
        LOG.info("Idle forced from the control socket")
        self.idle.expire()
        self.schedule_reconcile(0.0)

    def broadcast_state(self) -> None:
        self._last_broadcast = self.state_event()
        self.control.broadcast(self._last_broadcast)

    # Levels arrive many times a second and interest only whoever asked for
    # them, so they are addressed to the requesting connections rather than
    # broadcast to every client.
    def _publish_voice_level(self, level: float) -> None:
        event = {"event": "voice_level", "level": round(level, 3)}
        for connection in self.leases.meter_listeners:
            self.control.send(connection, event)

    def _apply_music_volume(self) -> None:
        # The gain the room hears is written first and needs no listing: the
        # dial waits on every process spawned here, so anything ahead of this
        # write is lag on the knob, and the longer one command takes the more
        # detents the controller folds into the next one.
        self.apply_ducking()
        if self.config.music_bus.enabled:
            # The register is the level's public face, not the gain. The bus
            # as the last pass saw it says where to write and which half
            # differs; a command outranks whatever a player did to it since.
            self.music.sync_register(
                self.graph.sink_named(self.config.music_bus.sink_name), self.graph
            )
        # A client playing straight at the output may have arrived since the
        # last pass, so the streams are listed afresh; the sinks are not, the
        # register having just read them back if it wrote anything.
        self.graph.invalidate("sink-inputs")
        output.hold_client_streams(self.graph, self.output.find(), self.music.level)

    def _apply_source(self, name: str) -> None:
        self.graph.invalidate()
        self.mixer.apply(name, self.graph.sink_named(self.config.music_bus.sink_name))

    def _adopt_default_sink(
        self, sink: Node | None, music_sink: Node | None
    ) -> None:
        # A client that plays to the default is playing music, so it belongs on
        # the music bus, where it lands behind a trim and the music level rather
        # than straight at the pinned output. It is also the only sink a player
        # watching its own output device can find, which is what makes the bus
        # register reach one that was never told a sink name.
        default = music_sink or sink
        # Only set defaults that are wrong: an unconditional set-default emits a
        # subscribe event on every reconcile, which would echo into another
        # scheduled reconcile and never quiesce.
        if default and pactl.default_sink() != default["name"]:
            pactl.set_default_sink(default["name"])

    def _wait_for_work(self) -> None:
        # Ducking is applied when a set-duck arrives, when a client holding a
        # request disconnects, and at the end of every reconcile, so the loop
        # needs no poll interval to notice a duck request.
        deadline = min(
            deadline
            for deadline in (
                self.schedule.deadline(), *(timed.deadline() for timed in self._timed)
            )
            if deadline is not None
        )
        for key, _ in self.selector.select(max(0.0, deadline - time.monotonic())):
            key.data()

    def _reconcile_when_due(self) -> None:
        if self.schedule.due(time.monotonic()):
            self.safe_reconcile()

    def _broadcast_changes(self) -> None:
        if self.state_event() != self._last_broadcast:
            self.broadcast_state()

    def _reconcile_and_broadcast(self) -> None:
        self.safe_reconcile()
        self.broadcast_state()

    def _subscribe_restarted(self) -> None:
        LOG.info("Restarted pactl subscribe")
        # Graph events may have been missed while the stream was down.
        self.schedule_reconcile(0.0)

    def _apply_or_retry(
        self, description: str, action: Callable[[], object]
    ) -> None:
        if not self._guard(description, action):
            self.schedule.retry(time.monotonic())

    def _guard(self, description: str, action: Callable[[], object]) -> bool:
        try:
            action()
        except GRAPH_ERRORS as error:
            LOG.warning("%s failed: %s", description, error)
            return False
        return True
