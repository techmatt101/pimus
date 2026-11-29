#!/bin/sh
set -eu

# Sendspin and Linux Voice Assistant each read this machine's address once, as
# they start, and advertise what they found for as long as they run. Started
# before DHCP has answered, Sendspin advertises itself at 127.0.0.1, which
# Music Assistant can never reach, and the voice assistant names itself
# lva-000000000000 with a MAC of zeros, which Home Assistant then adopts as a
# device that will not be there after the next restart (bedroom-amp, November
# 2026, on a boot where the lease took two minutes).
#
# network-online.target is not enough to prevent that: NetworkManager's wait
# gives up after a minute and the units ordered behind it start anyway. So
# each unit waits here for a routable IPv4 address of its own, and fails
# rather than start without one; systemd's restart then waits again.
timeout_seconds="${1:?timeout in seconds is required}"
elapsed=0

while [ "$elapsed" -lt "$timeout_seconds" ]; do
  if ip -4 -o addr show scope global 2>/dev/null | grep -q .; then
    exit 0
  fi

  sleep 1
  elapsed=$((elapsed + 1))
done

echo "No IPv4 address within ${timeout_seconds}s" >&2
exit 1
