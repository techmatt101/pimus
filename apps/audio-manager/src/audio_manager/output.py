"""Output unity gain and the mute held while its streams rebuild."""

from __future__ import annotations

import logging
import subprocess

from smartamp_audio import graph
from smartamp_audio import pactl
from smartamp_audio.graph import Graph, Node
from .config import OutputCeilingConfig
from .modules import STREAM_PREFIX
from .system import amixer, pw_cli


LOG = logging.getLogger(__name__)

Identity = tuple[str, object]


def identity(sink: Node) -> Identity:
    return sink["name"], sink.get("index")


def mute_state(sink: Node) -> bool | None:
    """Whether the sink is muted, or None when it reports no volume."""
    state = graph.volume_state(sink)
    return None if state is None else state[1]


def set_mute(sink: Node, muted: bool) -> None:
    pactl.set_sink_mute(sink["name"], muted)
    if not muted:
        _clear_node_mute(sink)
    LOG.info("Output sink %s", "muted" if muted else "unmuted")


def _clear_node_mute(sink: Node) -> None:
    """Unmute the sink's own node as well as its card's port.

    A card's sink is muted in two places that multiply: on the card's port,
    which is where PipeWire's pulse server puts a mute and where it reads one
    back from, and on the node itself. For the first moments of a node's life
    its port is not known yet, and a mute asked for then is put on the node
    instead. The unmute that follows, the port known by now, clears the port,
    which was never muted, and the node stays muted with everything pactl can
    see reading unmuted: no sound at all, and nothing to show for it
    (office-amp, 29 November 2026, on every boot in which the first pass
    found the card already there and guarded it at once).
    """
    node = graph.object_id(sink)
    if node is None:
        return
    try:
        pw_cli.clear_mute(node)
    except (subprocess.SubprocessError, OSError, RuntimeError) as error:
        # The port's mute has been lifted either way; a pass must not fail
        # for want of the second.
        LOG.warning("Could not unmute the output sink's node: %s", error)


def hold_client_streams(view: Graph, sink: Node | None, level: int) -> None:
    """Hold every stream on the sink that is not one of our bridges at a level.

    On the pinned output sink this stops a client that plays straight at the
    output landing at full amplifier level. The bus's own streams are the
    mixer's (sources.py), each held at its source's trim.
    """
    if sink is None or sink.get("index") is None:
        return
    for stream in view.sink_inputs:
        if str(stream.get("sink")) != str(sink.get("index")):
            continue
        if graph.media_name(stream).startswith(STREAM_PREFIX):
            continue
        if graph.volume_is(stream, level):
            continue
        pactl.set_sink_input_volume(int(stream["index"]), level)
        LOG.info("Holding client stream %s at %s%%", stream.get("index"), level)


class OutputSink:
    """Pin the output at unity and hold it muted while its streams rebuild.

    The daemon owns the sink's mute outright. There is no user mute here:
    silence is a music level of zero, so voice keeps playing, and a mute found
    on the sink at start-up is a guard an earlier daemon left behind, released
    once the first pass settles.
    """

    def __init__(self, match: str, view: Graph) -> None:
        self.match = match
        self.node: Node | None = None
        self._graph = view
        self._guarded: Identity | None = None
        self._known: Identity | None = None
        # Whether the last prepare() found a sink it had not seen before.
        self.appeared = False

    @property
    def name(self) -> str | None:
        return self.node["name"] if self.node else None

    @property
    def guarded(self) -> bool:
        return self.node is not None and self._guarded == identity(self.node)

    @property
    def open(self) -> bool:
        return self.node is not None and not self.guarded

    def find(self) -> Node | None:
        self.node = self._graph.find_sink(self.match)
        return self.node

    def prepare(self) -> Node | None:
        sink = self.find()
        self.appeared = False
        if sink is None:
            self._known = None
            self._guarded = None
            return None
        if self._known != identity(sink):
            self.guard()
            self.appeared = True
        self._known = identity(sink)
        if graph.channel_volumes(sink) and not graph.volume_is(sink, 100):
            self.guard()
            pactl.set_sink_volume(sink["name"], 100)
            LOG.info("Pinned the output sink to 100%%")
        return sink

    def guard(self) -> None:
        sink = self.node
        if sink is None or self.guarded:
            return
        set_mute(sink, True)
        self._guarded = identity(sink)

    def settle(self, settled: bool) -> None:
        sink = self.node
        if sink is None:
            return
        if self.guarded:
            if settled:
                set_mute(sink, False)
                self._guarded = None
            return
        # Nothing else is meant to mute the output; a mute WirePlumber
        # restored or another client left is undone rather than read back.
        if mute_state(sink) is True:
            set_mute(sink, False)


class OutputCeiling:
    """The card's hardware volume, the amplifier's ceiling under every graph gain.

    Refreshed by each reconcile rather than read per query: it is set at boot,
    and between passes only a set-output-ceiling command or a hand at the mixer
    moves it. None until the first pass, and on a unit whose card cannot be
    read at all.

    The same control carries the DAC's own mute, and this class holds it shut
    for as long as the graph has no output sink. That is what keeps the card's
    first opening quiet: before WirePlumber makes a card's nodes it probes
    what the card can do, opening the playback side with no stream behind it
    and the capture side beside it, and on the DAC2 ADC Pro that takes the DAC
    out of standby, unmuted, with its transmitter idle while its clocks are
    rewritten twice - a loud pop from an amplifier nothing can mute, on every
    boot (traced on office-amp, 29 November 2026: 43 dB quieter with this
    switch off through the probe). hifiberry-init.sh shuts the switch before
    PipeWire starts; the sink only exists once the probe is over, and finding
    it is the word to open.
    """

    def __init__(self, config: OutputCeilingConfig) -> None:
        self.config = config
        self.volume: int | None = None
        self.open: bool | None = None

    @property
    def readable(self) -> bool:
        return self.config.readable

    def read(self) -> None:
        if not self.config.readable:
            return
        self.volume, self.open = amixer.playback(self.config.card, self.config.control)

    def gate(self, wanted: bool) -> None:
        """Open the DAC's own mute while there is a sink to play through, and
        shut it while there is none. Written only when the card reads
        otherwise, so a healthy pass costs nothing beyond the read."""
        if self.open is None or self.open == wanted:
            return
        amixer.set_playback_switch(self.config.card, self.config.control, wanted)
        self.open = wanted
        LOG.info("DAC %s", "opened" if wanted else "shut")

    def set(self, percent: int) -> None:
        """Move the ceiling, and read back what the card took."""
        amixer.set_playback_percent(self.config.card, self.config.control, percent)
        self.read()
