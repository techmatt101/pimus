"""Moving a playing stream's gain without a step, by PipeWire's own ramp.

A volume written with pactl lands whole on a quantum boundary: the waveform
steps to its new size mid-cycle, and a 5% detent on the dial is a 4 to 6 dB
step, which on loud music is a tick from the speakers. PipeWire can ramp a
volume sample by sample instead, but only a stream's master volume, and the
level this daemon holds and reads back is the per-channel volume pactl shows.
A stream plays the product of the two, so a move is made in two writes that
leave the master where it rests, at 1:

  1. the per-channel volume goes to the new level and the master to
     old/new in one object, so the product, and the sound, has not moved;
  2. the master ramps back to 1, and the sound arrives at the new level.

Two processes where a plain write is one is the price, and the caller pays it
only for a move that stands on its own (see SPIN_SECONDS in buses/bus.py): a
dial being spun is written whole, as fast as it ever was.

Everything here was measured on PipeWire 1.4.2 with a tone through a pair of
null sinks (November 2026), and each rule below is something that went wrong:

  - A write to the master while a ramp is running is lost. PipeWire logs
    "volume ramp sequence is being applied try again", reports the lost value
    as the stream's volume, and finishes the old ramp. So no ramp is started
    while one may be running, and the only ramp ever left running is one that
    ends at 1: whatever overlaps it costs smoothness, never the level.
  - The master is clamped at 10 (channelmix.max-volume), so a move down by
    more than that, or to nothing at all, cannot start from old/new. It ramps
    the master down first, waits the ramp out, and then swaps the pair.
  - A ramp stops one step short of its target and stays there. With steps
    this small the shortfall is under 0.05 dB, and the next write sets the
    master outright.
"""

from __future__ import annotations

import time

from smartamp_audio import volume
from .system import pw_cli


# 30 ms at the graph's fixed 48 kHz: long enough that a 6 dB move has no edge
# to hear, short enough to be over before the next detent's command arrives.
RAMP_SAMPLES = 1440
STEP_SAMPLES = 8

# How long after a ramp is written it can be taken to have finished: the ramp
# itself, the quantum it waits for to start (up to 43 ms at PipeWire's largest),
# and the time the write takes to reach the stream.
SETTLE_SECONDS = 0.1

# The most the master is ever asked to be, under PipeWire's clamp of 10.
MASTER_CEILING = 8.0


class Glide:
    """One stream's ramped moves, and when the last one will have finished."""

    def __init__(self) -> None:
        self._ramping_until = 0.0

    def move(self, node: int, channels: int, start: int, target: int) -> None:
        """Take the stream from one percent to another. Raises if a write
        fails, and the master may then be anywhere: the caller owns putting
        it back."""
        before, after = volume.gain(start), volume.gain(target)
        time.sleep(max(0.0, self._ramping_until - time.monotonic()))
        if after > 0 and before / after <= MASTER_CEILING:
            pw_cli.set_gain(node, channels, after, before / after)
            pw_cli.ramp_master(node, 1.0, RAMP_SAMPLES, STEP_SAMPLES)
            self._ramping_until = time.monotonic() + SETTLE_SECONDS
            return
        pw_cli.ramp_master(node, after / before, RAMP_SAMPLES, STEP_SAMPLES)
        time.sleep(SETTLE_SECONDS)
        pw_cli.set_gain(node, channels, after, 1.0)
