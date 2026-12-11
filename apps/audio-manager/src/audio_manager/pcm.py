"""Reducing captured PCM to a level.

Both captures this daemon runs (the voice bus's monitor, for the ring, and the
room, for the assistant's boost) want one number per block and nothing else of
the samples, so the arithmetic is here once.
"""

from __future__ import annotations

import array
import math
import sys


FULL_SCALE = 32768.0

# Digital silence rather than a quiet room: a source with nothing behind it
# reads exactly zero, and its level is not a level at all.
SILENCE = 1e-6


def rms_decibels(block: bytes) -> float | None:
    """The RMS level of little-endian 16-bit mono samples in dBFS, or None
    for a block that is empty or silent."""
    samples = array.array("h")
    samples.frombytes(block[: len(block) - len(block) % 2])
    if not samples:
        return None
    # array uses the machine's byte order, which is the capture's on every board
    # this runs on; the swap is what keeps that an assumption and not a bug.
    if sys.byteorder == "big":
        samples.byteswap()
    mean_square = sum(sample * sample for sample in samples) / len(samples)
    amplitude = math.sqrt(mean_square) / FULL_SCALE
    if amplitude <= SILENCE:
        return None
    return 20 * math.log10(amplitude)
