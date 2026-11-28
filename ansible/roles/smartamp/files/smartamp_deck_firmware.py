#!/usr/bin/env python3
"""Print the firmware version of the attached Stream Deck+.

Provisioning and smartamp-doctor compare the answer with
streamdeck_firmware_version in inventory. The deck is a hidraw device the
controller holds open, but a feature-report read is one self-contained
control transfer, so asking beside it disturbs nothing: no key, dial, or image
passes through this file descriptor. The USB descriptor's bcdDevice is no
substitute; it reads 0110 whatever the firmware is.

Exits 1 with a reason on stderr when no deck is attached or it does not answer
(a sleeping amp has cut its USB power).
"""

import fcntl
import glob
import os
import sys

# The kernel writes the HID id as bus:vendor:product, zero-padded to eight digits.
STREAM_DECK_PLUS = "0003:00000FD9:00000084"

# Feature report 5 is the firmware version on every second-generation deck:
# byte 1 is the payload length, and the ASCII version starts at byte 6 after a
# four-byte checksum. The same read @elgato-stream-deck/core makes.
FIRMWARE_REPORT = 5
REPORT_LENGTH = 32
VERSION_OFFSET = 6


def hidiocgfeature(length: int) -> int:
    """HIDIOCGFEATURE(len) from linux/hidraw.h: _IOC(READ | WRITE, 'H', 0x07, len)."""
    return (3 << 30) | (length << 16) | (ord("H") << 8) | 0x07


def find_deck() -> str | None:
    for uevent in sorted(glob.glob("/sys/class/hidraw/hidraw*/device/uevent")):
        with open(uevent, encoding="ascii", errors="replace") as handle:
            if STREAM_DECK_PLUS in handle.read().upper():
                return "/dev/" + uevent.split("/")[4]
    return None


def read_version(node: str) -> str:
    report = bytearray(REPORT_LENGTH)
    report[0] = FIRMWARE_REPORT
    descriptor = os.open(node, os.O_RDWR)
    try:
        fcntl.ioctl(descriptor, hidiocgfeature(len(report)), report)
    finally:
        os.close(descriptor)
    end = min(report[1] + 2, len(report))
    return bytes(report[VERSION_OFFSET:end]).decode("ascii", "replace").strip("\x00 ")


def main() -> int:
    node = find_deck()
    if node is None:
        print("no Stream Deck+ is attached", file=sys.stderr)
        return 1
    try:
        version = read_version(node)
    except OSError as error:
        print(f"the Stream Deck+ at {node} did not answer: {error}", file=sys.stderr)
        return 1
    if not version:
        print(f"the Stream Deck+ at {node} reported no firmware version", file=sys.stderr)
        return 1
    print(version)
    return 0


if __name__ == "__main__":
    sys.exit(main())
