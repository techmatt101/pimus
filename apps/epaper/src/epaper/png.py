"""Reading a PNG's size from its header, without decoding it.

The server answers the sender while the request is still open, and a wrong
size is a configuration mistake the sender should hear about as a 400. Reading
the IHDR chunk is enough for that, keeps Pillow off the request path, and lets
the server and its tests run on a machine without Pillow.
"""

from __future__ import annotations

import struct


SIGNATURE = b"\x89PNG\r\n\x1a\n"


def size(data: bytes) -> tuple[int, int] | None:
    """The width and height a PNG declares, or None for anything else."""
    # Signature, then the IHDR chunk: length, type, width, height.
    if len(data) < 24 or not data.startswith(SIGNATURE) or data[12:16] != b"IHDR":
        return None
    width, height = struct.unpack(">II", data[16:24])
    if width == 0 or height == 0:
        return None
    return (width, height)
