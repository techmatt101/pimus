# Hardware

What to buy, what each part does, and the wiring rules that will bite you. The
settings named here are explained in [configuration](configuration.md).

## The parts list

| Part | Why | Where |
| --- | --- | --- |
| Raspberry Pi 5, Pi 4 Model B, or Pi Zero 2 W | Runs everything | [Pi 5](https://www.raspberrypi.com/products/raspberry-pi-5/) · [Pi 4 B](https://www.raspberrypi.com/products/raspberry-pi-4-model-b/) · [Zero 2 W](https://www.raspberrypi.com/products/raspberry-pi-zero-2-w/) |
| HiFiBerry DAC2 ADC Pro + AAmp60 | DAC with an analogue line-in, plus a bolt-on amplifier | [DAC2 ADC Pro](https://www.hifiberry.com/shop/boards/hifiberry-dac2-adc-pro/) · [AAmp60](https://www.hifiberry.com/shop/boards/aamp60/) |
| …or a HiFiBerry Amp100 | One board that is amplifier and DAC, no line-in | [Amp100](https://www.hifiberry.com/shop/boards/amp100/) |
| ReSpeaker XVF3800 USB 4-mic array | Wake word, far-field voice, echo cancellation, LED ring — see [XVF3800](xvf3800.md) | [Seeed](https://www.seeedstudio.com/ReSpeaker-XVF3800-USB-Mic-Array-p-6488.html) |
| …or a ReSpeaker Lite | Two-microphone array, echo cancellation, no ring — see [ReSpeaker Lite](respeaker-lite.md) | [Seeed](https://www.seeedstudio.com/ReSpeaker-Lite-p-5928.html) |
| Elgato Stream Deck+ *(optional)* | Keys, dials, and a touch strip | [Elgato](https://www.elgato.com/us/en/p/stream-deck-plus-black) |
| Pimoroni Inky Impression 7.3" *(optional)* | A 6-colour e-paper panel Home Assistant posts pictures to — see [E-paper panel](#e-paper-panel) | [Pimoroni](https://shop.pimoroni.com/products/inky-impression) |
| Passive speakers | The point of the whole thing | anywhere |
| DC supply for the amplifier | Feeds the Pi through the GPIO header too | see [Power](#power) |
| Self-powered USB hub | Required on a Pi Zero 2 W, useful anywhere | anywhere |

Also: a microSD card and a 64-bit Raspberry Pi OS Lite install (Trixie or newer
for Sendspin and the voice assistant; Bookworm works with both switched off).

## Which HiFiBerry board

`hifiberry_board` in each unit's `host_vars` names the fitted board, with no
shared default, because nothing can detect
it: the recipe sets `force_eeprom_read=0` so the chosen overlay wins over
whatever the HAT's EEPROM claims, and both boards enumerate as the same ALSA card.

| `hifiberry_board` | Board | Aux line-in | Amplifier mute |
| --- | --- | --- | --- |
| `dac2adcpro` | DAC2 ADC Pro with the AAmp60 amplifier on top | ✅ its ADC | — no control line |
| `amp100` | Amp100, amplifier and DAC in one | ❌ no ADC at all | ✅ `hifiberry_auto_mute` |

An Amp100 has no analogue input, so `smartamp_aux_enabled` is refused there, the
generated audio configuration carries no aux route, and the deck's AUX key draws
itself greyed out — the compiled layout needs no per-unit edit.

On the DAC2 ADC Pro the DAC and the ADC share one I2S link with the DAC as its clock, and the kernel driver for
the board (`hifiberry_dacplusadcpro`) runs the DAC's set-up whenever *either* direction is opened. Opening the
line-in while the DAC plays therefore rewrites the DAC's clock dividers and halts and resumes its clock
synchronisation under the music, which is a pop from the speakers; into a muted output it is silent. Traced on
office-amp (kernel 6.18, November 2026) and recorded by the microphone array: a click several hundred times the
room's background on every capture open under a playing tone, none when the device was still open from the last
five seconds, none once the capture was opened behind the output's mute. This is why the inputs app holds the
output shut while it starts the aux capture ([architecture](architecture.md)); nothing else on the board needs it.

The same board pops when its playback side is opened with nothing playing into it, which is what WirePlumber does
to every card as it starts, to find out what the card supports. The DAC's own mute (the switch on its `Digital`
control) is therefore off from boot until the audio manager has the output, and off again whenever it has none; see
[architecture](architecture.md). An Amp100 is muted through that probe by its own amplifier, and gets the same
treatment anyway.

The DAC2 ADC Pro has **no headphone output**: its only 3.5 mm jack is the aux
*input* (the headphone amplifier of the DAC2 Pro is what this board trades for
its ADC). Its RCA jacks and the header feeding the AAmp60 are the same 2.1 Vrms
line stage, so headphones plugged into the RCAs load the line and the speakers
genuinely get quieter — there is no jack detect, no output mux, and nothing
software can do about it. For private listening use a USB DAC dongle or a
headphone amplifier with a high-impedance input fed from the RCAs. The Pi's own
3.5 mm jack stays disabled (`dtparam=audio=off`): it is a PWM output with no jack
detection, and only one unit in the fleet even has one.

## Which microphone array

`respeaker_board` in each unit's `host_vars` names the array, with no shared
default, because the two need different capture channels and offer the Pi
different things. The ring follows the choice: `respeaker_led_enabled` is on
for an XVF3800 and off for a Lite, whose one LED the Pi can light only when
the board runs the [custom firmware](respeaker-lite.md#the-custom-firmware).

| `respeaker_board` | Array | Microphones | ASR channel | LED ring and listening ripples | `xvf_host` tuning | USB id |
| --- | --- | --- | --- | --- | --- | --- |
| `xvf3800` | ReSpeaker XVF3800 USB 4-Mic Array | 4, 360° beamforming | 1 | ✅ 12 LEDs, direction of arrival | ✅ | `2886:001a` |
| `lite` | ReSpeaker Lite | 2, directional | 0 | ❌ no ring; one LED on the custom firmware | ❌ readouts only, on the custom firmware | `2886:0019` |

Both are USB audio devices with an XMOS DSP that cancels the amp's own output
against the reference the audio manager plays back into them, so the voice
path, the ducking, and the deck behave the same on either. What a Lite unit
loses is the ring — voice-state feedback becomes the deck's job, with one LED
beside it on the custom firmware — and `make tune`'s way of measuring and
setting the DSP from the Pi. The device match, capture channel, USB
ids, and doctor check all follow from the row in
[`boards.yml`](../ansible/roles/smartamp/vars/boards.yml); the two guides are
[XVF3800](xvf3800.md) and [ReSpeaker Lite](respeaker-lite.md).

## Which Raspberry Pi

The board is read from `/proc/device-tree/model`. Everything it can do is
provisioned; anything it cannot is refused **by name** before provisioning
changes anything.

| | Pi 5 | Pi 4 Model B | Pi Zero 2 W |
| --- | --- | --- | --- |
| USB sound card (`usb_audio_gadget_enabled`) | ✅ | ✅ power-cut cable | ❌ only one data port |
| Sleep cuts USB power (`smartamp_sleep_usb_power_off`) | ✅ | ✅ VL805 fw `000137ad`+ | ❌ nothing to switch |
| Power button as sleep/wake toggle | ✅ | ❌ no button | ❌ no button |
| EEPROM power flags (`smartamp_power_off_on_halt`, `smartamp_wake_on_gpio`) | ✅ | ✅ | ❌ no bootloader EEPROM |
| `usb_audio_psu_max_current_ma` | ✅ | fixed ~1.2 A in hardware | n/a |

**Pi 4 B** switches VBUS through its VL805 hub across all four sockets at once,
but only on firmware `000137ad` or newer (`sudo rpi-eeprom-update`); older
firmware accepts the write and leaves the sockets lit. Its bootloader **ignores
`POWER_OFF_ON_HALT` whenever `WAKE_ON_GPIO` is set**, so the two are mutually
exclusive and preflight refuses the pair: keep `smartamp_wake_on_gpio` off for
the ~0W halt and start the board with a plug cycle, or keep GPIO3 as a wake path
and accept a halted board that never powers down. The same gap applies to sleep:
with the USB power-off flag on the deck is dark and **presence returning is the
only thing that wakes the board**.

**Pi Zero 2 W** has one micro-USB data port, so the deck, the ReSpeaker, and any
Ethernet adapter all arrive through a **self-powered hub** — which is also why it
cannot be a USB sound card. Nothing is switchable in sleep (the hub feeds the
devices), it boots from the card with no EEPROM at all, and its 512 MB is the
tightest RAM this stack runs in: leave `smartamp_zram_enabled` on.

Provisioning moves that port from Raspberry Pi OS's legacy `dwc_otg` driver to
the kernel's maintained `dwc2` (`usb_host_overlay` in the board's row). The
other boards' USB-A sockets are xHCI and have no such choice.

Its USB port does have the kernel's `disable` attribute, the one sleep writes on
the other boards, and it must not be used. Tried on `bedroom-amp` in November
2026, with the array plugged straight into the Pi, writing `1` to
`/sys/bus/usb/devices/usb1/1-0:1.0/usb1-port1/disable` took the array off the
bus and 0.3 W off the draw at the wall (4.5 W to 4.2 W: the array suspending,
still fed from the 5 V rail), and nothing but a reboot brought it back. The
`dwc_otg` driver it ran then accepts the `0` that should power the port again and
ignores it, rebinding the root hub fails with `can't set config #1, error -22`,
and rebinding the driver itself crashes it in the kernel and takes the whole
bus away. Cutting the array's power on a Zero would take hardware that switches
its 5 V, such as a hub with real per-port power switching. The saving this board
does have is the Amp100's mute line (`hifiberry_auto_mute`), 1.2 W on the same
amp.

The full capability table lives in
[`ansible/roles/smartamp/vars/boards.yml`](../ansible/roles/smartamp/vars/boards.yml).

## Power

⚡ Read this before switching the stack on.

Either amplifier board feeds the Pi from its own DC supply through the GPIO
header, so **size that supply for the whole stack**, not the amplifier alone. The
AAmp60's published power guarantee only covers Raspberry Pi models up to the Pi
4, and USB peripherals are tight either way: a Pi 5 exposes up to 1.6 A only with
a 5 A supply, and a Pi 4 B is fixed at roughly 1.2 A across all four USB-A ports.
Amplifier + XVF3800 + Stream Deck+ therefore needs validating on any board.

Run `sudo smartamp-doctor` on the Pi to read the throttle and under-voltage
flags, and add a powered USB hub if flags appear or USB devices reset. On a Pi
Zero 2 W the hub is mandatory and the budget is the hub's.

The bootloader power flags, standby, and what a halted board actually draws are
covered in [configuration → Power](configuration.md#power).

## Wiring the USB sound card

🔌 Turning on `usb_audio_gadget_enabled` makes the USB-C port a *peripheral*
port, so it can no longer be the PSU input — the Pi must be powered through the
HiFiBerry GPIO stack. Connect USB-C to the source computer; the USB-A ports stay
hosts for the ReSpeaker and the deck.

**On a Pi 4 B the host cable must have its power line cut.** That board wires
USB-C VBUS onto the same 5 V rail as the GPIO header with no PMIC to arbitrate,
so the computer and the amplifier would otherwise feed the rail against each
other. A Pi 5's PMIC arbitrates instead. A Pi Zero 2 W cannot do this at all, and
provisioning refuses the flag.

## E-paper panel

`epaper_board` in a unit's `host_vars` names a panel on the GPIO header, and
is empty for none. The panel shows what Home Assistant's TRMNL HA add-on posts
to it; [e-paper](epaper.md) covers the webhook and the add-on. bedroom-amp
carries one above its Amp100, on a stacking header extender.

| `epaper_board` | Panel |
| --- | --- |
| `inky_impression_7_3_spectra6` | Pimoroni Inky Impression 7.3" 2025 Edition (PIM773) |

| | Inky Impression 7.3" 2025 Edition |
| --- | --- |
| Panel | E Ink Spectra 6, 800x480, 127 PPI |
| Inks | black, white, red, green, blue, yellow |
| Active area / board | 160 x 96 mm / 174.2 x 123.2 mm |
| Full refresh | ~28 s; 20–35 s in practice, the driver waits up to 40 s |
| Power | Only while refreshing; the picture stays with the power off |
| Interface | SPI0 at 10 MHz, plus DC, RESET and BUSY lines; an ID EEPROM on I2C1 at 0x50 |
| Buttons | Four, A–D (on the back on boards made from November 2025) |
| Driver | Pimoroni [`inky`](https://github.com/pimoroni/inky) 2.7.1, `inky.inky_e673` |

The original 7.3" (PIM667, retired) is a 7-colour ACeP panel with a ~40 s
refresh and a different driver (`inky.inky_ac073tc1a`). It would need a row of
its own in `smartamp_epaper_boards`. The EEPROM tells them apart: display
variant 20 is the ACeP, and 22 or 26 is Spectra 6 (26 marks the AC-waveform
panels made from April 2026). Pimoroni's `inky.auto()` reads that, but it
cannot be told about a moved pin, so the inventory names the panel instead.

### Sharing the header with an Amp100

Both boards use the same 40-pin header (BCM numbering):

| BCM (pin) | Inky Impression 7.3" | HiFiBerry Amp100 |
| --- | --- | --- |
| 2, 3 (3, 5) | I2C1: the ID EEPROM at 0x50 | I2C1: the PCM5122 DAC at 0x4d |
| 4 (7) | — | amplifier mute |
| 8 (24) | SPI chip select, driven as a plain GPIO | — |
| 10, 11 (19, 23) | SPI0 MOSI, SCLK | — |
| **17 (11)** | **BUSY**, an input: the panel holds it low while it refreshes | **power-stage reset**, an output the kernel driver claims at boot |
| 18–21 (12, 35, 38, 40) | — | I2S |
| 22 (15) | DC (data/command) | — |
| 27 (13) | RESET | — |
| 5, 6, 16, 24 (29, 31, 36, 18) | buttons A–D | — |

The shared I2C bus is fine, because the two chips have different addresses.
The DAC2 ADC Pro uses I2S and I2C only, so it shares nothing with the panel.

**GPIO17 is the clash.** `hifiberry_dacplus` takes the Amp100's reset line as
an output when the card loads. Two things then go wrong:

- **The driver will not start.** Pimoroni's driver finds the line already
  claimed and stops with "Busy: … currently claimed".
- **Refreshes would reset the amp.** Even if the driver started, the panel
  pulls the line low for half a minute on every refresh, which drags the
  amplifier into reset mid-song.

The fix is a wire, not software. 🔧 Before you start, turn the amp off at its DC supply:

1. On the extender, isolate header pin 11 between the Pi side and the panel:
   clip it, or bend it out so it misses the panel's socket. The Amp100 must keep
   its own pin 11.
2. Jumper the panel's pin 11 socket to header pin 37, GPIO26. GPIO26 is free on
   both boards. Do not use GPIO19: a forum fix suggests it, but it is the
   Amp100's I2S word clock. GPIO 12, 13, 23 and 25 are also free if 26 is taken.
3. With a meter on continuity, check two things. The panel's pin 11 should reach
   the Pi's pin 37 and not its pin 11. The Pi's pin 11 should still reach the
   Amp100.
4. Record the move in the unit's `host_vars`:

   ```yaml
   epaper_board: inky_impression_7_3_spectra6
   epaper_pins:
     busy: 26
   ```

Each HiFiBerry row in `roles/smartamp/vars/boards.yml` lists the lines it
holds, in `gpio_claims`. Preflight refuses a panel whose lines meet them, and
names the line to move. An Amp100 unit cannot be provisioned with the panel
until `epaper_pins` says where BUSY went. Software cannot see whether the pin
was really cut; only step 3 checks that.

The panel needs SPI0 with its chip select left free (`dtparam=spi=on`,
`dtoverlay=spi0-0cs`). Provisioning writes those lines to `config.txt` in its
own block and reboots once. A unit whose panel is removed (`epaper_board: ""`)
loses the block, the service, and the driver again. The panel draws little
except while refreshing, so it needs no change to the power budget.

## Data sheets and upstream

- [HiFiBerry DAC2 ADC Pro data sheet](https://www.hifiberry.com/docs/data-sheets/datasheet-studio-dac-adc/)
- [HiFiBerry AAmp60 data sheet](https://www.hifiberry.com/docs/data-sheets/datasheet-aamp60/)
- [HiFiBerry Amp100 data sheet](https://www.hifiberry.com/docs/data-sheets/datasheet-amp100/)
- [HiFiBerry driver configuration on the Pi 5](https://www.hifiberry.com/blog/dac-pro-dac2-pro-dac-adc-pro-on-pi5/)
- [ReSpeaker XVF3800 guide and host controls](https://wiki.seeedstudio.com/respeaker_xvf3800_introduction/)
- [XMOS XVF3800 datasheet and user guide](https://www.xmos.com/documentation/XM-014888-PC/html/modules/fwk_xvf/doc/datasheet/02_overview.html)
  — the chip inside the ReSpeaker; distilled for this project in [xvf3800.md](xvf3800.md)
- [ReSpeaker Lite getting started](https://wiki.seeedstudio.com/reSpeaker_usb_v3/)
  and [firmware repository](https://github.com/respeaker/reSpeaker_Lite)
  — the two-microphone array; distilled in [respeaker-lite.md](respeaker-lite.md)
- [Pimoroni Inky library](https://github.com/pimoroni/inky) (`inky_e673.py` holds the
  pins and the busy wait) and [Inky Impression pinout](https://pinout.xyz/pinout/inky_impression)
- [HiFiBerry GPIO usage](https://www.hifiberry.com/docs/hardware/gpio-usage-of-hifiberry-boards/)
  and the kernel's [`hifiberry-amp100` overlay](https://github.com/raspberrypi/linux/blob/rpi-6.12.y/arch/arm/boot/dts/overlays/hifiberry-amp100-overlay.dts)
  (mute on GPIO4, reset on GPIO17)
- [TRMNL HA](https://github.com/usetrmnl/trmnl-home-assistant) — the add-on that
  renders the e-paper panel's pictures; see [epaper.md](epaper.md)
- [Linux Voice Assistant](https://github.com/OHF-Voice/linux-voice-assistant)
- [Raspberry Pi OTG white paper](https://pip-assets.raspberrypi.com/categories/685-app-notes-guides-whitepapers/documents/RP-009276-WP-1-Using%20OTG%20mode%20on%20Raspberry%20Pi%20SBCs)
