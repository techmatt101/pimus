"""The music bus sink's own volume and mute, as the music level's public face.

The level itself is a gain on the bus's bridge, exactly as every other level
here is. This is a control surface beside it: an ordinary PipeWire sink volume
that anything able to drive one can read, write, and subscribe to. A player
that watches its own output device therefore moves the music level by moving
it, and is told by the same event when the dial or a USB host moved it instead
— which is what keeps one room at one loudness without this daemon knowing
which players exist.

It is deliberately not the gain. The bus is created with
`monitor.channel-volumes` off, so the sink's volume never reaches the monitor
the bridge carries; if that ever stopped holding, the result would be a room
that plays quieter than asked for, never louder. The voice bus is a sink of its
own and is not mirrored here, so the assistant keeps its level whatever a music
player does with this one.
"""

from __future__ import annotations

import logging

from smartamp_audio import graph, volume
from smartamp_audio.graph import Graph, Node
from smartamp_audio import pactl


LOG = logging.getLogger(__name__)

VolumeState = tuple[int, bool]


class MusicVolumeSync:
    """Whichever side moved since the last agreement wins, the register on a tie.

    Two sides hold one level; a remembered agreement says which side moved. The amp seeds the register at first sight, so a player reading it
    before anyone has touched it sees the real level.
    """

    def __init__(self) -> None:
        # The last (register, amp) states the two sides agreed on, each as read
        # from its own side.
        self._agreed: tuple[VolumeState, VolumeState] | None = None
        self._identity: tuple[object, ...] | None = None

    def forget(self) -> None:
        """Drop the agreement so the amp's level seeds the register again."""
        self._agreed = None
        self._identity = None

    def sync(self, sink: Node | None, amp: VolumeState, view: Graph) -> VolumeState:
        if sink is None:
            self.forget()
            return amp
        identity = (sink["name"], sink.get("index"))
        if identity != self._identity:
            self.forget()
            self._identity = identity
        register = graph.volume_state(sink)
        if register is None:
            return amp
        if self._agreed is not None and register != self._agreed[0]:
            return self._follow_register(register)
        if self._agreed is None or amp != self._agreed[1]:
            self._write(sink, register, amp, view)
        return amp

    def _follow_register(self, register: VolumeState) -> VolumeState:
        amp = (volume.clamp(register[0]), register[1])
        self._agreed = (register, amp)
        LOG.info(
            "Music volume set to %d%%%s on the bus",
            amp[0],
            " muted" if amp[1] else "",
        )
        return amp

    def _write(
        self, sink: Node, register: VolumeState, amp: VolumeState, view: Graph
    ) -> None:
        """Bring the register to the amp's level, writing only the half that
        differs. A dial detent moves the volume and never the mute, and each
        write is a process spawned on the path the dial waits for."""
        name = str(sink["name"])
        moved = not graph.volume_is(sink, amp[0])
        muted = register[1] != amp[1]
        if not (moved or muted):
            self._agreed = (register, amp)
            return
        if moved:
            pactl.set_sink_volume(name, amp[0])
        if muted:
            pactl.set_sink_mute(name, amp[1])
        # Whoever reads the bus next must see what was just written: a command
        # is handed the listing the last pass left, and one that read the old
        # mute there would skip the write that undoes it.
        view.invalidate("sinks")
        if not moved:
            # A mute lands as asked, so there is nothing to read back.
            self._agreed = ((register[0], amp[1]), amp)
            return
        # Read the register back rather than assuming the write landed exactly:
        # a sink can quantise, and an agreement remembered as what was asked for
        # would then read as a fresh change on the very next pass.
        written = view.sink_named(name)
        self._agreed = (
            (graph.volume_state(written) if written is not None else None) or amp,
            amp,
        )
