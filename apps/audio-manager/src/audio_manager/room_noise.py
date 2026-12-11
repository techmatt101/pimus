"""Hearing how loud the room is, so the assistant can speak up over it.

A kitchen with the extractor on and a pan frying needs the assistant louder
than the same kitchen at breakfast, and nobody wants to turn it up and down by
hand. The source the assistant already records is read a second time here and
reduced to one level per block; the reading is the median of the last half
minute or so of those, which a shout or a dropped pan does not move and a
running fan does. From the reading comes a boost, a share of the voice level
the voice bus adds to itself.

The amp must never hear itself. A block only counts while nothing is playing
and no voice session is open, and for a few seconds after, so music, a reply,
or a timer leaves the reading where it was; the daemon is what says so, since
it is the one that knows what is playing.

This is the daemon's second microphone-side job, beside the echo reference,
and as narrow: it is told a source name and meters it. It builds no capture
path, picks no channel, and knows no device. It only works on a source whose
gain is fixed. The XVF3800's ASR output is; a ReSpeaker Lite levels its own
output, so the same room reads ten decibels apart from one take to the next,
and preflight refuses the feature there.
"""

from __future__ import annotations

import logging
import os
import selectors
import statistics
import subprocess
import time
from collections import deque
from typing import Callable

from . import pcm
from .config import RoomNoiseConfig
from .system import parec


LOG = logging.getLogger(__name__)

# A level, not a waveform: the lowest rate the graph will resample to carries
# everything a fan or a frying pan has to say about how loud it is.
SAMPLE_RATE = 8000
# Long blocks are few wakes. Nothing here has to follow a syllable.
BLOCK_MILLISECONDS = 500
BLOCK_SAMPLES = SAMPLE_RATE * BLOCK_MILLISECONDS // 1000
BLOCK_BYTES = BLOCK_SAMPLES * 2

CLIENT_NAME = "smartamp-room-noise"

RETRY_SECONDS = 5.0

# A stream is on the graph before this daemon's next pass has seen it, so a
# block is only counted once this many later ones have arrived with the amp
# still silent. Without it the first second of a song is in the reading.
HELD_BLOCKS = 2

# The room rings on after the speakers stop, and an echo canceller that has
# just lost its reference takes a moment to settle.
HANGOVER_SECONDS = 3.0

# A reading from a handful of blocks is a guess; until this share of the
# window has been heard there is none, and nothing is added.
MINIMUM_FILL = 0.25

# The reading moves a whole decibel at a time and only once the median has
# left the last one by that much, so a room sitting between two values does
# not flick the level back and forth.
LEVEL_STEP_DECIBELS = 1.0

# The boost moves in steps this size. Every move is a write to the voice
# bridge, and no one hears the difference a point makes.
BOOST_STEP = 5


def boost_for(level: float | None, config: RoomNoiseConfig, strength: int) -> int:
    """The percent a reading adds to the voice level: nothing at the quiet
    level, all of `strength` at the loud one, and a straight line between."""
    if level is None or strength <= 0:
        return 0
    span = config.loud_db - config.quiet_db
    share = (level - config.quiet_db) / span
    if share >= 1:
        # All of it, whether or not that is a whole step.
        return strength
    return min(strength, BOOST_STEP * round(strength * max(0.0, share) / BOOST_STEP))


class RoomNoise:
    """The room's level, read while the amp is silent, and the boost it earns."""

    def __init__(
        self,
        config: RoomNoiseConfig,
        selector: selectors.BaseSelector,
        strength: int,
        *,
        capture: Callable[[str], subprocess.Popen[bytes]] | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.config = config
        # What a loud room adds, as a percent of the voice level: inventory's
        # answer until the control socket moves it. 0 adds nothing and still
        # reads the room.
        self.strength = strength
        self._selector = selector
        self._capture: Callable[[str], subprocess.Popen[bytes]] = capture or (
            lambda source: parec.capture_mono(
                source,
                rate=SAMPLE_RATE,
                latency_ms=BLOCK_MILLISECONDS,
                client_name=CLIENT_NAME,
            )
        )
        self._clock = clock
        self._process: subprocess.Popen[bytes] | None = None
        self._buffer = b""
        self._present = False
        self._retry_at = 0.0
        size = max(1, round(config.window_seconds * 1000 / BLOCK_MILLISECONDS))
        self._window: deque[float] = deque(maxlen=size)
        self._minimum = max(1, round(size * MINIMUM_FILL))
        self._held: deque[float] = deque()
        # When blocks start counting again, or None while the amp is playing.
        self._listening_from: float | None = None
        self._level: int | None = None

    @property
    def enabled(self) -> bool:
        return self.config.enabled

    @property
    def running(self) -> bool:
        return self._process is not None

    @property
    def level(self) -> int | None:
        """The room's level in dBFS, or None until enough of it has been heard."""
        return self._level

    @property
    def boost(self) -> int:
        return boost_for(self._level, self.config, self.strength)

    def status(self) -> dict[str, object]:
        return {
            "available": self.running,
            "level": self._level,
            "strength": self.strength,
        }

    def set_present(self, present: bool) -> None:
        """Whether the last pass found the source, so a capture is only
        started on one that exists."""
        self._present = present

    def listen(self, silent: bool) -> None:
        """Says whether the amp is silent. Blocks count only while it is,
        and what was heard just before it stopped being so is dropped."""
        if not silent:
            self._listening_from = None
            self._held.clear()
        elif self._listening_from is None:
            self._listening_from = self._clock() + HANGOVER_SECONDS

    def deadline(self) -> float | None:
        """When tick() must next run, so the daemon can sleep until then."""
        if not self.enabled or self.running or not self._present:
            return None
        return self._retry_at

    def tick(self) -> None:
        """Starts the capture once its source exists, and reaps one that died."""
        if not self.enabled:
            return
        if self._process is not None and self._process.poll() is not None:
            LOG.info("Room noise capture exited")
            self._stop()
        if not self.running and self._present and self._clock() >= self._retry_at:
            self._start()

    def close(self) -> None:
        self._present = False
        self._stop()

    def _start(self) -> None:
        try:
            self._process = self._capture(self.config.source)
        except OSError as error:
            LOG.warning("Room noise capture failed to start: %s", error)
            self._process = None
            self._retry_at = self._clock() + RETRY_SECONDS
            return
        stdout = self._process.stdout
        if stdout is None:
            self._stop()
            return
        os.set_blocking(stdout.fileno(), False)
        self._buffer = b""
        self._held.clear()
        self._selector.register(stdout, selectors.EVENT_READ, self._read)
        LOG.info("Reading the room's level from %s", self.config.source)

    def _stop(self) -> None:
        running = self._process
        self._process = None
        self._buffer = b""
        self._held.clear()
        self._retry_at = self._clock() + RETRY_SECONDS
        if running is None:
            return
        if running.stdout is not None:
            try:
                self._selector.unregister(running.stdout)
            except (KeyError, ValueError):
                pass
            running.stdout.close()
        running.terminate()
        try:
            running.wait(timeout=1)
        except subprocess.TimeoutExpired:
            running.kill()

    def _read(self) -> None:
        running = self._process
        if running is None or running.stdout is None:
            return
        try:
            data = os.read(running.stdout.fileno(), BLOCK_BYTES * 4)
        except (BlockingIOError, OSError):
            return
        if not data:
            self._stop()
            return
        self._buffer += data
        while len(self._buffer) >= BLOCK_BYTES:
            block, self._buffer = self._buffer[:BLOCK_BYTES], self._buffer[BLOCK_BYTES:]
            self._hear(pcm.rms_decibels(block))

    def _hear(self, decibels: float | None) -> None:
        listening = (
            self._listening_from is not None and self._clock() >= self._listening_from
        )
        # A source with nothing behind it (an array without power) reads
        # digital silence, which is no room at all.
        if not listening or decibels is None:
            return
        self._held.append(decibels)
        while len(self._held) > HELD_BLOCKS:
            self._count(self._held.popleft())

    def _count(self, decibels: float) -> None:
        self._window.append(decibels)
        if len(self._window) < self._minimum:
            return
        median = statistics.median(self._window)
        if self._level is None or abs(median - self._level) >= LEVEL_STEP_DECIBELS:
            self._level = round(median)
