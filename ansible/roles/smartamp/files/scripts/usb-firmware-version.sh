#!/bin/sh
set -eu

# Prints the firmware version a ReSpeaker array declares in its USB device
# descriptor, as "major.minor.patch". Both arrays' XMOS firmware writes its
# version into bcdDevice with the minor and the patch in one hexadecimal digit
# each: 020a is 2.0.10 and 0211 is 2.1.1 on the XVF3800 (read beside
# "xvf_host VERSION" on office-amp), and Seeed's DFU guide shows a Lite on
# v2.0.5 as ver=0205. Reading sysfs needs no tool, no open handle on the
# device, and no turn on the control endpoint the controller is using.
#
# Usage: usb-firmware-version.sh <vendor id> <product id>, both as lsusb
# prints them. Exits 1 when no such device is on the bus, as on a sleeping amp
# whose USB power is cut.
VENDOR="${1:?usage: usb-firmware-version.sh <vendor id> <product id>}"
PRODUCT="${2:?usage: usb-firmware-version.sh <vendor id> <product id>}"

for device in /sys/bus/usb/devices/*; do
    [ -r "$device/idVendor" ] || continue
    [ "$(cat "$device/idVendor")" = "$VENDOR" ] || continue
    [ "$(cat "$device/idProduct")" = "$PRODUCT" ] || continue
    bcd="$(cat "$device/bcdDevice")"
    major="${bcd%??}"
    rest="${bcd#??}"
    minor="${rest%?}"
    patch="${rest#?}"
    printf '%d.%d.%d\n' "${major#0}" "$((0x$minor))" "$((0x$patch))"
    exit 0
done

echo "no USB device $VENDOR:$PRODUCT is attached" >&2
exit 1
