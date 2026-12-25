"""Smart Amp's own entities on the satellite's Home Assistant device page.

The amp's device in Home Assistant is the voice satellite LVA serves over the
ESPHome API, and every entity on that page is one of LVA's `ESPHomeEntity`
objects in `state.entities`. Appending a few of our own there puts them on the
same page, beside the microphone and wake-word settings, without a broker or a
second device:

- the music and voice levels, and switches for the configured local inputs;
- on a unit whose assistant speaks up in a noisy room, how loud the room
  reads, what that is adding to the voice level, and how much it may add;
- the state of each Smart Amp service and how often it has restarted;
- whether the audio output is active or has been released as idle, and on a
  unit with a deck whether its panel is lit, dimmed or asleep, so the history
  says when the amp went quiet and when it woke;
- the deck's brightness and, with an illuminance sensor, its automatic mode;
- what is deployed: the repository commit, the pinned releases, and the
  firmware the microphone array and the deck report;
- a Restart button that reboots the Pi, as an ESPHome device's does, and a
  Shutdown button that halts it.

Diagnostics are sampled at most once a minute, and the audio manager pushes
its own state changes. Each entity sends updates to Home Assistant when its
value changes.

Diagnostics must never take voice down: a value that cannot be read is shown
as unknown, and a failure while building the entities leaves the satellite
exactly as upstream builds it.
"""

from __future__ import annotations

import json
import logging
import math
import os
import queue
import socket
import subprocess
import threading
import time
from enum import Enum
from pathlib import Path
from typing import Any, Callable, Iterable

from aioesphomeapi.api_pb2 import (  # type: ignore[attr-defined]  # pylint: disable=no-name-in-module
    ButtonCommandRequest,
    ListEntitiesButtonResponse,
    ListEntitiesNumberResponse,
    ListEntitiesRequest,
    ListEntitiesSensorResponse,
    ListEntitiesSwitchResponse,
    ListEntitiesTextSensorResponse,
    NumberCommandRequest,
    NumberStateResponse,
    SensorStateResponse,
    SubscribeHomeAssistantStatesRequest,
    SwitchCommandRequest,
    SwitchStateResponse,
    TextSensorStateResponse,
)
from aioesphomeapi.model import EntityCategory, NumberMode, SensorStateClass
from google.protobuf import message

from linux_voice_assistant.entity import ESPHomeEntity
from linux_voice_assistant.models import ServerState
from linux_voice_assistant.peripheral_api import PeripheralAPIServer
from linux_voice_assistant.peripheral_api.v1 import PeripheralApiV1
from linux_voice_assistant.satellite import VoiceSatelliteProtocol

_LOGGER = logging.getLogger("smartamp.ha_device")

# Upstream numbers its entities by their position in state.entities, and a
# peripheral can register a light at any time, which takes the next position.
# Starting well clear of that keeps ours from ever sharing a key with one.
KEY_BASE = 1000

SERVICE_INTERVAL_SECONDS = 60
# Flashing the array re-enumerates it without restarting the assistant, and a
# sleeping amp cuts USB power, so the firmware is read again now and then
# rather than once at startup.
FIRMWARE_INTERVAL_SECONDS = 600
AUDIO_RECONNECT_SECONDS = 5
COMMAND_TIMEOUT_SECONDS = 15

# The controller reports the panel's sleep state, lit level and automatic mode
# over the peripheral socket. The adapter handles these reports before LVA's dispatcher.
PANEL_COMMAND = "smartamp_panel"
PANEL_STATES = frozenset({"lit", "dim", "off"})
MIN_DECK_BRIGHTNESS = 5

# The deployed readers sit beside this module in the app directory.
APP_DIR = Path(__file__).resolve().parent
USB_FIRMWARE_READER = APP_DIR / "usb-firmware-version.sh"
DECK_FIRMWARE_READER = APP_DIR / "smartamp_deck_firmware.py"


class PanelEvent(str, Enum):
    SET_BRIGHTNESS = "smartamp_set_panel_brightness"


class DeviceEntity(ESPHomeEntity):
    """What every entity here shares: its identity, and a way to send a state.

    LVA builds a fresh protocol for every Home Assistant connection, so the
    server an entity sends through is reattached on each one; a state set while
    nobody is connected is simply kept for the next subscription.
    """

    def __init__(self, key: int, object_id: str, name: str, icon: str, category: EntityCategory) -> None:
        ESPHomeEntity.__init__(self, None)  # type: ignore[arg-type]
        self.key = key
        self.object_id = f"smartamp_{object_id}"
        self.name = name
        self.icon = icon
        self.category = category

    def send(self, msg: message.Message) -> None:
        server = self.server
        if server is not None:
            # Thread-safe upstream: it hands the write to the event loop.
            server.send_messages([msg])


class TextSensor(DeviceEntity):
    def __init__(self, key: int, object_id: str, name: str, icon: str) -> None:
        super().__init__(key, object_id, name, icon, EntityCategory.DIAGNOSTIC)
        self._value: str | None = None

    def set(self, value: str | None) -> None:
        if value == self._value:
            return
        self._value = value
        self.send(self._state())

    def _state(self) -> TextSensorStateResponse:
        if self._value is None:
            return TextSensorStateResponse(key=self.key, missing_state=True)
        return TextSensorStateResponse(key=self.key, state=self._value)

    def handle_message(self, msg: message.Message) -> Iterable[message.Message]:
        if isinstance(msg, ListEntitiesRequest):
            yield ListEntitiesTextSensorResponse(
                object_id=self.object_id,
                key=self.key,
                name=self.name,
                icon=self.icon,
                entity_category=self.category,
            )
        elif isinstance(msg, SubscribeHomeAssistantStatesRequest):
            yield self._state()


class Sensor(DeviceEntity):
    """A number that is read and never set, kept as a measurement so Home
    Assistant draws its history as a graph."""

    def __init__(self, key: int, object_id: str, name: str, icon: str, unit: str) -> None:
        super().__init__(key, object_id, name, icon, EntityCategory.DIAGNOSTIC)
        self._unit = unit
        self._value: float | None = None

    def set(self, value: float | None) -> None:
        if value == self._value:
            return
        self._value = value
        self.send(self._state())

    def _state(self) -> SensorStateResponse:
        if self._value is None:
            return SensorStateResponse(key=self.key, missing_state=True)
        return SensorStateResponse(key=self.key, state=self._value)

    def handle_message(self, msg: message.Message) -> Iterable[message.Message]:
        if isinstance(msg, ListEntitiesRequest):
            yield ListEntitiesSensorResponse(
                object_id=self.object_id,
                key=self.key,
                name=self.name,
                icon=self.icon,
                unit_of_measurement=self._unit,
                accuracy_decimals=0,
                state_class=SensorStateClass.MEASUREMENT,
                entity_category=self.category,
            )
        elif isinstance(msg, SubscribeHomeAssistantStatesRequest):
            yield self._state()


class Slider(DeviceEntity):
    """A percentage slider that takes its state from what it controls."""

    def __init__(
        self,
        key: int,
        object_id: str,
        name: str,
        icon: str,
        on_set: Callable[[float], None],
        *,
        minimum: float = 0.0,
        category: EntityCategory = EntityCategory.NONE,
    ) -> None:
        super().__init__(key, object_id, name, icon, category)
        self._on_set = on_set
        self._minimum = minimum
        self._value: float | None = None

    def set(self, value: float | None) -> None:
        if value == self._value:
            return
        self._value = value
        self.send(self._state())

    def _state(self) -> NumberStateResponse:
        if self._value is None:
            return NumberStateResponse(key=self.key, missing_state=True)
        return NumberStateResponse(key=self.key, state=self._value)

    def handle_message(self, msg: message.Message) -> Iterable[message.Message]:
        if isinstance(msg, NumberCommandRequest) and msg.key == self.key:
            if math.isfinite(msg.state):
                self._on_set(float(msg.state))
        elif isinstance(msg, ListEntitiesRequest):
            yield ListEntitiesNumberResponse(
                object_id=self.object_id,
                key=self.key,
                name=self.name,
                icon=self.icon,
                entity_category=self.category,
                min_value=self._minimum,
                max_value=100.0,
                step=1.0,
                unit_of_measurement="%",
                mode=NumberMode.SLIDER,
            )
        elif isinstance(msg, SubscribeHomeAssistantStatesRequest):
            yield self._state()


class Switch(DeviceEntity):
    def __init__(
        self,
        key: int,
        object_id: str,
        name: str,
        icon: str,
        on_set: Callable[[bool], None],
        *,
        category: EntityCategory,
    ) -> None:
        super().__init__(key, object_id, name, icon, category)
        self._on_set = on_set
        self._value: bool | None = None

    def set(self, value: bool | None) -> None:
        if value == self._value:
            return
        self._value = value
        self.send(self._state())

    def _state(self) -> SwitchStateResponse:
        if self._value is None:
            return SwitchStateResponse(key=self.key, missing_state=True)
        return SwitchStateResponse(key=self.key, state=self._value)

    def handle_message(self, msg: message.Message) -> Iterable[message.Message]:
        if isinstance(msg, SwitchCommandRequest) and msg.key == self.key:
            self._on_set(msg.state)
        elif isinstance(msg, ListEntitiesRequest):
            yield ListEntitiesSwitchResponse(
                object_id=self.object_id,
                key=self.key,
                name=self.name,
                icon=self.icon,
                entity_category=self.category,
            )
        elif isinstance(msg, SubscribeHomeAssistantStatesRequest):
            yield self._state()


class Button(DeviceEntity):
    def __init__(
        self,
        key: int,
        object_id: str,
        name: str,
        icon: str,
        device_class: str,
        on_press: Callable[[], None],
    ) -> None:
        super().__init__(key, object_id, name, icon, EntityCategory.DIAGNOSTIC)
        self.device_class = device_class
        self._on_press = on_press

    def handle_message(self, msg: message.Message) -> Iterable[message.Message]:
        if isinstance(msg, ButtonCommandRequest) and msg.key == self.key:
            self._on_press()
        elif isinstance(msg, ListEntitiesRequest):
            yield ListEntitiesButtonResponse(
                object_id=self.object_id,
                key=self.key,
                name=self.name,
                icon=self.icon,
                entity_category=self.category,
                device_class=self.device_class,
            )


class AudioLink:
    """One connection to the audio manager's control socket.

    It listens for the manager's `state` events, which are broadcast to every
    client only when the state changes; the voice meter's many-a-second levels
    go only to the connections that asked for them, so none arrive here. A move
    made on the deck therefore reaches Home Assistant, and one made in Home
    Assistant reaches the deck, through the same broadcast.

    Commands come from LVA's event loop and are written by a thread of their
    own, so the loop never waits on the socket.
    """

    def __init__(
        self,
        path: str,
        levels: dict[str, Slider],
        inputs: dict[str, Switch],
        audio_output: TextSensor,
        readings: dict[tuple[str, str], Sensor | Slider],
    ) -> None:
        self._path = path
        self._levels = levels
        self._inputs = inputs
        self._audio_output = audio_output
        # Entities that show one number of the state as it stands, each keyed
        # by the section and the field it is read from.
        self._readings = readings
        self._outbox: queue.Queue[dict[str, Any]] = queue.Queue()
        self._socket: socket.socket | None = None
        # Whether speech played now would be heard: False while the output is
        # released or being rebuilt, None while the manager has not said.
        self.voice_ready: bool | None = None
        # Called from the reading thread whenever voice_ready stops being False.
        self.on_voice_ready: Callable[[], None] | None = None

    def start(self) -> None:
        threading.Thread(target=self._read, name="smartamp-audio-link", daemon=True).start()
        threading.Thread(target=self._write, name="smartamp-audio-commands", daemon=True).start()

    def wake(self) -> None:
        """Have an idle manager bring the output up ahead of the sound."""
        self._outbox.put({"command": "wake"})

    def set_volume(self, bus: str, percent: float) -> None:
        self._outbox.put({"command": f"set-{bus}-volume", "percent": max(0.0, min(100.0, percent))})

    def set_noise_boost(self, percent: float) -> None:
        self._outbox.put({"command": "set-room-noise-boost", "percent": max(0.0, min(100.0, percent))})

    def set_source_enabled(self, name: str, enabled: bool) -> None:
        self._outbox.put({"command": "set-source-state", "name": name, "state": "on" if enabled else "off"})

    def _write(self) -> None:
        while True:
            command = self._outbox.get()
            connection = self._socket
            if connection is None:
                _LOGGER.warning("Audio manager is not connected; dropped %s", command["command"])
                continue
            try:
                connection.sendall(json.dumps(command).encode("utf-8") + b"\n")
            except OSError as err:
                _LOGGER.warning("Could not send %s to the audio manager: %s", command["command"], err)

    def _read(self) -> None:
        while True:
            try:
                with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
                    connection.connect(self._path)
                    connection.sendall(b'{"command": "get-state"}\n')
                    self._socket = connection
                    self._listen(connection)
            except OSError as err:
                _LOGGER.debug("Audio manager socket unavailable: %s", err)
            finally:
                self._socket = None
                self._apply_state({})
            time.sleep(AUDIO_RECONNECT_SECONDS)

    def _listen(self, connection: socket.socket) -> None:
        buffer = b""
        while chunk := connection.recv(4096):
            buffer += chunk
            *lines, buffer = buffer.split(b"\n")
            for line in lines:
                self._apply(line)

    def _apply(self, line: bytes) -> None:
        try:
            event = json.loads(line)
        except ValueError:
            return
        if not isinstance(event, dict) or event.get("event") != "state":
            return
        self._apply_state(event)

    def _apply_state(self, state: dict[str, Any]) -> None:
        for bus, slider in self._levels.items():
            slider.set(bus_volume(state.get(f"{bus}_bus")))
        sources = state.get("sources")
        for name, switch in self._inputs.items():
            source = sources.get(name) if isinstance(sources, dict) else None
            enabled = source.get("enabled") if isinstance(source, dict) else None
            switch.set(enabled if isinstance(enabled, bool) else None)
        for (section, field), entity in self._readings.items():
            entity.set(state_number(state, section, field))
        self._audio_output.set(describe_audio_output(state))
        self.voice_ready = voice_is_ready(state)
        # Read once: the event loop takes the callback away from its own thread.
        notify = self.on_voice_ready
        if self.voice_ready is not False and notify is not None:
            notify()


def voice_is_ready(state: dict[str, Any]) -> bool | None:
    """Whether the voice bus reaches an open output, from a state event."""
    voice, output_open = state.get("voice_bus"), state.get("output_open")
    if not isinstance(voice, dict) or not isinstance(output_open, bool):
        return None
    return output_open and voice.get("available") is True


def describe_audio_output(state: dict[str, Any]) -> str | None:
    """Whether the manager holds the output path open, from a state event.

    Idle is the manager's own word: nothing has played for the idle teardown,
    so it has unloaded its bridges and the HiFiBerry device is closed, which
    on an Amp100 with auto_mute is also the amplifier muted.
    """
    idle = state.get("idle")
    if not isinstance(idle, bool):
        return None
    return "idle" if idle else "active"


def panel_report(raw: str) -> dict[str, Any] | None:
    """The data from a panel report, including the original state-only reports."""
    try:
        msg = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(msg, dict) or msg.get("command") != PANEL_COMMAND:
        return None
    data = msg.get("data")
    return data if isinstance(data, dict) else {}


def bus_volume(bus: Any) -> int | None:
    if not isinstance(bus, dict) or bus.get("enabled") is False:
        return None
    volume = bus.get("volume")
    if type(volume) not in (int, float) or not 0 <= volume <= 100:
        return None
    return round(volume)


def state_number(state: dict[str, Any], section: str, field: str) -> int | None:
    """One number of a state event, or None where the manager gives none: a
    room it has not heard enough of yet reads null."""
    values = state.get(section)
    value = values.get(field) if isinstance(values, dict) else None
    if type(value) not in (int, float) or not math.isfinite(value):
        return None
    return round(value)


def parse_service_states(output: str) -> dict[str, dict[str, str]]:
    """`systemctl show` output for several units, keyed by unit name.

    Each unit's properties are a block of key=value lines, and the blocks are
    separated by a blank line.
    """
    units: dict[str, dict[str, str]] = {}
    for block in output.strip().split("\n\n"):
        properties = dict(line.split("=", 1) for line in block.splitlines() if "=" in line)
        if "Id" in properties:
            units[properties["Id"]] = properties
    return units


def describe_service(properties: dict[str, str] | None) -> str | None:
    if properties is None:
        return None
    active = properties.get("ActiveState", "")
    sub = properties.get("SubState", "")
    if active == "active" and sub == "running":
        text = "running"
    elif sub and sub != active:
        text = f"{active} ({sub})"
    else:
        text = active or "unknown"
    try:
        restarts = int(properties.get("NRestarts", "0"))
    except ValueError:
        restarts = 0
    if restarts:
        text += f" · {restarts} restart{'s' if restarts != 1 else ''}"
    return text


def describe_firmware(version: str | None, pin: str) -> str:
    if version is None:
        return "not connected"
    if not pin or version == pin:
        return version
    return f"{version} (pin {pin})"


def service_label(unit: str) -> str:
    """`smartamp-audio-manager.service` reads as `Audio manager`."""
    name = unit.removesuffix(".service").removeprefix("smartamp-").replace("-", " ")
    return name[:1].upper() + name[1:]


def read_command(argv: list[str]) -> str | None:
    """A reader's answer, or None when it has none (a device not on the bus)."""
    try:
        result = subprocess.run(
            argv,
            capture_output=True,
            text=True,
            timeout=COMMAND_TIMEOUT_SECONDS,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as err:
        _LOGGER.debug("%s failed: %s", argv[0], err)
        return None
    answer = result.stdout.strip()
    return answer if result.returncode == 0 and answer else None


class Sampler:
    """The slow half: the services every minute, the firmware every ten."""

    def __init__(
        self,
        services: dict[str, TextSensor],
        firmware: list[tuple[TextSensor, list[str], str]],
    ) -> None:
        self._services = services
        self._firmware = firmware

    def start(self) -> None:
        threading.Thread(target=self._run, name="smartamp-device-sampler", daemon=True).start()

    def _run(self) -> None:
        next_firmware = 0.0
        while True:
            try:
                self._sample_services()
                if time.monotonic() >= next_firmware:
                    self._sample_firmware()
                    next_firmware = time.monotonic() + FIRMWARE_INTERVAL_SECONDS
            except Exception:  # pylint: disable=broad-exception-caught
                # A reader's surprise must not end the thread for good.
                _LOGGER.warning("Device diagnostics sample failed", exc_info=True)
            time.sleep(SERVICE_INTERVAL_SECONDS)

    def _sample_services(self) -> None:
        if not self._services:
            return
        output = read_command(
            ["systemctl", "show", "--property=Id,ActiveState,SubState,NRestarts", *self._services]
        )
        states = parse_service_states(output or "")
        for unit, sensor in self._services.items():
            sensor.set(describe_service(states.get(unit)))

    def _sample_firmware(self) -> None:
        for sensor, argv, pin in self._firmware:
            sensor.set(describe_firmware(read_command(argv), pin))


def power(verb: str) -> Callable[[], None]:
    """A button press that runs `systemctl reboot` or `systemctl poweroff`."""

    def press() -> None:
        _LOGGER.warning("Home Assistant asked for %s", verb)

        def run() -> None:
            # Allowed to the service account by a polkit rule Ansible installs
            # beside this module; without it logind refuses and says so here.
            try:
                subprocess.run(["systemctl", verb], check=True, timeout=COMMAND_TIMEOUT_SECONDS)
            except (OSError, subprocess.SubprocessError) as err:
                _LOGGER.error("systemctl %s failed: %s", verb, err)

        threading.Thread(target=run, name=f"smartamp-{verb}", daemon=True).start()

    return press


def read_json_object(path: str) -> dict[str, Any]:
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as err:
        _LOGGER.warning("Could not read %s: %s", path, err)
        return {}
    return data if isinstance(data, dict) else {}


class Device:
    """The entities, and the two background readers that keep them current."""

    def __init__(self) -> None:
        keys = iter(range(KEY_BASE, KEY_BASE + 100))
        self.entities: list[DeviceEntity] = []
        self._started = False
        self._peripheral: PeripheralAPIServer | None = None

        voice_level = Slider(
            next(keys), "voice_level", "Voice level", "mdi:account-voice",
            lambda percent: self.audio.set_volume("voice", percent),
        )
        audio_output = TextSensor(next(keys), "audio_output", "Audio output", "mdi:speaker")
        self.entities.extend([voice_level, audio_output])

        if os.environ.get("SMARTAMP_RESTART_ENABLED") == "true":
            self.entities.append(Button(next(keys), "restart", "Restart", "", "restart", power("reboot")))
        if os.environ.get("SMARTAMP_SHUTDOWN_ENABLED") == "true":
            self.entities.append(Button(next(keys), "shutdown", "Shutdown", "mdi:power", "", power("poweroff")))

        services: dict[str, TextSensor] = {}
        for unit in os.environ.get("SMARTAMP_SERVICE_UNITS", "").split():
            label = service_label(unit)
            object_id = "service_" + label.lower().replace(" ", "_")
            services[unit] = TextSensor(next(keys), object_id, f"{label} service", "mdi:cog")
        self.entities.extend(services.values())

        build = read_json_object(os.environ.get("SMARTAMP_BUILD_FILE", "/etc/smartamp/build.json"))
        for field, object_id, name, icon in (
            ("commit", "commit", "Smart Amp commit", "mdi:source-commit"),
            ("voice_assistant", "voice_assistant_version", "Voice assistant version", "mdi:package-variant"),
            ("sendspin", "sendspin_version", "Sendspin version", "mdi:package-variant"),
        ):
            value = build.get(field)
            if isinstance(value, str) and value:
                sensor = TextSensor(next(keys), object_id, name, icon)
                sensor.set(value)
                self.entities.append(sensor)

        firmware: list[tuple[TextSensor, list[str], str]] = []
        usb_id = os.environ.get("SMARTAMP_RESPEAKER_USB_ID", "").split()
        if len(usb_id) == 2:
            sensor = TextSensor(next(keys), "respeaker_firmware", "ReSpeaker firmware", "mdi:chip")
            pin = os.environ.get("SMARTAMP_RESPEAKER_FIRMWARE_PIN", "")
            firmware.append((sensor, [str(USB_FIRMWARE_READER), *usb_id], pin))
        # The deck's firmware pin is in the environment only on a unit with a
        # deck, which is also the only unit with a panel to report.
        self._panel: TextSensor | None = None
        self._deck_brightness: Slider | None = None
        self._deck_auto: Switch | None = None
        deck_pin = os.environ.get("SMARTAMP_DECK_FIRMWARE_PIN")
        if deck_pin is not None:
            sensor = TextSensor(next(keys), "stream_deck_firmware", "Stream Deck firmware", "mdi:chip")
            firmware.append((sensor, [str(DECK_FIRMWARE_READER)], deck_pin))
            self._panel = TextSensor(next(keys), "panel", "Panel", "mdi:sleep")
            self.entities.append(self._panel)
        self.entities.extend(sensor for sensor, _, _ in firmware)

        if deck_pin is not None:
            self._deck_brightness = Slider(
                next(keys), "stream_deck_brightness", "Stream Deck brightness", "mdi:brightness-6",
                lambda percent: self._set_panel_brightness(percent=percent), minimum=MIN_DECK_BRIGHTNESS,
                category=EntityCategory.CONFIG,
            )
            self.entities.append(self._deck_brightness)
            if os.environ.get("SMARTAMP_DECK_AUTO_BRIGHTNESS") == "true":
                self._deck_auto = Switch(
                    next(keys), "stream_deck_auto_brightness", "Stream Deck auto brightness", "mdi:brightness-auto",
                    lambda auto: self._set_panel_brightness(auto=auto),
                    category=EntityCategory.CONFIG,
                )
                self.entities.append(self._deck_auto)

        music_level = Slider(
            next(keys), "volume", "Volume", "mdi:volume-high",
            lambda percent: self.audio.set_volume("music", percent),
        )
        self.entities.append(music_level)

        audio_config = read_json_object(os.environ.get("SMARTAMP_AUDIO_CONFIG", "/etc/smartamp/audio.json"))
        sources = audio_config.get("sources")
        inputs: dict[str, Switch] = {}
        for name, label, icon in (("aux", "AUX", "mdi:audio-input-stereo-minijack"), ("usb", "USB", "mdi:usb")):
            source = sources.get(name) if isinstance(sources, dict) else None
            if isinstance(source, dict) and "enabled" in source:
                inputs[name] = Switch(
                    next(keys), name, label, icon,
                    lambda enabled, name=name: self.audio.set_source_enabled(name, enabled),
                    category=EntityCategory.CONFIG,
                )
        self.entities.extend(inputs.values())

        # Only on a unit whose audio manager reads the room. The reading is
        # in dBFS at the assistant's capture source, not a sound pressure
        # level, so it carries no device class; its history is what the
        # unit's quiet and loud levels in inventory are chosen from.
        readings: dict[tuple[str, str], Sensor | Slider] = {}
        if os.environ.get("SMARTAMP_ROOM_NOISE") == "true":
            readings[("room_noise", "level")] = Sensor(
                next(keys), "room_noise", "Room noise", "mdi:waveform", "dBFS",
            )
            readings[("voice_bus", "boost")] = Sensor(
                next(keys), "voice_boost", "Voice boost", "mdi:account-voice", "%",
            )
            readings[("room_noise", "strength")] = Slider(
                next(keys), "noise_boost", "Noise boost", "mdi:tune-vertical",
                lambda percent: self.audio.set_noise_boost(percent),
                category=EntityCategory.CONFIG,
            )
        self.entities.extend(readings.values())
        self.audio = AudioLink(
            os.environ["SMARTAMP_AUDIO_SOCKET"], {"music": music_level, "voice": voice_level}, inputs, audio_output,
            readings,
        )
        self._sampler = Sampler(services, firmware)

    def _set_panel_brightness(self, **data: Any) -> None:
        if self._peripheral is not None:
            self._peripheral.emit_event_sync(PanelEvent.SET_BRIGHTNESS, data)  # type: ignore[arg-type]

    def set_panel(self, data: dict[str, Any]) -> None:
        state = data.get("state")
        if self._panel is not None and isinstance(state, str) and state in PANEL_STATES:
            self._panel.set(state)
        level = data.get("brightness")
        if self._deck_brightness is not None and type(level) is int and MIN_DECK_BRIGHTNESS <= level <= 100:
            self._deck_brightness.set(level)
        auto = data.get("auto")
        if self._deck_auto is not None and isinstance(auto, bool):
            self._deck_auto.set(auto)

    def attach(self, server: VoiceSatelliteProtocol, state: ServerState) -> None:
        """Hand the entities to a newly built protocol, once per connection."""
        self._peripheral = state.peripheral_api
        for entity in self.entities:
            entity.server = server
            if entity not in state.entities:
                state.entities.append(entity)
        if not self._started:
            self._started = True
            self.audio.start()
            self._sampler.start()


def install_ha_device_adapter() -> AudioLink | None:
    """Add the entities; answers with their connection to the audio manager."""
    try:
        device = Device()
    except Exception:  # pylint: disable=broad-exception-caught
        _LOGGER.warning("Smart Amp device entities are unavailable", exc_info=True)
        return None

    original_init = VoiceSatelliteProtocol.__init__

    def init(self: VoiceSatelliteProtocol, state: ServerState) -> None:
        original_init(self, state)
        device.attach(self, state)

    VoiceSatelliteProtocol.__init__ = init  # type: ignore[method-assign]

    original_handle_message = VoiceSatelliteProtocol.handle_message

    def handle_message(self: VoiceSatelliteProtocol, msg: message.Message) -> Iterable[message.Message]:
        yield from original_handle_message(self, msg)
        # Upstream has no buttons, so its router never passes a press on.
        if isinstance(msg, ButtonCommandRequest):
            for entity in device.entities:
                yield from entity.handle_message(msg)

    VoiceSatelliteProtocol.handle_message = handle_message  # type: ignore[method-assign]

    # The controller's panel report arrives as a command on the version 1
    # peripheral protocol, whose handler owns command dispatch in LVA 2.
    original_dispatch = PeripheralApiV1._dispatch_command  # pylint: disable=protected-access

    async def dispatch(self: PeripheralApiV1, raw: str) -> None:
        data = panel_report(raw)
        if data is None:
            await original_dispatch(self, raw)
        else:
            device.set_panel(data)

    PeripheralApiV1._dispatch_command = dispatch  # type: ignore[method-assign]  # pylint: disable=protected-access

    return device.audio
