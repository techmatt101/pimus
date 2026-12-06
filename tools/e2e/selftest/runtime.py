"""The suite's one boundary with the Pi: every command it runs goes through here.

The suite runs as root, because restarting units, reading the journal and
talking to the microphone array's control endpoint need it, but the PipeWire
graph belongs to the service account's session. Anything that touches audio
is therefore re-run as that user with its session in the environment, exactly
as the doctor does, so no root-owned PipeWire client is ever left behind.
Tests patch `smartamp_audio.process`, which is where every child is spawned.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
from pathlib import Path
from typing import Any, cast

from smartamp_audio import process

from .config import SelftestConfig


# A synchronous restart waits for the unit, and every unit bound to it, to
# stop and start again, which on a Pi takes far longer than a pactl call.
SYSTEMD_TIMEOUT_SECONDS = 120.0
# What the controller takes as "hold the room awake" (lifecycle.mts).
HOLD_AWAKE_SIGNAL = "SIGUSR2"
# pw-dump serialises the whole graph, which a Pi Zero takes a while over.
PW_DUMP_TIMEOUT_SECONDS = 15.0


class Runtime:
    def __init__(self, config: SelftestConfig) -> None:
        self.config = config

    # The service account's PipeWire session, as the units set it. LC_ALL=C
    # keeps pactl's listings in the English the shared parsers read.
    def session_environment(self) -> list[str]:
        runtime_dir = self.config.runtime_dir
        return [
            "env",
            f"XDG_RUNTIME_DIR={runtime_dir}",
            f"PULSE_SERVER={runtime_dir}/pulse/native",
            "LC_ALL=C",
        ]

    def as_service_user(self, argv: list[str]) -> list[str]:
        command = [*self.session_environment(), *argv]
        if os.geteuid() == self.config.uid:
            return command
        return ["runuser", "-u", self.config.service_user, "--", *command]

    def run(self, *argv: str, timeout: float = process.COMMAND_TIMEOUT_SECONDS
            ) -> subprocess.CompletedProcess[str]:
        try:
            return process.run(*argv, check=False, timeout=timeout)
        except (subprocess.SubprocessError, OSError) as error:
            return subprocess.CompletedProcess(argv, 1, stdout="", stderr=str(error))

    def user_run(self, *argv: str, timeout: float = process.COMMAND_TIMEOUT_SECONDS
                 ) -> subprocess.CompletedProcess[str]:
        return self.run(*self.as_service_user(list(argv)), timeout=timeout)

    def user_spawn(self, argv: list[str]) -> subprocess.Popen[bytes]:
        return process.spawn(self.as_service_user(argv), quiet_stderr=True)

    # PipeWire, read as the shared graph helpers expect it.

    def pactl_list(self, kind: str) -> list[dict[str, Any]]:
        result = self.user_run("pactl", "--format=json", "list", kind)
        if result.returncode != 0:
            return []
        try:
            value: object = json.loads(result.stdout)
        except json.JSONDecodeError:
            return []
        if not isinstance(value, list):
            return []
        return [
            cast(dict[str, Any], entry)
            for entry in cast(list[object], value)
            if isinstance(entry, dict)
        ]

    def pactl(self, *argv: str) -> str:
        result = self.user_run("pactl", *argv)
        return result.stdout.strip() if result.returncode == 0 else ""

    def source_names(self) -> list[str]:
        return [str(node.get("name", "")) for node in self.pactl_list("sources")]

    def suspend_sink(self, name: str, suspended: bool) -> bool:
        return self.user_run("pactl", "suspend-sink", name, "1" if suspended else "0").returncode == 0

    def pw_dump(self) -> list[dict[str, Any]]:
        """Every object in the graph, with the ALSA properties pactl hides."""
        result = self.user_run("pw-dump", timeout=PW_DUMP_TIMEOUT_SECONDS)
        if result.returncode != 0:
            return []
        try:
            value: object = json.loads(result.stdout)
        except json.JSONDecodeError:
            return []
        if not isinstance(value, list):
            return []
        return [
            cast(dict[str, Any], entry)
            for entry in cast(list[object], value)
            if isinstance(entry, dict)
        ]

    def pw_cli_set_props(self, node_id: int, params: dict[str, int]) -> bool:
        """Sets node parameters at run time, as `pw-cli s <id> Props` does;
        gone with the node, so a restarted session takes its rules back."""
        pairs = " ".join(f'"{key}" {value}' for key, value in params.items())
        result = self.user_run("pw-cli", "s", str(node_id), "Props", f"{{ params = [ {pairs} ] }}")
        return result.returncode == 0

    def pw_cli_set_node_mute(self, node_id: int, muted: bool) -> bool:
        """A sink's own mute, beside the one on its card's port that pactl
        reads and writes: silence that nothing pactl lists shows, so the
        audio manager, which pins the reference sink unmuted, leaves it be
        (docs/troubleshooting.md, "No sound at all, and everything reads
        unmuted"). Gone with the node, like every run-time parameter."""
        value = "true" if muted else "false"
        result = self.user_run("pw-cli", "set-param", str(node_id), "Props", f"{{ mute: {value} }}")
        # pw-cli exits 0 whether or not the node took the object.
        return result.returncode == 0 and "Error:" not in f"{result.stdout}\n{result.stderr}"

    def pw_cli_node_muted(self, node_id: int) -> bool | None:
        result = self.user_run("pw-cli", "enum-params", str(node_id), "Props")
        return node_mute(result.stdout) if result.returncode == 0 else None

    # Files the daemons publish.

    def read_json(self, path: Path) -> dict[str, Any] | None:
        try:
            value: object = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
        return cast(dict[str, Any], value) if isinstance(value, dict) else None

    def user_can_write(self, path: str) -> bool:
        return self.user_run("test", "-w", path).returncode == 0

    # systemd and the journal.

    def unit_active(self, unit: str) -> bool:
        return self.run("systemctl", "is-active", "--quiet", unit).returncode == 0

    def hold_awake(self, controller: str) -> bool:
        """Asks the controller to keep an empty room awake for the next ten
        minutes: it cuts the microphone array's USB power five minutes after
        the room empties, and a test is not somebody in the room. The request
        is a signal, which would end a controller deployed before it knew the
        request, so its deployed modules are asked first."""
        shown = self.run("systemctl", "show", "-p", "ExecStart", "--value", controller)
        entry = re.search(r"argv\[\]=.*?(/\S+\.mjs)", shown.stdout if shown.returncode == 0 else "")
        if entry is None:
            return False
        try:
            known = any(HOLD_AWAKE_SIGNAL in module.read_text(encoding="utf-8", errors="ignore")
                        for module in Path(entry.group(1)).parent.glob("*.mjs"))
        except OSError:
            return False
        return known and self.systemctl("kill", f"--signal={HOLD_AWAKE_SIGNAL}", controller)

    def systemctl(self, *argv: str) -> bool:
        return self.run("systemctl", *argv, timeout=SYSTEMD_TIMEOUT_SECONDS).returncode == 0

    def journal(self, unit: str, since: str) -> str:
        result = self.run(
            "journalctl", "-u", unit, "--since", since, "--no-pager", "-o", "cat",
            timeout=SYSTEMD_TIMEOUT_SECONDS,
        )
        return result.stdout if result.returncode == 0 else ""

    def follow_journal(self, unit: str) -> subprocess.Popen[bytes]:
        """A unit's new log lines as they are written, each as the unit wrote
        it, until the child is stopped."""
        return process.spawn(["journalctl", "-u", unit, "-f", "-n", "0", "-o", "cat", "--no-pager"],
                             quiet_stderr=True)

    def journal_since_start(self, unit: str) -> str | None:
        """The unit's log lines from its current start; None when it has none."""
        result = self.run("systemctl", "show", "-p", "InvocationID", "--value", unit)
        invocation = result.stdout.strip() if result.returncode == 0 else ""
        if not invocation:
            return None
        result = self.run(
            "journalctl", f"_SYSTEMD_INVOCATION_ID={invocation}", "--no-pager", "-o", "cat",
            timeout=SYSTEMD_TIMEOUT_SECONDS,
        )
        return result.stdout if result.returncode == 0 else None

    # Devices.

    def usb_present(self, usb_id: str) -> bool:
        result = self.run("lsusb")
        return result.returncode == 0 and usb_id.lower() in result.stdout.lower()

    def usb_powered_seconds(self, usb_id: str) -> float | None:
        """How long ago a USB device enumerated, from the instant udev
        records for it; None when it is not on the bus or udev cannot say.
        An amp that sleeps cuts its array's power, so this is how long the
        array's DSP has been running."""
        vendor, _, product = usb_id.lower().partition(":")
        for device in sorted(Path("/sys/bus/usb/devices").glob("*")):
            try:
                if ((device / "idVendor").read_text().strip() != vendor
                        or (device / "idProduct").read_text().strip() != product):
                    continue
                uptime = float(Path("/proc/uptime").read_text().split()[0])
            except (OSError, ValueError, IndexError):
                continue
            result = self.run("udevadm", "info", "--query=property", f"--path={device}")
            fields = _key_values(result.stdout, "=") if result.returncode == 0 else {}
            try:
                return max(0.0, uptime - int(fields["USEC_INITIALIZED"]) / 1e6)
            except (KeyError, ValueError):
                return None
        return None

    def alsa_playback_cards(self) -> str:
        return self.run("aplay", "-l").stdout

    def xvf_host(self, command: str) -> str | None:
        """One control read of the array; None when the tool or device fails."""
        result = self.run("xvf_host", command)
        if result.returncode != 0:
            return None
        return result.stdout.strip()

    def xvf_host_write(self, command: str, *values: str) -> bool:
        """One control write; volatile, lost with the chip's next reboot."""
        return self.run("xvf_host", command, *values).returncode == 0

    def xvf_host_list_commands(self) -> str | None:
        result = self.run("xvf_host", "--list-commands")
        return result.stdout if result.returncode == 0 else None

    # ALSA, read from /proc as root: the kernel's view of each playback PCM,
    # which is where the queue between PipeWire and a device can be seen.

    def alsa_card_number(self, match: str) -> int | None:
        """The card whose entry in /proc/asound/cards matches `match`, a
        regular expression; numbers move with enumeration order."""
        result = self.run("cat", "/proc/asound/cards")
        if result.returncode != 0:
            return None
        return _card_matching(result.stdout, match)

    def pcm_status(self, card: int) -> dict[str, str] | None:
        return self._proc_fields(f"/proc/asound/card{card}/pcm0p/sub0/status")

    def pcm_hw_params(self, card: int) -> dict[str, str] | None:
        return self._proc_fields(f"/proc/asound/card{card}/pcm0p/sub0/hw_params")

    def _proc_fields(self, path: str) -> dict[str, str] | None:
        result = self.run("cat", path)
        if result.returncode != 0:
            return None
        if result.stdout.strip() == "closed":
            return {"state": "closed"}
        return _key_values(result.stdout, ":")

    def amixer_cget(self, card: int, control_id: str) -> str | None:
        """A control's raw values, as amixer prints them after `values=`."""
        result = self.run("amixer", "-c", str(card), "cget", control_id)
        if result.returncode != 0:
            return None
        for line in result.stdout.splitlines():
            line = line.strip()
            if line.startswith(": values="):
                return line.removeprefix(": values=")
        return None

    def amixer_cset(self, card: int, control_id: str, value: str) -> bool:
        return self.run("amixer", "-q", "-c", str(card), "cset", control_id, value).returncode == 0

    def amixer_set_percent(self, card: str, control: str, percent: int) -> bool:
        return self.run("amixer", "-c", card, "sset", control, f"{percent}%").returncode == 0

    def amixer_percent(self, card: str, control: str) -> int | None:
        result = self.run("amixer", "-c", card, "sget", control)
        if result.returncode != 0:
            return None
        levels: list[int] = []
        for line in result.stdout.splitlines():
            if ": Playback " not in line or "%]" not in line:
                continue
            start = line.index("[") + 1
            end = line.index("%]")
            try:
                levels.append(int(line[start:end]))
            except ValueError:
                continue
        return min(levels) if levels else None


def node_mute(listing: str) -> bool | None:
    """The mute in `pw-cli enum-params <id> Props`: the line after the key
    ending `Props:mute` reads `Bool true` or `Bool false`."""
    lines = listing.splitlines()
    for index, line in enumerate(lines[:-1]):
        if re.search(r"Props:mute\b", line):
            words = lines[index + 1].split()
            if len(words) >= 2 and words[0] == "Bool":
                return words[1] == "true"
    return None


def _key_values(text: str, separator: str) -> dict[str, str]:
    fields: dict[str, str] = {}
    for line in text.splitlines():
        key, found, value = line.partition(separator)
        if found and key.strip():
            fields[key.strip()] = value.strip()
    return fields


def _card_matching(cards: str, match: str) -> int | None:
    """/proc/asound/cards gives each card a numbered line and an indented
    one after it; either may carry what identifies the device."""
    pattern = re.compile(match, re.IGNORECASE)
    entries: list[tuple[int, str]] = []
    for line in cards.splitlines():
        head = re.match(r"\s*(\d+)\s+\[", line)
        if head:
            entries.append((int(head.group(1)), line))
        elif entries:
            number, text = entries[-1]
            entries[-1] = (number, f"{text} {line.strip()}")
    return next((number for number, text in entries if pattern.search(text)), None)
