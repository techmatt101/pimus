"""The ALSA mixer surface: a card's hardware playback level and switch, read and set."""

from __future__ import annotations

import re
import subprocess

from smartamp_audio import process


# amixer prints one line per channel, each carrying the raw value, the dB
# equivalent, and the percentage this reads:
#   Front Left: Playback 178 [90%] [-6.00dB] [on]
PLAYBACK = re.compile(r"Playback\s+\d+\s+\[(\d+)%\](?:\s+\[[^\]]*dB\])?(?:\s+\[(on|off)\])?")


def playback(card: str, control: str) -> tuple[int | None, bool | None]:
    """The lowest percentage `control` reads across its playback channels,
    and whether its switch is on for every one of them.

    None when the card or control cannot be read at all, which is the honest
    answer for a unit whose mixer is missing rather than a confident 0, and
    for the switch of a control that has none. The lowest of the channels is
    taken because an even pair is the only healthy state: a card answering 90
    and 40 is not at 90, and one with a channel switched off is not on.
    """
    try:
        result = process.run("amixer", "-c", card, "sget", control, check=False)
    except (subprocess.SubprocessError, OSError):
        return None, None
    if result.returncode != 0:
        return None, None
    channels = PLAYBACK.findall(result.stdout)
    if not channels:
        return None, None
    switches = [switch for _, switch in channels if switch]
    return (
        min(int(percent) for percent, _ in channels),
        all(switch == "on" for switch in switches) if switches else None,
    )


def set_playback_switch(card: str, control: str, on: bool) -> None:
    """Switch `control` on or off on every playback channel; raises if amixer fails."""
    process.run("amixer", "-q", "-c", card, "sset", control, "unmute" if on else "mute")


def set_playback_percent(card: str, control: str, percent: int) -> None:
    """Set `control` on every playback channel at once; raises if amixer fails."""
    process.run("amixer", "-q", "-c", card, "sset", control, f"{percent}%")
