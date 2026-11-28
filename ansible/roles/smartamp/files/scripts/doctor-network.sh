#!/bin/sh
# The network half of smartamp-doctor, a plain file so shellcheck reads it.
#
# An amp whose link is poor looks like an amp whose audio is broken: Sendspin
# plays to the server's clock, and a few seconds without the network is a few
# seconds of silence. So this says what the amp is connected through, how
# strongly, and whether the access point has been dropping it.
#
# Everything here is a warning at worst. A weak or policed link is the room's
# and the router's, not a fault the amp can be failed for, and the doctor's
# exit status is kept for things that are absent or broken.
set -u

# iw lives in sbin, which a shell reached through sudo or Ansible may lack.
PATH="$PATH:/usr/sbin:/sbin"

# Below this the link still associates but retries enough to starve a stream.
# The office amp dropped audio at -79 to -82 dBm and was clean above -70.
WEAK_SIGNAL_DBM=-75
# An access point restarting or changing channel drops a client once or twice.
# More than that inside an hour is a pattern somebody should look at.
DROPS_PER_HOUR=3

pass() { printf 'PASS  %s\n' "$1"; }
warn() { printf 'WARN  %s\n' "$1"; }

DEVICE=$(ip -4 route show default 2>/dev/null | awk '
    { for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit } }
')
if [ -z "$DEVICE" ]; then
    warn 'No default route: the amp cannot reach Home Assistant or Music Assistant'
    exit 0
fi

# phy80211 is what cfg80211 gives every WiFi interface, whatever its driver.
if [ ! -e "/sys/class/net/$DEVICE/phy80211" ]; then
    pass "Wired connection on $DEVICE"
    exit 0
fi

if ! LINK=$(iw dev "$DEVICE" link 2>/dev/null) || ! printf '%s\n' "$LINK" | grep -q '^Connected'; then
    warn "WiFi on $DEVICE could not be read: iw is missing, or the link is down this instant"
    exit 0
fi
SSID=$(printf '%s\n' "$LINK" | sed -n 's/^[[:space:]]*SSID: //p')
FREQUENCY=$(printf '%s\n' "$LINK" | sed -n 's/^[[:space:]]*freq: \([0-9]*\).*/\1/p')
SIGNAL=$(printf '%s\n' "$LINK" | sed -n 's/^[[:space:]]*signal: \(-[0-9]*\) dBm.*/\1/p')
if [ "${FREQUENCY:-0}" -lt 3000 ]; then BAND='2.4 GHz'; else BAND='5 GHz'; fi
printf 'WiFi: %s on %s (%s MHz), %s dBm\n' "$SSID" "$BAND" "${FREQUENCY:-?}" "${SIGNAL:-?}"

if [ -z "$SIGNAL" ]; then
    warn 'WiFi signal level could not be read'
elif [ "$SIGNAL" -le "$WEAK_SIGNAL_DBM" ]; then
    warn "WiFi signal is $SIGNAL dBm, weak enough to drop audio: move the access point or the amp, or use a cable where the board has a socket"
else
    pass "WiFi signal is $SIGNAL dBm"
fi

# A drop the access point made carries no locally_generated=1; one the Pi made
# itself (a roam, a profile change, nmcli) does, and is not the router's doing.
# The epoch timestamps give the spacing: drops at an even interval are a policy
# on the router, where a marginal link drops at random.
DROPS=$(journalctl -b --no-pager -o short-unix -u wpa_supplicant 2>/dev/null \
    | grep 'CTRL-EVENT-DISCONNECTED' | grep -v 'locally_generated=1')
SINCE_BOOT=$(printf '%s' "$DROPS" | grep -c . || true)
SUMMARY=$(printf '%s\n' "$DROPS" | awk -v since="$(($(date +%s) - 3600))" '
    $1 + 0 >= since {
        count++
        if (!first) first = $1
        last = $1
        if (match($0, /reason=[0-9]+/)) reasons[substr($0, RSTART + 7, RLENGTH - 7)]++
    }
    END {
        for (reason in reasons) list = list (list ? ", " : "") "reason " reason " x" reasons[reason]
        every = count > 1 ? int((last - first) / (count - 1) + 0.5) : 0
        printf "%d|%s|%d|%d\n", count, list, every, last
    }
')
RECENT=${SUMMARY%%|*}
REST=${SUMMARY#*|}
REASONS=${REST%%|*}
REST=${REST#*|}
EVERY=${REST%%|*}
LAST=${REST#*|}

if [ "$RECENT" -ge "$DROPS_PER_HOUR" ]; then
    # The hour is a window, so say when it last happened: a fault put right
    # forty minutes ago is still counted here, and should not read as current.
    warn "The access point dropped this amp $RECENT times in the last hour ($REASONS), about every ${EVERY}s and last at $(date -d "@$LAST" '+%H:%M'): a router policy or a weak link, heard as music stopping and starting (docs/troubleshooting.md, \"Music stops and starts every minute or two\")"
else
    pass "The access point dropped this amp $RECENT times in the last hour, $SINCE_BOOT since boot"
fi
