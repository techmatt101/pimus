"""Which picture the panel shows next, and when.

An e-paper refresh takes the better part of a minute and wears the panel, so
pictures are not queued: there is one slot, and the newest picture takes it.
A picture identical to the one on the glass is dropped, and refreshes are kept
at least `min_refresh_seconds` apart, measured from the start of the last one.
A picture that arrives inside that gap waits for it rather than being refused,
because the sender (TRMNL HA) does not resend an unchanged picture for hours.

`step()` is the whole policy and runs on whichever thread calls it, so a test
drives it with its own clock; `run()` is the worker thread that calls it.
"""

from __future__ import annotations

import hashlib
import logging
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from smartamp_audio import status

from .panel import Panel


LOG = logging.getLogger(__name__)


@dataclass
class _Picture:
    png: bytes
    sha256: str


class Refresher:
    def __init__(
        self,
        panel: Panel,
        status_path: Path | None,
        min_refresh_seconds: float,
        clock: Callable[[], float] = time.monotonic,
        wall_clock: Callable[[], float] = time.time,
    ) -> None:
        self._panel = panel
        self._status_path = status_path
        self._min_refresh_seconds = min_refresh_seconds
        self._clock = clock
        self._wall_clock = wall_clock
        self._condition = threading.Condition()
        self._pending: _Picture | None = None
        # The picture on the glass, or being put there. Cleared by a failed
        # refresh, so the same picture sent again is tried again.
        self._shown: str | None = None
        self._last_start: float | None = None
        self._generation = 0
        self._stopping = False
        self._status: dict[str, Any] = {
            "state": "idle",
            "pending": False,
            "shown_sha256": None,
            "refreshes": 0,
            "last_refresh": None,
            "last_duration_seconds": None,
            "last_error": None,
            "last_error_at": None,
        }
        self._publish()

    def submit(self, png: bytes) -> str:
        """Take a picture; "queued" if it will be shown, "unchanged" if it is."""
        digest = hashlib.sha256(png).hexdigest()
        with self._condition:
            if digest == self._shown:
                # The newest picture wins, and it is already up: anything older
                # still waiting would replace it, so that goes too.
                self._pending = None
                self._status["pending"] = False
                self._publish()
                return "unchanged"
            self._pending = _Picture(png, digest)
            self._generation += 1
            self._status["pending"] = True
            self._publish()
            self._condition.notify_all()
            return "queued"

    def snapshot(self) -> dict[str, Any]:
        with self._condition:
            return dict(self._status)

    def step(self) -> float | None:
        """Show the waiting picture if it is due.

        Answers 0 after a refresh, the seconds until a waiting picture is due,
        or None when nothing is waiting.
        """
        with self._condition:
            picture = self._pending
            if picture is None:
                return None
            now = self._clock()
            if self._last_start is not None:
                remaining = self._last_start + self._min_refresh_seconds - now
                if remaining > 0:
                    self._status["state"] = "waiting"
                    self._publish()
                    return remaining
            self._pending = None
            self._shown = picture.sha256
            self._last_start = now
            self._status.update(state="refreshing", pending=False)
            self._publish()
        self._refresh(picture)
        return 0.0

    def run(self) -> None:
        while True:
            with self._condition:
                if self._stopping:
                    return
                generation = self._generation
            delay = self.step()
            if delay == 0.0:
                continue
            with self._condition:
                self._condition.wait_for(
                    lambda: self._stopping or self._generation != generation,
                    timeout=delay,
                )

    def stop(self) -> None:
        with self._condition:
            self._stopping = True
            self._condition.notify_all()

    def _refresh(self, picture: _Picture) -> None:
        started = self._clock()
        LOG.info("refreshing the panel with %s", picture.sha256[:12])
        try:
            self._panel.show(picture.png)
        except Exception as error:  # noqa: BLE001 - any driver failure is reported, not fatal
            LOG.exception("refresh failed")
            with self._condition:
                if self._shown == picture.sha256:
                    self._shown = None
                self._status.update(
                    state="idle",
                    last_error=f"{type(error).__name__}: {error}",
                    last_error_at=self._timestamp(),
                )
                self._publish()
            return
        duration = round(self._clock() - started, 1)
        LOG.info("refreshed in %.1fs", duration)
        with self._condition:
            self._status.update(
                state="idle",
                shown_sha256=picture.sha256,
                refreshes=int(self._status["refreshes"]) + 1,
                last_refresh=self._timestamp(),
                last_duration_seconds=duration,
            )
            self._publish()

    def _timestamp(self) -> str:
        return datetime.fromtimestamp(self._wall_clock(), timezone.utc).isoformat(
            timespec="seconds"
        )

    def _publish(self) -> None:
        if self._status_path is not None:
            status.write(self._status_path, self._status)
