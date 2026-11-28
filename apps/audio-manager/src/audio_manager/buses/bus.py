"""A named null sink bridged into the output, carrying its own gain.

A bus exists so a whole class of playback lands on one persistent loopback
stream whose volume this daemon owns. Holding the gain on that long-lived
bridge is what stops a fresh client stream playing a syllable at full level
before its volume applies.
"""

from __future__ import annotations

import logging
import subprocess
import time
from typing import Any

from smartamp_audio import graph, volume
from ..config import BusConfig
from ..fades import Fades
from ..glide import Glide
from smartamp_audio.graph import Graph, Node
from ..modules import ModuleRegistry, stream_media_name
from ..system import pw_cli


LOG = logging.getLogger(__name__)

# How long a fresh bridge takes to come up from silence to its level. The
# bridge is rebuilt while a client is already playing into the bus, so its
# first instant is a step from nothing to the music, and on an amplifier that
# is a pop; a control-rate fade over a quarter second is not. It runs once
# per wake, after the output's guard has lifted, so the lift itself is silent.
WAKE_FADE_MS = 250

# A level move that follows the last one this closely is a dial being spun, and
# is written whole rather than ramped. A ramped move is two processes and the
# audible half is the second; measured on a Pi 4 (November 2026) that halved
# how many detents a second the amp could follow, so the level trailed the knob
# and a quick turn up and down played out late. A spin does not need the ramp:
# the level is moving the whole time and no single step stands out. It is the
# one detent on its own, into steady music, that ticks.
SPIN_SECONDS = 0.25

# How long a bridge takes to go quiet before the daemon unloads it on the way
# out. Unloading a bridge that is carrying sound cuts the waveform mid-cycle,
# which is the same step in the other direction; a few volume writes on the
# way down are not. Short, because the daemon is stopping and systemd is
# waiting on it.
STOP_FADE_MS = 150


class PlaybackBus:
    def __init__(
        self,
        prefix: str,
        config: BusConfig,
        description: str,
        view: Graph,
        registry: ModuleRegistry,
        fades: Fades,
    ) -> None:
        self.prefix = prefix
        self.config = config
        self.description = description
        self.sink_role = f"_{prefix}_sink"
        self.bridge_role = f"_{prefix}_bridge"
        self.sink: Node | None = None
        self.stream_index: int | None = None
        # The bridge stream as PipeWire's own tools know it, which is what a
        # ramped move is written to. None when the listing does not say, and
        # every move is then a plain pactl write.
        self.stream_node: int | None = None
        self.stream_channels = 0
        self.gain_applied: int | None = None
        self.gain_wanted: int | None = None
        # A bridge stream this pass first saw: held silent until the output
        # is unguarded, then faded in.
        self.fresh = False
        # A module can finish loading before its stream appears.
        self.settled = True
        self._graph = view
        self._modules = registry
        self._fades = fades
        self._glide = Glide()
        self._clock = time.monotonic
        self._moved_at = float("-inf")
        # A ramped move that failed part way leaves the stream's master
        # volume somewhere other than 1, where pactl cannot see it.
        self._master_adrift = False
        registry.on_released(self._role_released)

    @property
    def sink_name(self) -> str:
        return self.config.sink_name

    @property
    def available(self) -> bool:
        return self.sink is not None and self.stream_index is not None

    @property
    def monitor_name(self) -> str:
        """The source carrying exactly what this bus is playing."""
        return graph.monitor_name(self.config.sink_name)

    def status(self) -> dict[str, Any]:
        return {
            "available": self.available,
            "sink": self.sink.get("name") if self.sink else None,
        }

    def reconcile(self, output: Node | None, *, bridged: bool = True) -> Node | None:
        """Keep the null sink in place, and its bridge into the output while
        wanted. An unbridged bus still accepts client streams — they just play
        into the retained null sink — so an idle teardown never breaks the
        clients pointed at it by PULSE_SINK."""
        self.settled = True
        if not self.config.enabled:
            self.release()
            self.sink = None
            return None
        self.sink = self._ensure_sink()
        monitor = self._graph.source_named(graph.monitor_name(self.config.sink_name))
        if not (bridged and output and monitor):
            self._park()
            self._modules.unload(self.bridge_role)
            return self.sink
        created = self._modules.ensure_loopback(
            self.bridge_role,
            monitor["name"],
            output["name"],
            self.config.latency_ms,
        )
        if created:
            LOG.info("Connected %s audio to the output", self.prefix)
        bridge = graph.find_owned_stream(
            self._graph.sink_inputs,
            self._modules.id_of(self.bridge_role),
            stream_media_name(self.bridge_role),
        )
        if bridge is None:
            self._track_stream(None)
            self.settled = False
            LOG.info("Waiting for the %s playback bridge stream", self.prefix)
            return self.sink
        found = int(bridge["index"]) != self.stream_index
        self._track_stream(int(bridge["index"]))
        channels = len(graph.channel_volumes(bridge))
        self.stream_node = graph.object_id(bridge) if channels else None
        self.stream_channels = channels
        if self._master_adrift and self.stream_node is not None:
            pw_cli.set_master(self.stream_node, 1.0)
            self._master_adrift = False
            LOG.warning("Reset the %s bridge after an unfinished volume move", self.prefix)
        # Reconcile against the graph, not only our last successful write. A
        # stream can be recreated or changed underneath the module that owns it.
        live_gain = graph.volume_state(bridge)
        actual = (
            live_gain[0]
            if live_gain is not None and graph.volume_is(bridge, live_gain[0])
            else None
        )
        if actual != self.gain_applied:
            self._fades.cancel(int(bridge["index"]))
        self.gain_applied = actual
        if found:
            LOG.info(
                "Found the %s playback bridge stream at %s%%",
                self.prefix,
                "?" if self.gain_applied is None else self.gain_applied,
            )
        return self.sink

    def release(self) -> None:
        self._modules.unload(self.bridge_role)
        self._modules.unload(self.sink_role)

    def apply_gain(self, target: int) -> None:
        self.gain_wanted = target
        if self.stream_index is None:
            return
        if self.fresh:
            self.hold_silent()
            return
        if not self._at_or_fading_to(target):
            self._move_gain(target)

    def hold_silent(self) -> None:
        """Keep a fresh bridge at nothing until it can be faded in. A bridge
        is born at whatever level WirePlumber restores for it, behind the
        output's mute; this is what makes it silent before that mute lifts.
        One that was parked before its last unload is born at nothing, and
        there is then nothing to write."""
        if self.gain_applied != 0 or (
            self.stream_index is not None
            and self._fades.target(self.stream_index) is not None
        ):
            self._snap(0)

    def hold_until_settled(self, output_guarded: bool) -> None:
        """Wait out a pass that left a bus unsettled. Behind a guarded output
        every bridge is held silent and faded in once the guard lifts, so the
        unmute is not a step into the music; a bridge already playing to an
        open output is left alone, since cutting it would be the step."""
        if self.stream_index is None or not (output_guarded or self.fresh):
            return
        self.hold_silent()
        self.fresh = True

    def fade_in(self) -> None:
        """Bring a fresh bridge up to its level, once the output is unguarded."""
        if not self.fresh or self.stream_index is None or self.gain_wanted is None:
            return
        self._write_gain(self.gain_wanted, WAKE_FADE_MS)
        self.fresh = False
        LOG.info("Fading the %s bridge in to %s%%", self.prefix, self.gain_wanted)

    def fade_out(self) -> None:
        """Start taking a bridge down to nothing, ahead of its unload. One
        already silent, or whose level was never read, has nothing to ramp
        from and is left as it is."""
        if self.stream_index is None or not self.gain_applied:
            return
        self._write_gain(0, STOP_FADE_MS)

    def _at_or_fading_to(self, target: int) -> bool:
        """Whether the bridge already holds the target, or a fade already in
        flight is taking it there; either way there is nothing to write."""
        if self.stream_index is None:
            return False
        pending = self._fades.target(self.stream_index)
        return pending == target or (pending is None and self.gain_applied == target)

    def _write_gain(self, target: int, fade_ms: int) -> None:
        if self.stream_index is None:
            return
        start = self.gain_applied if self.gain_applied is not None else target
        self._fades.set(self.stream_index, start, target, fade_ms, self._record_gain)

    def _move_gain(self, target: int) -> None:
        """Take a bridge that may be playing to a new level: ramped by
        PipeWire where the stream can be named to it, the level it starts
        from is known and the move stands on its own; written whole
        otherwise, which is one process instead of two."""
        index, node, start = self.stream_index, self.stream_node, self.gain_applied
        if index is None:
            return
        spinning = self._clock() - self._moved_at < SPIN_SECONDS
        try:
            if node is None or start is None or start == target or spinning:
                self._write_gain(target, fade_ms=0)
                return
            self._fades.cancel(index)
            self._record_gain(None)
            # Adrift until both halves of the move have landed: a failure
            # between them is repaired by the next pass that finds the stream.
            self._master_adrift = True
            self._glide.move(node, self.stream_channels, start, target)
            self._master_adrift = False
            self._record_gain(target)
        finally:
            self._moved_at = self._clock()

    def _snap(self, target: int) -> None:
        """Write a level whole, for a bridge nobody can hear. Written with the
        master at 1 where the stream can be named, since WirePlumber restores
        a master a dead bridge left mid-move along with its level."""
        index, node = self.stream_index, self.stream_node
        if index is None:
            return
        if node is None:
            self._write_gain(target, fade_ms=0)
            return
        self._fades.cancel(index)
        self._record_gain(None)
        pw_cli.set_gain(node, self.stream_channels, volume.gain(target), 1.0)
        self._master_adrift = False
        self._record_gain(target)

    def _park(self) -> None:
        """Leave a bridge at nothing before it is unloaded. WirePlumber
        restores the next one to the last level this one held, so a bridge
        parked here is born silent rather than at the music's level behind
        the output's mute, with one write fewer between a wake and the fade.
        It is unloaded because nothing is playing, so the write is not heard;
        one that fails changes nothing about the unload."""
        if self.stream_index is None or self.gain_applied == 0:
            return
        try:
            self._snap(0)
        except (subprocess.SubprocessError, OSError, RuntimeError) as error:
            LOG.debug("Could not park the %s bridge: %s", self.prefix, error)

    def _record_gain(self, level: int | None) -> None:
        self.gain_applied = level

    def _ensure_sink(self) -> Node | None:
        sink = self._graph.sink_named(self.config.sink_name)
        if sink is None:
            if self.sink_role not in self._modules:
                self._modules.load(
                    self.sink_role,
                    "module-null-sink",
                    f"sink_name={self.config.sink_name}",
                    # priority.session=1 keeps WirePlumber from ever electing
                    # the bus as its own default sink; the manager names the
                    # default itself.
                    #
                    # monitor.channel-volumes=false keeps the sink's own volume
                    # off its monitor, which is what lets that volume be a
                    # control surface beside the gain rather than a second one
                    # in front of it. It is PipeWire's default, stated here
                    # because the bridge already carries the level: were it ever
                    # to change, a bus whose monitor also attenuated would play
                    # twice as quiet, and never louder than asked for.
                    f"sink_properties=device.description={self.description}"
                    " priority.session=1 monitor.channel-volumes=false",
                )
                LOG.info("Created %s audio sink", self.prefix)
            self._graph.invalidate()
            return self._graph.sink_named(self.config.sink_name)
        if self.sink_role not in self._modules:
            owner_module = sink.get("owner_module")
            if owner_module is not None:
                self._modules.adopt(self.sink_role, int(owner_module))
        return sink

    def _track_stream(self, stream_index: int | None) -> None:
        if stream_index == self.stream_index:
            return
        if self.stream_index is not None:
            self._fades.cancel(self.stream_index)
        # Whatever the old stream was held at says nothing about this one:
        # forget it, and treat the new stream as fresh until it is faded in.
        self.stream_index = stream_index
        self.stream_node = None
        self.fresh = stream_index is not None
        self._master_adrift = False
        self._forget_gain()

    def _forget_gain(self) -> None:
        self.gain_applied = None

    def _role_released(self, role: str) -> None:
        if role == self.bridge_role:
            if self.stream_index is not None:
                self._fades.cancel(self.stream_index)
            self.stream_index = None
            self.stream_node = None
            self.fresh = False
            self._forget_gain()
