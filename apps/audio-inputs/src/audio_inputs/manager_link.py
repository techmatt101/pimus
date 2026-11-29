"""The inputs' one word to the audio manager: keep the output shut, or open it.

Opening a capture device can disturb what the output is playing. On a
HiFiBerry with an ADC the kernel reconfigures the DAC's clocks whenever the
capture side is opened, which is a pop on the speakers if music is playing
and nothing at all if the output is muted. The manager already mutes the
output while it rebuilds after a quiet spell or a start; this link lets an
input that is still on its way up ask it to stay muted until the device is
running.

The hold is a lease on the manager's control socket, held against this
connection: if this daemon dies the kernel closes the socket and the manager
lets go at once. The manager bounds it as well, so a device that never starts
delays a wake and does not silence the amp. Everything the manager broadcasts
comes back down the same socket, which is how this daemon hears that the
graph woke without waiting for its next look. Most of what it broadcasts is
not for this daemon, though: a level moving on every detent of the dial is
not a reason to look at anything, and a look can cost processes (the USB
input asks ALSA whether its host is streaming). Only the graph going idle or
waking, or the bus or the output changing, is passed on.
"""

from __future__ import annotations

import json
import logging
import selectors
import socket
import time
from pathlib import Path
from typing import Any, Callable, cast


LOG = logging.getLogger(__name__)

RECONNECT_SECONDS = 1.0

# The manager's state is a line of about a kilobyte; one that grows past this
# without a newline is not the manager.
MAX_BUFFER_BYTES = 256 * 1024


class ManagerLink:
    def __init__(
        self,
        path: Path,
        selector: selectors.BaseSelector,
        on_event: Callable[[], None],
    ) -> None:
        self._path = path
        self._selector = selector
        self._on_event = on_event
        self._socket: socket.socket | None = None
        self._holding: bool | None = None
        self._retry_at = 0.0
        self._buffer = b""
        # What the last state line said that this daemon acts on.
        self._seen: tuple[object, ...] | None = None

    def hold(self, active: bool) -> None:
        """Say whether the output should stay shut. Sent when it changes, and
        again on every new connection, since the lease dies with the old one
        and the manager counts any answer as this daemon being there."""
        changed = active != self._holding
        self._holding = active
        if changed and self._socket is not None:
            LOG.info("%s the output", "Holding" if active else "Releasing")
            self._send(active)

    def tick(self) -> None:
        if self._socket is not None or time.monotonic() < self._retry_at:
            return
        self._retry_at = time.monotonic() + RECONNECT_SECONDS
        connection = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            connection.connect(str(self._path))
        except OSError:
            connection.close()
            return
        connection.setblocking(False)
        self._socket = connection
        self._selector.register(connection, selectors.EVENT_READ, self._read)
        if self._holding is not None:
            self._send(self._holding)
        # Whatever was missed while there was no connection.
        self._on_event()

    def close(self) -> None:
        connection = self._socket
        self._socket = None
        self._buffer = b""
        self._seen = None
        if connection is None:
            return
        try:
            self._selector.unregister(connection)
        except (KeyError, ValueError):
            pass
        connection.close()

    def _send(self, active: bool) -> None:
        if self._socket is None:
            return
        message = json.dumps({"command": "set-output-hold", "active": active})
        try:
            self._socket.sendall(message.encode("utf-8") + b"\n")
        except OSError:
            self.close()

    def _read(self) -> None:
        if self._socket is None:
            return
        try:
            data = self._socket.recv(65536)
        except BlockingIOError:
            return
        except OSError:
            data = b""
        self._buffer += data
        if not data or len(self._buffer) > MAX_BUFFER_BYTES:
            # The manager went away, and the lease with it; the next
            # connection states it again.
            self.close()
            return
        *lines, self._buffer = self._buffer.split(b"\n")
        seen = self._seen
        for line in lines:
            seen = _acted_on(line) or seen
        if seen != self._seen:
            self._seen = seen
            # What the manager says is read from its status file, which it
            # writes before it broadcasts; this only says now is the time.
            self._on_event()


def _acted_on(line: bytes) -> tuple[object, ...] | None:
    """The part of a state line this daemon acts on: whether the graph is
    idle, which bus is published, and which output it plays through. None
    for any other line."""
    try:
        event: object = json.loads(line)
    except ValueError:
        return None
    if not isinstance(event, dict):
        return None
    document = cast(dict[str, Any], event)
    if document.get("event") != "state":
        return None
    bus: object = document.get("music_bus")
    sink: object = cast(dict[str, Any], bus).get("sink") if isinstance(bus, dict) else None
    return document.get("idle"), sink, document.get("sink")
