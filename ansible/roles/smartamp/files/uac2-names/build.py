#!/usr/bin/env python3
"""Build usb_f_uac2 with its streaming interfaces named after the gadget.

The kernel's UAC2 gadget function hardcodes the names of its AudioStreaming
interfaces ("Playback Inactive" and friends) where configfs cannot reach them,
and macOS labels the whole audio device with the first of them. names.patch
gives those interfaces the function's configfs function_name instead, which
usb-audio-gadget.sh already sets to the product name. This builds the stock
function from upstream/ with that patch applied and installs it under the
kernel's updates/ directory, which modprobe searches before the kernel's own.

upstream/ is a copy of the Raspberry Pi kernel's sources for the function, and
its local headers describe structures the in-tree u_audio module owns, so a
copy that differs from what the running kernel was built from would build and
then corrupt memory. modpost hashes every module's sources into its
srcversion, so the build only goes ahead when upstream/ hashes to the stock
module's srcversion; for any other kernel it removes what it installed before
and the stock module loads again, with the stock names.

    build.py install KERNEL   build for KERNEL, or remove it where unsafe
    build.py remove           take the module out of every kernel

Prints one JSON object for Ansible: the state reached and whether anything
on disk changed.
"""

import hashlib
import json
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
UPSTREAM = HERE / "upstream"
PATCH = HERE / "names.patch"
KBUILD = HERE / "Kbuild"
MODULE = "usb_f_uac2"
MODULES_ROOT = Path("/lib/modules")
STOCK_DIR = Path("kernel/drivers/usb/gadget/function")
INSTALL_DIR = Path("updates/smartamp")

# The order modpost reads them in: the source, then the headers in the
# directory beside it in the order the compiler first opened them (f_uac2.c
# includes u_audio.h, which includes uac_common.h, then u_uac2.h).
SOURCES = ("f_uac2.c", "u_audio.h", "uac_common.h", "u_uac2.h")


def _modpost_md4(data: bytes) -> bytes:
    """MD4 as scripts/mod/sumversion.c computes it.

    That copy converts the message words with ntohl, so on a little-endian
    build host it hashes them big-endian while the length stays native: the
    result is not standard MD4, and every srcversion depends on the quirk.
    """

    def rol(value: int, shift: int) -> int:
        value &= 0xFFFFFFFF
        return ((value << shift) | (value >> (32 - shift))) & 0xFFFFFFFF

    bits = len(data) * 8
    message = data + b"\x80" + b"\x00" * ((55 - len(data)) % 64)
    a, b, c, d = 0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476
    for offset in range(0, len(message) + 8, 64):
        chunk = message[offset:offset + 64]
        if len(chunk) == 56:
            x = struct.unpack(">14I", chunk) + (bits & 0xFFFFFFFF, bits >> 32)
        else:
            x = struct.unpack(">16I", chunk)
        state = [a, b, c, d]
        rounds = (
            (lambda p, q, r: (p & q) | (~p & r), range(16), (3, 7, 11, 19), 0),
            (lambda p, q, r: (p & q) | (p & r) | (q & r),
             (0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15), (3, 5, 9, 13), 0x5A827999),
            (lambda p, q, r: p ^ q ^ r,
             (0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15), (3, 9, 11, 15), 0x6ED9EBA1),
        )
        for mix, order, shifts, constant in rounds:
            for step, word in enumerate(order):
                # The four registers rotate roles each step: a, d, c, b.
                target = (0, 3, 2, 1)[step % 4]
                p, q, r = (state[(target + 1) % 4], state[(target + 2) % 4], state[(target + 3) % 4])
                state[target] = rol(state[target] + mix(p, q, r) + x[word] + constant, shifts[step % 4])
        a, b, c, d = ((v + w) & 0xFFFFFFFF for v, w in zip(state, (a, b, c, d)))
    return struct.pack("<4I", a, b, c, d)


def _significant(text: bytes) -> bytes:
    """What sumversion.c hashes of a file: no whitespace, no block comments."""
    out = bytearray()
    i, n = 0, len(text)
    while i < n:
        ch = text[i]
        if ch == 0x5C and i + 1 < n and text[i + 1] == 0x0A:
            i += 2
        elif ch in b" \t\n\v\f\r":
            i += 1
        elif ch == 0x22:
            end = i + 1
            while end < n and not (text[end] == 0x22 and text[end - 1] != 0x5C):
                end += 1
            out += text[i:end + 1]
            i = end + 1
        elif ch == 0x2F and i + 1 < n and text[i + 1] == 0x2A:
            end = i + 2
            while end < n and not (text[end - 1] == 0x2A and text[end] == 0x2F):
                end += 1
            i = end + 1
        else:
            out.append(ch)
            i += 1
    return bytes(out)


def srcversion(paths: list[Path]) -> str:
    """The srcversion modpost would record for a module built from paths.

    modinfo prints 23 characters: modpost formats 32 into a 24-byte buffer.
    """
    digest = _modpost_md4(b"".join(_significant(path.read_bytes()) for path in paths))
    return digest.hex().upper()[:23]


def _modinfo_srcversion(path: Path) -> str:
    result = subprocess.run(
        ["/usr/sbin/modinfo", "-F", "srcversion", str(path)],
        capture_output=True, text=True, check=True,
    )
    return result.stdout.strip()


def _stock_module(kernel: str) -> Path | None:
    return next(iter(sorted((MODULES_ROOT / kernel / STOCK_DIR).glob(f"{MODULE}.ko*"))), None)


def _fingerprint(stock: str) -> str:
    # What an installed module was built from: the stock sources it matched,
    # and the change made to them.
    digest = hashlib.sha256(stock.encode())
    for path in (PATCH, KBUILD):
        digest.update(path.read_bytes())
    return digest.hexdigest()


def _remove(kernel_dir: Path) -> bool:
    target = kernel_dir / INSTALL_DIR
    if not target.exists():
        return False
    shutil.rmtree(target)
    # updates/ goes too only if this was all it held: another package's
    # module there stays where it is.
    try:
        target.parent.rmdir()
    except OSError:
        pass
    if (kernel_dir / "modules.dep").exists():
        subprocess.run(["/usr/sbin/depmod", "-a", kernel_dir.name], check=True)
    return True


def _build(kernel: str, destination: Path) -> None:
    with tempfile.TemporaryDirectory(prefix="smartamp-uac2-") as work:
        build = Path(work)
        for name in SOURCES:
            shutil.copy(UPSTREAM / name, build / name)
        shutil.copy(KBUILD, build / "Kbuild")
        # The patch names the file at its place in the kernel tree.
        subprocess.run(
            ["/usr/bin/patch", "--batch", "--forward", "--silent", "-p5", "-d", str(build), "-i", str(PATCH)],
            check=True,
        )
        subprocess.run(
            ["/usr/bin/make", "-s", "-C", str(MODULES_ROOT / kernel / "build"), f"M={build}", "modules"],
            check=True, stdout=subprocess.DEVNULL,
        )
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(build / f"{MODULE}.ko", destination)


def install(kernel: str) -> dict[str, object]:
    kernel_dir = MODULES_ROOT / kernel
    stock_path = _stock_module(kernel)
    stock = _modinfo_srcversion(stock_path) if stock_path else None
    sources = srcversion([UPSTREAM / name for name in SOURCES])
    report: dict[str, object] = {"kernel": kernel, "stock": stock, "sources": sources}

    if stock is None or stock != sources:
        return {**report, "state": "mismatch", "changed": _remove(kernel_dir)}

    module = kernel_dir / INSTALL_DIR / f"{MODULE}.ko"
    stamp = module.with_suffix(".fingerprint")
    fingerprint = _fingerprint(stock)
    if module.exists() and stamp.exists() and stamp.read_text().strip() == fingerprint:
        return {**report, "state": "current", "changed": False}

    _build(kernel, module)
    stamp.write_text(fingerprint + "\n")
    subprocess.run(["/usr/sbin/depmod", "-a", kernel], check=True)
    return {**report, "state": "installed", "changed": True}


def remove_everywhere() -> dict[str, object]:
    changed = False
    for kernel_dir in sorted(MODULES_ROOT.iterdir()):
        changed = _remove(kernel_dir) or changed
    return {"state": "removed", "changed": changed}


def main(argv: list[str]) -> int:
    if len(argv) == 3 and argv[1] == "install":
        result = install(argv[2])
    elif len(argv) == 2 and argv[1] == "remove":
        result = remove_everywhere()
    elif len(argv) >= 3 and argv[1] == "srcversion":
        print(srcversion([Path(path) for path in argv[2:]]))
        return 0
    else:
        print(__doc__, file=sys.stderr)
        return 2
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
