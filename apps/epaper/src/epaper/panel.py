"""The panel itself: Pimoroni's driver, behind the one method the daemon uses.

This is the only module that imports `inky` or Pillow, and it does so by name
at run time, so the type check and the tests never need either: both are
installed on the Pi alone (tasks/epaper.yml). `inky.auto()` is not used. It
reads the panel's EEPROM to choose a driver but takes no pin overrides, and on
an Amp100 the BUSY line has to move off GPIO17 (docs/hardware.md), so the
inventory names the panel and its pins and the driver is built directly.
"""

from __future__ import annotations

import importlib
import io
import logging
from typing import Any, Protocol

from .config import EpaperConfig


LOG = logging.getLogger(__name__)


class Panel(Protocol):
    def show(self, png: bytes) -> None:
        """Decode a PNG and refresh the panel with it, blocking until done."""
        ...


class InkyPanel:
    def __init__(self, config: EpaperConfig) -> None:
        self._config = config
        self._image: Any = importlib.import_module("PIL.Image")
        driver: Any = importlib.import_module(config.driver)
        pins = config.pins
        self._display: Any = driver.Inky(
            resolution=(config.width, config.height),
            cs_pin=pins.cs,
            dc_pin=pins.dc,
            reset_pin=pins.reset,
            busy_pin=pins.busy,
        )
        # Claims the GPIO lines now rather than at the first picture, so a pin
        # something else holds (the Amp100's GPIO17) fails the unit at start,
        # where the journal and smartamp-doctor show it, not an hour later.
        # Resetting the controller leaves the picture on the glass alone.
        self._display.setup()
        LOG.info(
            "%s %dx%d ready (cs %d, dc %d, reset %d, busy %d)",
            config.driver, config.width, config.height,
            pins.cs, pins.dc, pins.reset, pins.busy,
        )

    def show(self, png: bytes) -> None:
        image: Any = self._image.open(io.BytesIO(png))
        image.load()
        if self._config.rotation:
            # Pillow turns anticlockwise; the setting is clockwise.
            image = image.rotate(-self._config.rotation, expand=True)
        self._display.set_image(image.convert("RGB"), saturation=self._config.saturation)
        # Blocks for the whole refresh, 20-40 seconds on a Spectra 6 panel.
        self._display.show()
