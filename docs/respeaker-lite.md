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
| Capture | 2 | Both channels are the same processed output: echo cancellation, interference cancellation, noise suppression, and gain control. There is no raw microphone on either. |
| Playback | 2 | Whatever the Pi plays is the DSP's far-end echo reference, and is also played out of the speaker connector or the jack. |

The two capture channels are one signal twice. Seeed's forum answer describes
channel 1 as a raw microphone, but a recording from office-amp on v2.0.7 has
the two sample for sample identical, and the firmware's source says why:
`usb_audio.c` in Seeed's `sln_voice_respeaker_lite` fills both from the
pipeline's first output ("Output proc0 and proc0"), with the processed-plus-
microphone pair left as a commented-out test line.

The voice capture loopback lifts capture channel 0 into the mono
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
microphones at the room and away from the speakers. The printed
[desk stand](../cad/respeaker-lite/README.md) holds it upright, with the
microphones tilted 20° up at someone seated.

The processed channel is at the mercy of the same wake-word threshold as the
XVF3800's ASR stream, so the [wake word over music](xvf3800.md#wake-word-over-music)
levers apply unchanged; they are voice assistant preferences, not array
settings.

## Echo cancellation caveat

Seeed states the AEC is active in the USB firmware and needs no enabling, and
their own recordings show it working. Several users on Seeed's forum, testing
with a speaker on the board's own connector, report the processed channel
cancelling nothing at all on v2.0.6 and v2.0.7. Nobody has measured it on an
amp yet, and it cannot be measured the way the XVF3800's is: with no raw
microphone on the device there is nothing to compare the processed channel
against, so a test that sets channel 1 beside channel 0 reads 0 dB whatever
the canceller is doing. `make listen` still makes that comparison on a Lite:
its wake counts and transcripts stand, and its figures for speech over music
before and after the array mean nothing there.

What can be measured from the Pi is the processed channel with the reference
and without it: the same sound played twice, once with the echo reference
reaching the Lite and once with it withheld, and the difference between the
two recordings is what the canceller removes. `make tune LIMIT=<unit>` does
exactly that as its reference check ([e2e](e2e.md#tuning-the-echo-canceller)),
which is the whole of a Lite's run: two minutes, with a music-like programme
rather than steady noise, which the noise suppressor removes on its own. If
the difference is small, the reference path is the first suspect (the `aec_reference` section of
the status file, and headphones in the Lite's jack should carry the music),
and the firmware is the second.

The path itself is right on office-amp (November 2026): the output's monitor
is looped into the Lite's playback sink at unity on both channels, and
capture channel 0 reaches the assistant through `smartamp_voice_capture`.

### Measured on office-amp, 29 and 30 November 2026

Firmware v2.0.7. `make listen` with a second loudspeaker speaking "Okay Nabu"
six times a scene in macOS's voices, the same loudspeaker, placement and
volume the XVF3800 was measured with two days earlier, and the amp playing
the synthetic programme: the wake ladder of
[e2e](e2e.md#the-wake-ladder), run as `--scenes wake-quiet,wake-music` with
`--width 0` for the mono column before `--ladder` existed.

**It wakes over music up to a music level of 40%, about half the time at
50%, and hardly at all at 60%.** Every wake's follow-up was understood.

| Music level | Mono music | Stereo music | Stereo, repeated | Stereo, reference withheld |
| --- | --- | --- | --- | --- |
| Quiet | 6 of 6 | 6 of 6 | 6 of 6 | 6 of 6 |
| 20% | 6 of 6 | 6 of 6 | | |
| 30% | 6 of 6 | 6 of 6 | | |
| 40% | 6 of 6 | 6 of 6 | 6 of 6 | 3 of 6 |
| 50% | 2 of 6 | 4 of 6 | 4 of 6 | 1 of 6 |
| 60% | 0 of 6 | 1 of 6 | 1 of 6 | 1 of 6 |

The XVF3800 woke 11 of 15 over stereo music at 60% in the same room in
ElevenLabs' voices, and 7 of 8 in macOS's, with the phrase 5 to 7 dB over the
music where the assistant listens; the Lite's phrases sat level with the
music there.

**The canceller works, and is worth 6 to 9 dB while it does.** With the
reference withheld (its sink's node muted for the run, as `make tune` does
it) the phrase stood 0 to 3 dB over the music at 40% where it had stood 9 to
11 dB over with the reference, and about level at 50% where it had stood 6 dB
over. At 60% the reference made a decibel or two of difference: whatever the
canceller gives has run out by then. The repeat of the stereo run missed the
same two phrases at 50% as the first, so the test repeats.

Why it runs out is not known. What the firmware's source says about that part
of the pipeline (`audio_pipeline_t1.c` and `_t0.c` under
`modules/audio_pipelines/reference/adec_alt_arch` in
[sln_voice_respeaker_lite](https://github.com/respeaker/sln_voice_respeaker_lite)):

- The delay between the reference and the echo is estimated once, the first
  time after power-up that the reference carries sound, and held until the
  next power-up: automatic delay control is switched off and one cycle is
  forced. office-amp cuts the array's power whenever the room empties, so
  every wake is a new estimate, made on whatever plays first.
- While the reference is active the canceller runs on one microphone, and the
  two-microphone interference canceller is bypassed. Over music the Lite is a
  one-microphone device with an echo canceller.
- The canceller takes two reference channels, where the XVF3800 takes one.
  The audio manager sends both arrays the same mono mix.
- Nothing can be read back: not the delay it chose, not whether the estimate
  succeeded, not how well it has converged.

**The level check of `make tune` does not work on this array.** Its reference
check compares how loud the processed output is with the reference and
without it, and the Lite's own gain moves by ten decibels between identical
takes: the same programme at the same level came back anywhere from −41 to
−31 dBFS with the reference withheld. On the 29th it read 0.3 dB of
difference, and on the 30th 16 dB *louder* with the reference, on an array
the wake test shows cancelling 6 to 9 dB. The ratio of speech to music does
not depend on the array's gain, which is why `make listen` is the test to
believe here. The `--headrooms` sweep run on the 30th (480 to 5760 frames,
nothing over 2 dB) is void for the same reason and one more: it moved the
output's timing after the Lite had already fixed its delay for that power-up.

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
`dfu-util -l` prints. A Lite's flash has no registers to re-measure, so
`make tune` after it is only its reference check: worth running, since a new
firmware is a new canceller, but nothing in inventory depends on it.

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
