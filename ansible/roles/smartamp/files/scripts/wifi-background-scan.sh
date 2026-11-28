#!/bin/sh
# Stops NetworkManager's background scan on a WiFi link. A plain file, so
# make test lints it.
#
# NetworkManager hands wpa_supplicant a roaming rule with every connection,
# "simple:30:-70:86400": while the signal is below -70 dBm, leave the channel
# every 30 seconds and scan every other one for a stronger access point with
# the same name. A scan is about four seconds off the channel (24 channels on
# a Pi 4) and Sendspin holds about 0.7 seconds of music, so an amp on a weak
# link stutters on a 34-second grid, for a roam that cannot happen in a house
# with one access point (measured on office-amp at -82 dBm, November 2026).
#
# NetworkManager has no setting for the rule. The one thing that makes it
# leave the rule out, pinning the profile to an access point's address,
# strands the amp the day that access point is replaced. So this clears the
# rule in the running wpa_supplicant instead. The rule belongs to the network
# block NetworkManager adds for each activation, so it is cleared once per
# activation: NetworkManager's dispatcher runs this as "<interface> up" each
# time a connection comes up, and provisioning runs it with no arguments for
# the connection that is already up. A reconnect wpa_supplicant makes on its
# own keeps the block, and so keeps the rule cleared.
#
# Its presence in dispatcher.d is the setting: smartamp_wifi_background_scan
# false installs it and true removes it, after which NetworkManager's rule is
# back with the next connection it brings up.
#
# It prints a line only when it cleared a rule, which is how provisioning
# knows it changed something.
set -u

# wpa_cli lives in sbin, which the dispatcher's environment may lack.
PATH="$PATH:/usr/sbin:/sbin"

clear_rule() {
    interface=$1
    # phy80211 is what cfg80211 gives every WiFi interface, whatever its driver.
    [ -e "/sys/class/net/$interface/phy80211" ] || return 0
    network=$(wpa_cli -i "$interface" list_networks 2>/dev/null \
        | awk -F'\t' '/\[CURRENT\]/ { print $1; exit }')
    [ -n "$network" ] || return 0
    # FAIL is a network block that never had a rule; "" is one already cleared.
    rule=$(wpa_cli -i "$interface" get_network "$network" bgscan 2>/dev/null)
    case $rule in '' | '""' | FAIL) return 0 ;; esac
    if [ "$(wpa_cli -i "$interface" set_network "$network" bgscan '""' 2>/dev/null)" != OK ]; then
        echo "wpa_supplicant refused to clear the background scan on $interface" >&2
        return 1
    fi
    echo "Background scan cleared on $interface (was $rule)"
    logger -t smartamp-wifi "Background scan cleared on $interface (was $rule)" 2>/dev/null || true
}

if [ $# -eq 0 ]; then
    for phy in /sys/class/net/*/phy80211; do
        [ -e "$phy" ] || continue
        interface=${phy%/phy80211}
        clear_rule "${interface##*/}"
    done
elif [ "${2:-}" = up ]; then
    clear_rule "$1"
fi
