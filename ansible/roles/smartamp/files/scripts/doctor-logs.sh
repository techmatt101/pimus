#!/bin/sh
# The log half of smartamp-doctor, a plain file so shellcheck reads it.
#
# The rest of the doctor reports what is present now. This reads the journal
# for what went wrong since boot and has since recovered, which is most of what
# an amp that "keeps doing something odd" has to say for itself. It names the
# faults it knows by their signature, each with the section of
# docs/troubleshooting.md that covers it, then counts whatever else the amp's
# own services logged as a warning or an error, so a fault nobody has met yet
# still shows up as a line here.
#
# Every finding is a warning: a line in a log is history, and the doctor's exit
# status is kept for things that are absent or broken now. Each one carries
# when it last happened, so a fault from last week on a long-running amp is not
# read as one from this morning.
#
# Environment, from the doctor that calls this:
#   SMARTAMP_UNITS      the systemd units this amp is configured to run
#   SMARTAMP_USB_SLEEP  1 when sleep cuts USB power, so devices leaving the bus
#                       is by design and not a fault
set -u

UNITS=${SMARTAMP_UNITS:-}
USB_SLEEP=${SMARTAMP_USB_SLEEP:-0}

pass() { printf 'PASS  %s\n' "$1"; }
warn() { printf 'WARN  %s\n' "$1"; }
note() { printf 'NOTE  %s\n' "$1"; }

# Sets COUNT and LAST (the journal's own "Nov 28 14:40" for the newest match)
# for one pattern in one slice of this boot's journal. The selector is whatever
# journalctl takes: -u for a unit, -t for a syslog identifier, -k for the kernel.
seen() {
    pattern=$1
    shift
    matches=$(journalctl -b --no-pager -o short "$@" 2>/dev/null | grep -E -- "$pattern")
    COUNT=$(printf '%s' "$matches" | grep -c . || true)
    LAST=$(printf '%s\n' "$matches" | tail -n 1 | awk '{ print $1, $2, substr($3, 1, 5) }')
}

often() {
    if [ "$1" -eq 1 ]; then printf 'once'; else printf '%s times' "$1"; fi
}

has_unit() {
    case " $UNITS " in *" $1 "*) return 0 ;; esac
    return 1
}

CLEAN=1
flag() { warn "$1"; CLEAN=0; }

# systemd restarted the service itself: it crashed, or was killed. A restart
# somebody asked for (a provision, systemctl restart) is not counted.
for unit in $UNITS; do
    restarts=$(systemctl show "$unit" -p NRestarts --value 2>/dev/null)
    [ "${restarts:-0}" -gt 0 ] && flag "$unit has crashed and been restarted $(often "$restarts") since boot: journalctl -b -u $unit"
done

FAILED_UNITS=$(systemctl list-units --failed --no-legend --plain 2>/dev/null | awk '{ print $1 }' | tr '\n' ' ')
[ -n "$FAILED_UNITS" ] && flag "systemd has failed units: $FAILED_UNITS"

if has_unit smartamp-sendspin; then
    seen 'scheduling reanchor' -u smartamp-sendspin
    [ "$COUNT" -gt 0 ] && flag "Sendspin fell out of step with Music Assistant $(often "$COUNT") since boot (last $LAST), each one a gap in the music: usually the network (docs/troubleshooting.md, \"Music stops and starts every minute or two\")"
fi

# Both units wait for an address before they start (wait-network-address.sh)
# and fail the start without one, so this is a boot where DHCP was slow.
for unit in smartamp-sendspin smartamp-voice-assistant; do
    has_unit "$unit" || continue
    seen 'No IPv4 address within' -u "$unit"
    [ "$COUNT" -gt 0 ] && flag "$unit waited for a network address and gave up $(often "$COUNT") since boot (last $LAST), then tried again: docs/troubleshooting.md, \"An amp is missing from Music Assistant after a boot\""
done

if has_unit smartamp-controller; then
    seen '\[health\] (network|ha|audio) lost' -u smartamp-controller
    [ "$COUNT" -gt 0 ] && flag "The controller lost the network, Home Assistant or the audio manager $(often "$COUNT") since boot (last $LAST): journalctl -b -u smartamp-controller | grep health"
fi

# A follower re-synced to the graph's clock. One as a stream starts is how
# PipeWire settles a device; a run of them is the buffer being thrown away
# while music plays, which is a click each time.
seen 'resync' -t pipewire
if [ "$COUNT" -ge 20 ]; then
    flag "PipeWire re-synced a device $(often "$COUNT") since boot (last $LAST): docs/troubleshooting.md, \"Music crackles or pops every few seconds\""
elif [ "$COUNT" -gt 0 ]; then
    note "PipeWire re-synced a device $(often "$COUNT") since boot (last $LAST); a few as streams start is normal"
fi

seen 'USB disconnect' -k
if [ "$COUNT" -gt 0 ]; then
    if [ "$USB_SLEEP" = 1 ]; then
        note "USB devices left the bus $(often "$COUNT") since boot (last $LAST); sleep cuts USB power on this amp, so each sleep accounts for some"
    else
        flag "USB devices left the bus $(often "$COUNT") since boot (last $LAST): docs/troubleshooting.md, \"USB devices disconnect or LEDs flicker\""
    fi
fi

# The throttle flags in the Platform section say that it happened; this says when.
seen '[Uu]nder-?voltage detected' -k
[ "$COUNT" -gt 0 ] && flag "The kernel reported under-voltage $(often "$COUNT") since boot (last $LAST): check the supply (docs/hardware.md)"

seen 'ut of memory: Killed process' -k
[ "$COUNT" -gt 0 ] && flag "The kernel killed a process for memory $(often "$COUNT") since boot (last $LAST): journalctl -b -k | grep -i 'out of memory'"

seen 'mmc[0-9]+: .*(error|timeout)|I/O error|EXT4-fs (error|warning)' -k
[ "$COUNT" -gt 0 ] && flag "The kernel reported storage errors $(often "$COUNT") since boot (last $LAST), which is how a failing SD card starts: journalctl -b -k | grep -iE 'mmc|I/O error|EXT4'"

# Only a journal kept on disk can say this; one in RAM starts clean every boot.
seen 'corrupted or uncleanly shut down' -t systemd-journald
[ "$COUNT" -gt 0 ] && flag 'The last shutdown was not clean: power was cut while the Pi was running'

# Everything else the amp's own processes logged as a warning or an error,
# grouped by what it said with the numbers taken out, newest form of each kept.
# Lines the checks above have already counted are left out, and so are the ones
# every healthy amp logs:
#   MPRIS not available   Sendspin offers a media-key interface over the session
#                         D-Bus, which a service account does not have
#   Lua configuration,    the soft-mixer rule is installed in both WirePlumber
#   Old configuration     formats on purpose (tasks/audio.yml); 0.5 says so
#   libcamera             WirePlumber looking for a camera stack that is not here
#   No such device        an audio device leaving the bus, counted above as USB
BENIGN='MPRIS not available|Lua configuration files are NOT supported|Old configuration file detected|libcamera|No such device'
KNOWN='scheduling reanchor|\[health\] |resync|No IPv4 address within'
# A sleeping amp's array is unpowered, and the ring says so on every frame.
[ "$USB_SLEEP" = 1 ] && BENIGN="$BENIGN|ReSpeaker .* not found"

# journalctl ANDs a unit with an identifier, so the services and the session's
# PipeWire processes are two reads; a unit list left empty would select
# everything, so that read is skipped.
set --
for unit in $UNITS; do set -- "$@" -u "$unit"; done
OTHER=$({
    [ $# -gt 0 ] && journalctl -b --no-pager -o short "$@" 2>/dev/null
    journalctl -b --no-pager -o short -t pipewire -t pipewire-pulse -t wireplumber 2>/dev/null
} \
    | grep -v -E ' DEBUG |^-- ' \
    | grep -E 'WARN|ERROR|CRITICAL|Traceback|[Ee]rror|[Ff]ailed|Unable to|[Uu]nhandled|[Uu]ncaught|timed out|refused' \
    | grep -v -E -- "$BENIGN|$KNOWN" \
    | awk '
        {
            when = $1 " " $2 " " substr($3, 1, 5)
            who = $5
            sub(/\[[0-9]+\]:$/, "", who)
            sub(/:$/, "", who)
            text = $0
            sub(/^[^ ]+ +[^ ]+ +[^ ]+ +[^ ]+ +[^ ]+ /, "", text)
            sub(/^[0-9]+-[0-9]+-[0-9]+ [0-9:,]+ /, "", text)
            shape = text
            gsub(/0x[0-9a-fA-F]+/, "N", shape)
            gsub(/[0-9]+(\.[0-9]+)?/, "N", shape)
            key = who ": " shape
            if (!(key in count)) order[++forms] = key
            count[key]++
            last[key] = when
            sample[key] = who ": " substr(text, 1, 150)
        }
        END {
            for (i = 1; i <= forms; i++) {
                key = order[i]
                total += count[key]
                printf "%4dx  last %s  %s\n", count[key], last[key], sample[key]
            }
            printf "%d %d\n", total, forms
        }
    ')
TOTALS=$(printf '%s\n' "$OTHER" | tail -n 1)
TOTAL=${TOTALS% *}
FORMS=${TOTALS#* }
if [ "${TOTAL:-0}" -gt 0 ]; then
    printf '%s\n' "$OTHER" | sed '$d' | sort -rn | head -n 12
    flag "$TOTAL other warning or error lines since boot, in $FORMS forms (the most frequent are above)"
fi

[ "$CLEAN" = 1 ] && pass 'Nothing in the logs since boot that the doctor knows to flag'
exit 0
