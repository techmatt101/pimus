"""The reconcile loop: every input looked at together, on the same graph."""

from __future__ import annotations

import json
import logging
import selectors
import subprocess
import time
from pathlib import Path
from typing import Any, cast

from smartamp_audio import monitors, status
from smartamp_audio.graph import Graph
from .config import InputsConfig
from .inputs import create
from .manager_link import ManagerLink


LOG = logging.getLogger(__name__)

IO_ERRORS = (OSError, subprocess.SubprocessError, RuntimeError, ValueError)

# A host can start or stop streaming, and the manager can go idle, without an
# event this daemon sees; look at least this often regardless.
FALLBACK_SECONDS = 2.0
RETRY_SECONDS = 1.0
GRAPH_DEBOUNCE_SECONDS = 0.3
# The fallback look reads what it can without asking PipeWire - the manager's
# status file, the gadget's host, a loopback that died - and lists the graph
# only when the subscribe feed says it moved. This is how often it is listed
# anyway, in case that feed ever dropped a line.
RELIST_SECONDS = 60.0


class AudioInputs:
    def __init__(self, config: InputsConfig, status_path: Path) -> None:
        self.config = config
        self.status_path = status_path
        self.running = True
        self.graph = Graph()
        self.selector = selectors.DefaultSelector()
        self.inputs = {
            name: create(name, entry, self.graph) for name, entry in config.inputs.items()
        }
        # The manager holds every stream's level; this daemon only needs to
        # see streams and devices come and go, and the bus register move.
        self.graph_events = monitors.graph_events(
            self.selector, self._schedule_graph, self._graph_events_restarted,
            stream_changes=False,
        )
        self.monitors = [
            monitor
            for entry in self.inputs.values()
            for monitor in entry.watch(self.selector, self.schedule)
        ]
        self.manager = ManagerLink(config.audio_socket, self.selector, self.schedule)
        self._next_reconcile = 0.0
        # Whether the listings held from the last pass can still be trusted.
        self._graph_moved = True
        self._relist_at = 0.0

    def stop(self, *_: object) -> None:
        self.running = False

    def schedule(self) -> None:
        self._next_reconcile = 0.0

    def _schedule_graph(self) -> None:
        self._graph_moved = True
        self._next_reconcile = min(
            self._next_reconcile, time.monotonic() + GRAPH_DEBOUNCE_SECONDS
        )

    def _graph_events_restarted(self) -> None:
        # Events may have been missed while the feed was down.
        self._graph_moved = True
        self.schedule()

    def execute(self) -> int:
        try:
            self.status_path.unlink(missing_ok=True)
            while self.running:
                # Tick even without events to reap helpers and restart monitors.
                if time.monotonic() >= self._next_reconcile:
                    self.safe_reconcile()
                self.graph_events.tick()
                self.manager.tick()
                for monitor in self.monitors:
                    monitor.tick()
                timeout = max(0.0, min(1.0, self._next_reconcile - time.monotonic()))
                for key, _ in self.selector.select(timeout):
                    key.data()
            return 0
        finally:
            self._close()

    def state(self) -> dict[str, Any]:
        return {"inputs": {name: entry.status() for name, entry in self.inputs.items()}}

    def safe_reconcile(self) -> None:
        self._next_reconcile = time.monotonic() + FALLBACK_SECONDS
        try:
            self.reconcile()
            status.write(self.status_path, self.state())
        except IO_ERRORS:
            LOG.exception("Input reconciliation failed")
            for entry in self.inputs.values():
                entry.stop()
            self.status_path.unlink(missing_ok=True)
            self._graph_moved = True
            self._next_reconcile = time.monotonic() + RETRY_SECONDS

    def reconcile(self) -> None:
        self._refresh_graph()
        published, output, idle = self._manager_state()
        bus = self.graph.sink_named(self.config.sink_name) if published else None
        delay = FALLBACK_SECONDS
        for entry in self.inputs.values():
            entry.reconcile(bus, output and not idle)
            retry = entry.retry_seconds
            if retry is not None:
                delay = min(delay, retry)
        # Held as well for as long as the manager has no output: whatever an
        # input opens once one appears has then asked for the mute before
        # the manager's first pass over that output can lift it.
        self.manager.hold(
            not output or any(entry.holds_output for entry in self.inputs.values())
        )
        self._next_reconcile = time.monotonic() + delay

    def _refresh_graph(self) -> None:
        """Drop the listings only when they may be wrong. Most passes are the
        fallback look, and listing the graph for each one spawned a pactl a
        second on a machine whose audio threads those processes preempt. The
        graph is listed again when an event says it moved, while a loopback
        this daemon started is still on its way into it, and now and then
        regardless; whatever an input changes itself it invalidates itself."""
        now = time.monotonic()
        arriving = any(entry.retry_seconds is not None for entry in self.inputs.values())
        if not (self._graph_moved or arriving or now >= self._relist_at):
            return
        self._graph_moved = False
        self._relist_at = now + RELIST_SECONDS
        self.graph.invalidate()

    def _manager_state(self) -> tuple[bool, bool, bool]:
        """Whether the manager has published the bus, whether it has found
        its output, and whether it has let the graph go idle. Until a fresh
        manager has seeded the bus nothing may play into it; an idle bus is
        valid, and only the inputs that would hold a device clocked for
        nothing stay off it. They stay off a graph with no output too: at
        boot the manager publishes the buses a pass before the card appears,
        and a capture opened then is opened with no muted output in front of
        it (see manager_link.py)."""
        try:
            document = json.loads(self.config.audio_status.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return False, False, False
        if not isinstance(document, dict):
            return False, False, False
        status_document = cast(dict[str, Any], document)
        music_bus = status_document.get("music_bus")
        published = (
            isinstance(music_bus, dict)
            and cast(dict[str, Any], music_bus).get("sink") == self.config.sink_name
        )
        return (
            published,
            bool(status_document.get("sink")),
            bool(status_document.get("idle", False)),
        )

    def _close(self) -> None:
        for description, close in (
            *((f"Stopping {name} input", entry.stop) for name, entry in self.inputs.items()),
            ("Leaving the manager", self.manager.close),
            ("Stopping graph events", self.graph_events.stop),
            *(("Stopping monitor", monitor.stop) for monitor in self.monitors),
            ("Closing selector", self.selector.close),
            ("Withdrawing status", lambda: self.status_path.unlink(missing_ok=True)),
        ):
            try:
                close()
            except IO_ERRORS:
                LOG.exception("%s failed", description)
