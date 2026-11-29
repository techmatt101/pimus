# ReSpeaker Lite

The second microphone array this recipe supports, chosen per unit with
`respeaker_board: lite`. office-amp carries one, fitted in November 2026; this
page is what to expect of it, and what the switch gives up against the
[XVF3800](xvf3800.md).

The Seeed ReSpeaker Lite is an XMOS XU316 running XMOS's far-field voice
firmware for two PDM microphones, with a TLV320AIC3204 codec driving a JST
speaker connector and a 3.5 mm jack, one WS2812 LED, a mute button with a red
indicator, and a user button. Seeed ships it with two firmware families: an
I2S build for a XIAO ESP32-S3 riding on the board, and a USB build that makes
it a UAC2 sound card. Only the USB build is any use to a Pi, and it is the
default one; the I2S build's I2C command service does not exist over USB.

## What the Pi sees

One USB audio device, ids `2886:0019`, product string `ReSpeaker Lite`, at
16 kHz. The current USB firmware is v2.0.7 (`ffva_ua`).

| Endpoint | Channels | What it carries |
| --- | --- | --- |
| Capture | 2 | Channel 0 is the processed output: echo cancellation, interference cancellation, noise suppression, and gain control. Channel 1 is one raw microphone. |
| Playback | 2 | Whatever the Pi plays is the DSP's far-end echo reference, and is also played out of the speaker connector or the jack. |

The voice capture loopback therefore lifts capture channel 0 into the mono
`smartamp_voice_capture` source (the XVF3800 uses channel 1), and the audio
manager's AEC reference loopback lands on the same playback sink it would on
an XVF3800. Nothing in the audio manager, the PipeWire configuration, or the
voice assistant branches on which array is fitted; the difference is entirely
in the `boards.yml` row that inventory reads its defaults from.

There is no host control over USB. The DSP's parameters cannot be read or
tuned from the Pi, so `xvf_host` is not installed, and the WS2812 is released
by the USB firmware at boot (v2.0.6 and later), so nothing on the Pi can light
it. `respeaker_led_enabled` is therefore off on a unit with a Lite, and
preflight refuses one that turns it on; voice-state feedback is the Stream
Deck's alone.
The listening ripples that follow a talker round the XVF3800's ring have no
equivalent either, because the Lite reports no direction of arrival.

## Switching a unit

In the unit's `host_vars`:

```yaml
respeaker_board: lite
```

That one line is the switch. The ring's flag and the firmware pin both follow
the array: `respeaker_led_enabled` is off for a Lite, and
`respeaker_firmware_version` is the `lite` entry of
`respeaker_firmware_versions` in `all.yml`, since the two arrays share no
versions. Take out any `respeaker_led_enabled: true` the unit set for its old
array, which preflight would refuse. Then `make provision LIMIT=<unit>`. Provisioning removes the XVF3800 host tool
and its udev rule, points the device match and the capture channel at the Lite,
and `smartamp-doctor` looks for `2886:0019` on the bus. Placement matters more
than on the four-microphone array: the Lite is directional, so face the
microphones at the room and away from the speakers.

The processed channel is at the mercy of the same wake-word threshold as the
XVF3800's ASR stream, so the [wake word over music](xvf3800.md#wake-word-over-music)
levers apply unchanged; they are voice assistant preferences, not array
settings.

## Echo cancellation caveat

Seeed states the AEC is active in the USB firmware and needs no enabling, and
their own recordings show it working. Several users on Seeed's forum, testing
with a speaker on the board's own connector, report the processed channel
cancelling nothing at all on v2.0.6 and v2.0.7. Nobody has measured it on an
amp yet. When a Lite is first fitted, run the same noise test the XVF3800 gets,
minus the convergence flag the Lite cannot report: play noise, record both
capture channels, and compare how much of the noise the processed channel
removes against the raw one. If it removes little, the reference path is the
first suspect (the `aec_reference` section of the status file, and headphones
in the Lite's jack should carry the music), and the firmware is the second.

## Firmware

Seeed publishes the USB firmware as a DFU image in the
[reSpeaker_Lite](https://github.com/respeaker/reSpeaker_Lite) repository and
flashes it with `dfu-util`; the board must be on the USB-C port beside the
3.5 mm jack for that, which is the port a Pi uses it through anyway.

A Lite's firmware is pinned, checked, and flashed exactly as
[an XVF3800's is](xvf3800.md#firmware), with the same four commands:
the `lite` entry of `respeaker_firmware_versions` in `all.yml` names the
version, `make update-versions` checksums the USB image Seeed publishes (one today,
v2.0.7; the I2S builds are left out), the end of a provision and
`smartamp-doctor` warn when the array reports something else, and
`make firmware LIMIT=<unit>` flashes it with Seeed's documented
`dfu-util -R -e -a 1 -D <image>`. The Lite has no host control to ask, but it
does not need one: the checks read the version from the USB descriptor's
`bcdDevice`, which Seeed's DFU guide shows as `ver=0205` on v2.0.5 and
`dfu-util -l` prints. There is no `make tune` to follow a Lite's flash, since
its DSP cannot be measured from the Pi.

office-amp's Lite arrived on v2.0.5 and was flashed to v2.0.7 this way in
November 2026. What that run showed:

- The descriptor reads as Seeed's guide says: `bcdDevice` was `0205` before
  and `0207` after, so the one version reader serves both arrays.
- `-R` restarts the Lite into the new image, although Seeed's guide says to
  restart the board by hand: the array was back on the bus on v2.0.7 within a
  few seconds, with nothing unplugged. If a flash does end with the array
  still on its old version, unplug it, plug it back in, and run `make doctor`.
- Flash after the provision that switches the unit, not before. A Pi still
  provisioned for an XVF3800 has no voice input for the assistant to wait
  for, so `make firmware` flashes the Lite and then fails starting the
  assistant again (`Audio routing did not become ready within 60s`). The
  flash itself is good; `make provision LIMIT=<unit>` is what brings the
  assistant back.

One thing is still untried: a board on the I2S build is not a sound card, and
may not report a version the checks recognise. Seeed says the USB build is the
default on a bare Lite, and that the XIAO ESP32-S3 needs the I2S one, so a
board bought with a XIAO fitted may arrive on I2S and need its first flash
done by hand from the guide.

If a unit's Lite is on an older build, note that v2.0.6 is where the LED was
released and v2.0.7 adds support for a newer flash part; the wiki's FAQ says a
board that does not appear as a sound device at all is on the I2S build or
below v2.0.5. Seeed has removed the older USB images from the repository, so
v2.0.7 is the only version that can be pinned.

## References

- [Getting Started with reSpeaker Lite](https://wiki.seeedstudio.com/reSpeaker_usb_v3/)
  — the product, pinout, specification, and the DFU procedure.
- [reSpeaker_Lite on GitHub](https://github.com/respeaker/reSpeaker_Lite)
  — firmware images, the changelog, and the I2C command service the I2S build
  exposes (not available over USB).
- [Respeaker Lite AEC support](https://forum.seeedstudio.com/t/respeaker-lite-aec-support/283114)
  — the forum thread with Seeed's channel layout answer and users' AEC
  reports.
- [ReSpeaker XVF3800](xvf3800.md) — the other array, and the wake-word and
  measurement notes that apply to both.
