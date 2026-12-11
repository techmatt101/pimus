"""The parsed epaper.json contract.

The file is generated from `roles/smartamp/templates/epaper.json.j2`, which
fills the panel's row in `vars/boards.yml` and the unit's rewired pins in. The
token is not in it: secrets reach the unit only as EPAPER_TOKEN in its
environment, loaded by systemd from /etc/smartamp/secrets.env.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping, cast


# A Floyd-Steinberg 800x480 PNG from the add-on is 100-200 KB; this leaves room
# for an undithered photograph while still refusing a body nobody meant to send.
DEFAULT_MAX_BYTES = 4 * 1024 * 1024


@dataclass(frozen=True)
class Pins:
    """BCM line numbers the driver claims, after any rewiring on the unit."""

    cs: int
    dc: int
    reset: int
    busy: int


@dataclass(frozen=True)
class EpaperConfig:
    # The Pimoroni module whose `Inky` class drives this panel.
    driver: str
    width: int
    height: int
    pins: Pins
    port: int
    # The shortest gap between two refreshes. A picture that arrives sooner
    # waits for it rather than being dropped, and a newer one replaces it.
    min_refresh_seconds: float
    # The driver's blend between its pure and its measured palette: 0 maps an
    # image already dithered to pure RGB colours one to one.
    saturation: float
    # Degrees clockwise a received picture is turned before it is shown, for
    # a panel mounted in portrait.
    rotation: int
    max_bytes: int

    @property
    def accepted_size(self) -> tuple[int, int]:
        """The picture size a sender must post, before rotation."""
        if self.rotation in (90, 270):
            return (self.height, self.width)
        return (self.width, self.height)

    @classmethod
    def load(cls, path: Path) -> EpaperConfig:
        return cls.from_mapping(json.loads(path.read_text(encoding="utf-8")))

    @classmethod
    def from_mapping(cls, raw: Mapping[str, Any]) -> EpaperConfig:
        resolution = cast(list[Any], raw["resolution"])
        pins = cast(Mapping[str, Any], raw["pins"])
        rotation = int(raw.get("rotation", 0)) % 360
        if rotation not in (0, 90, 180, 270):
            raise ValueError(f"rotation must be 0, 90, 180 or 270, not {rotation}")
        return cls(
            driver=str(raw["driver"]),
            width=int(resolution[0]),
            height=int(resolution[1]),
            pins=Pins(
                cs=int(pins["cs"]),
                dc=int(pins["dc"]),
                reset=int(pins["reset"]),
                busy=int(pins["busy"]),
            ),
            port=int(raw["port"]),
            min_refresh_seconds=max(0.0, float(raw.get("min_refresh_seconds", 180))),
            saturation=min(1.0, max(0.0, float(raw.get("saturation", 0.0)))),
            rotation=rotation,
            max_bytes=int(raw.get("max_bytes", DEFAULT_MAX_BYTES)),
        )
