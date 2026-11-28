"""A capture device bridged into the bus whenever the graph is awake: aux."""

from __future__ import annotations

from typing import Any

from smartamp_audio.graph import Node
from .input import Input


class CaptureInput(Input):
    """An analogue input has no stream to watch and nothing to gate on, so
    its loopback runs for as long as the manager keeps the graph up: it is
    kept connected while off, because reconnecting a DC offset can click,
    and the manager holds it silent instead. While the graph is idle the
    loopback is dropped, or it would keep the card clocked for nothing."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self._present = False
        self._capturing = False

    def reconcile(self, bus: Node | None, awake: bool) -> None:
        source = self._find_device(activate=awake)
        self._play(source, bus, wanted=awake)
        self._present = source is not None
        # The loopback's stream reaches the graph before PipeWire has opened
        # the device under it; the device is open once its node is running.
        self._capturing = source is not None and source.get("state") == "RUNNING"

    @property
    def started(self) -> bool:
        return self._loopback.ready and self._capturing

    @property
    def holds_output(self) -> bool:
        # The card this captures from is the one the output plays through,
        # and opening its capture side makes the kernel reconfigure the DAC's
        # clocks (see manager_link.py). Held for as long as the device is
        # there and not running, which includes the whole of an idle spell:
        # the hold has to be in place before the manager starts to wake.
        return self._present and not self.started
