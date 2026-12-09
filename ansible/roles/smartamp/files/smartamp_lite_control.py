#!/usr/bin/env python3
"""Read the ReSpeaker Lite's echo canceller over USB, for smartamp-doctor.

Seeed's USB firmware for the Lite has no host control at all. The custom
firmware (3.0.0 and later, docs/respeaker-lite.md) answers vendor control
requests in the XVF3800's framing: bmRequestType 0xC0 to read, bRequest 0,
wIndex the resource, wValue the command with 0x80 added, and a reply that
starts with a status byte. xvf_host cannot speak to it - it looks for the
XVF3800's USB ids and command table - so this is the Lite's reader.

It only reads. Standard library alone: the transfer is one ioctl on the
device's usbfs node, which needs root or the udev rule the controller's LED
uses, and takes no interface from the sound driver.

    smartamp_lite_control.py              every readout, one per line
    smartamp_lite_control.py AEC_ERLE_DB  the named ones

Each line is "NAME value ...". Exit status 0 when the board answered, 3 when
it is on the bus but refuses the request (Seeed's firmware, or a development
build in its first 20 s), 1 when it is not on the bus or the transfer failed.
"""

from __future__ import annotations

import ctypes
import errno
import fcntl
import struct
import sys
import time
from pathlib import Path

VENDOR_ID = "2886"
PRODUCT_ID = "0019"

# name: (resource, command, struct format). The numbers are the firmware's
# README table; where a command means what it does on the XVF3800 it has the
# XVF3800's numbers, and the Lite's own are on resource 100.
COMMANDS: dict[str, tuple[int, int, str]] = {
    "VERSION": (48, 0, "<3B"),
    "AUDIO_MGR_SYS_DELAY": (35, 26, "<i"),
    "AEC_DELAY_MODE": (100, 0, "<B"),
    "AEC_DELAY_STATE": (100, 2, "<6i"),
    "OUTPUT_CH1_SOURCE": (100, 3, "<B"),
    "AEC_AECCONVERGED": (33, 3, "<i"),
    "AEC_ERLE_DB": (100, 4, "<f"),
    "AEC_LEVELS_DBFS": (100, 5, "<2f"),
    "PP_AGCONOFF": (17, 10, "<i"),
    "PP_AGCMAXGAIN": (17, 11, "<f"),
    "PP_AGCGAIN": (17, 13, "<f"),
    "MUTE_STATE": (100, 6, "<B"),
    "AEC_STATUS": (100, 7, "<3B"),
    "OUTPUT_CH0_SOURCE": (100, 8, "<B"),
}

READ_REQUEST = 0xC0
READ_BIT = 0x80
STATUS_OK = 0
# The canceller runs on the chip's other tile, which answers "ask again" for
# a moment after start-up.
STATUS_RETRY = 64
RETRY_SECONDS = 0.01
RETRIES = 100
TIMEOUT_MILLISECONDS = 1000

# struct usbdevfs_ctrltransfer, and USBDEVFS_CONTROL = _IOWR('U', 0, it).
TRANSFER = "BBHHHIP"
USBDEVFS_CONTROL = (3 << 30) | (struct.calcsize(TRANSFER) << 16) | (ord("U") << 8)


class Refused(Exception):
    """The board is there and will not answer: no host control on it now."""


def device_node() -> Path | None:
    for device in sorted(Path("/sys/bus/usb/devices").glob("*")):
        try:
            if ((device / "idVendor").read_text().strip() != VENDOR_ID
                    or (device / "idProduct").read_text().strip() != PRODUCT_ID):
                continue
            bus = int((device / "busnum").read_text())
            number = int((device / "devnum").read_text())
        except (OSError, ValueError):
            continue
        return Path(f"/dev/bus/usb/{bus:03d}/{number:03d}")
    return None


def control_read(handle: int, resource: int, command: int, length: int) -> bytes:
    buffer = ctypes.create_string_buffer(length)
    request = bytearray(struct.pack(TRANSFER, READ_REQUEST, 0, READ_BIT | command, resource, length,
                                    TIMEOUT_MILLISECONDS, ctypes.addressof(buffer)))
    try:
        got = fcntl.ioctl(handle, USBDEVFS_CONTROL, request)
    except OSError as error:
        if error.errno == errno.EPIPE:
            raise Refused("the board refused the request") from error
        raise
    return buffer.raw[:got]


def read(handle: int, name: str) -> tuple[float, ...] | None:
    """The values of one readout; None for a command this firmware lacks."""
    resource, command, layout = COMMANDS[name]
    length = 1 + struct.calcsize(layout)
    reply = b""
    for _ in range(RETRIES):
        reply = control_read(handle, resource, command, length)
        if reply and reply[0] != STATUS_RETRY:
            break
        time.sleep(RETRY_SECONDS)
    if len(reply) != length or reply[0] != STATUS_OK:
        return None
    return struct.unpack(layout, reply[1:])


def render(value: float) -> str:
    return f"{value:.2f}" if isinstance(value, float) else str(value)


def main(arguments: list[str]) -> int:
    names = arguments or list(COMMANDS)
    unknown = [name for name in names if name not in COMMANDS]
    if unknown:
        print(f"unknown readout: {' '.join(unknown)}", file=sys.stderr)
        return 2
    node = device_node()
    if node is None:
        print(f"no USB device {VENDOR_ID}:{PRODUCT_ID} is attached", file=sys.stderr)
        return 1
    try:
        with node.open("r+b", buffering=0) as device:
            for name in names:
                values = read(device.fileno(), name)
                if values is not None:
                    print(name, *(render(value) for value in values))
    except Refused:
        print("the ReSpeaker Lite has no host control: Seeed's firmware, or a build still starting", file=sys.stderr)
        return 3
    except OSError as error:
        print(f"could not read the ReSpeaker Lite: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
