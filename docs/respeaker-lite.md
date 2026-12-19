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

Seeed's USB firmware gives the Pi a sound card and nothing else. office-amp's
board runs a [custom build](#the-custom-firmware) of the same source that
also answers control requests over USB, which is what lets the Pi light its
LED and read its echo canceller. This page says which firmware each statement
is true of.

## What the Pi sees

One USB audio device, ids `2886:0019`, product string `ReSpeaker Lite`, at
16 kHz, on either firmware. Seeed's current USB firmware is v2.0.7
(`ffva_ua`); the custom build reports 3.x.

| Endpoint | Channels | What it carries |
| --- | --- | --- |
| Capture | 2 | Both channels are the same processed output: echo cancellation, interference cancellation, noise suppression, and gain control. On Seeed's firmware there is no raw microphone on either; the custom firmware can put one on a channel when asked, and rests with both processed. |
| Playback | 2 | Whatever the Pi plays is the DSP's far-end echo reference, both channels of it, and is also played out of the speaker connector or the jack. |

On Seeed's firmware the two capture channels are one signal twice. Seeed's
forum answer describes
channel 1 as a raw microphone, but a recording from office-amp on v2.0.7 has
the two sample for sample identical, and the firmware's source says why:
`usb_audio.c` in Seeed's `sln_voice_respeaker_lite` fills both from the
pipeline's first output ("Output proc0 and proc0"), with the processed-plus-
microphone pair left as a commented-out test line.

The voice capture loopback lifts capture channel 0 into the mono
`smartamp_voice_capture` source (the XVF3800 uses channel 1), and the audio
manager's AEC reference loopback lands on the same playback sink it would on
an XVF3800, in stereo where the XVF3800 is sent a mono mix
([why](#measured-on-9-december-2026-on-the-custom-firmware)). Nothing in the
audio manager, the PipeWire configuration, or the
voice assistant branches on which array is fitted; the difference is entirely
in the `boards.yml` row that inventory reads its defaults from.

On Seeed's firmware there is no host control over USB. The DSP's parameters
cannot be read or tuned from the Pi, and the WS2812 is released
by the USB firmware at boot (v2.0.6 and later), so nothing on the Pi can light
it. `respeaker_led_enabled` is therefore off on a unit with a Lite unless its
`host_vars` turns it on, which is only worth doing on the custom firmware;
without it voice-state feedback is the Stream Deck's alone. `xvf_host` is not
installed for either firmware: it speaks to the XVF3800 only.
The listening ripples that follow a talker round the XVF3800's ring have no
equivalent on any firmware, because the Lite reports no direction of arrival.

`smartamp_voice_noise_boost_enabled`, which has the assistant speak up in a
noisy room ([configuration](configuration.md#speaking-up-in-a-noisy-room)), is
refused on a Lite by preflight. It reads how loud the capture is, and the
Lite's output is noise-suppressed and levelled by its own gain control: on
Seeed's firmware the same room read ten decibels apart between identical
takes. The custom firmware's output has not been measured for it; its row's
`fixed_gain_capture` is what would change if it were.

## Switching a unit

In the unit's `host_vars`:

```yaml
respeaker_board: lite
```

That one line is the switch. The ring's flag, the echo reference's channel
count and the firmware pin all follow
the array: `respeaker_led_enabled` is off for a Lite, the reference is
stereo, and
`respeaker_firmware_version` is the `lite` entry of
`respeaker_firmware_versions` in `all.yml`, since the two arrays share no
versions. Take out any `respeaker_led_enabled: true` the unit set for its old
array, unless the Lite runs the custom firmware. Then `make provision LIMIT=<unit>`. Provisioning removes the XVF3800 host tool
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

## The custom firmware

office-amp's Lite runs a build of Seeed's published source
([sln_voice_respeaker_lite](https://github.com/respeaker/sln_voice_respeaker_lite))
with vendor control requests added, version 3.4.0 since 9 December 2026. It
is kept in its own repository, `respeaker-lite-firmware`, whose `README.md`
holds the command table this side is written against. With no request sent
it behaves as Seeed's does, apart from giving up an echo-delay estimate that
finds no echo after ten seconds. What it adds:

| | Seeed v2.0.7 | Custom 3.4.0 |
| --- | --- | --- |
| The LED | Dark; nothing can light it | One colour, a brightness, on or off |
| The echo canceller's delay | Estimated once a power-up, unreadable | Readable, settable, and estimated again on request |
| How well the canceller is doing | Unreadable | Echo reduction in dB, a converged flag that is not held, the reference's and microphone's levels |
| The capture channels | Processed on both | Either can carry a raw microphone, the reference, or the canceller's output |
| The gain control | Unreadable | Readable and settable; the mute button's state too |

The requests are the XVF3800's framing (endpoint 0, `bRequest` 0, the
resource in `wIndex`, the command in `wValue`, a status byte before a read's
values), with the XVF3800's own numbers where a command means the same and
resource 100 for the rest. Nothing is stored on the board: every setting is
back at its default after a power cycle, and the amp cuts the array's power
whenever the room empties. A write is acknowledged even when the firmware
refuses it, so anything that matters is read back.

What Pimus does with it:

- **The LED.** With `respeaker_led_enabled: true` in the unit's `host_vars`,
  the controller shows the voice state on the board's one LED
  (`apps/controller/src/voice/lite-device.mts`). The faces are the ring's
  own, from `voice/led-states.mts`: the LED is the first of the twelve each
  face paints, so a pulse pulses, a spinning face blinks in its two colours
  as the comet passes, and idle is dark. While the assistant listens the LED
  swells with the firmware's voice detector (`AGC_VOICE`) where the ring
  rides the XVF3800's speech energy. The controller asks for the firmware's
  version first; on Seeed's firmware every request stalls, the controller
  logs that the board refuses host control (once, then every half minute),
  asks again every five seconds, and the LED stays dark. The red mute indicator is the board's own
  and is not the Pi's to drive.
- **The echo reference in stereo.** See the measurements below.
- **The doctor.** `smartamp-doctor` prints the firmware's version, the delay
  and how it was arrived at, the echo reduction while something plays, the
  gain, and the mute button, and fails if the channel the assistant records
  has been left on a diagnostic source. It reads them with
  `/opt/smartamp/smartamp_lite_control.py`, which only reads and can be run
  by hand: `sudo /opt/smartamp/smartamp_lite_control.py AEC_ERLE_DB`.
- **Nothing is written at power-up but the LED.** The measurements below
  found no setting worth pinning: the board's own delay estimate succeeded
  on every power-up, and a delay of 0 did as well.

What it does not do yet: `make tune` and `make listen` still treat a Lite as
having no microphone before its canceller, although the custom firmware can
supply one; and the firmware's image is not pinned, because it has no
release to pin. `respeaker_firmware_versions.lite` still names Seeed's
v2.0.7, so office-amp's `host_vars` turns the comparison off
(`respeaker_firmware_check: false`, since 9 December 2026): a provision and
the doctor show that the board reports 3.4.0 and say nothing about the pin.
`make firmware LIMIT=office-amp` does not read that flag and would put
Seeed's firmware back.

## Echo cancellation caveat

Seeed states the AEC is active in the USB firmware and needs no enabling, and
their own recordings show it working. Several users on Seeed's forum, testing
with a speaker on the board's own connector, report the processed channel
cancelling nothing at all on v2.0.6 and v2.0.7. On Seeed's firmware it cannot
be measured the way the XVF3800's is: with no raw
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

### Measured again on 6 December 2026

The same ladder (`make listen --ladder`, macOS voices, "Okay Nabu", the same
loudspeaker at the same volume), with Linux Voice Assistant 2.1.0 and the
array powered two hours earlier:

| Music level | Mono, 30 Nov | Mono, 6 Dec | Stereo, 30 Nov | Stereo, 6 Dec | Stereo, 6 Dec, reference withheld |
| --- | --- | --- | --- | --- | --- |
| Quiet | 6 of 6 | 6 of 6 | 6 of 6 | 6 of 6 | 6 of 6 |
| 40% | 6 of 6 | 6 of 6 | 6 of 6 | 5 of 5 (one busy) | 4 of 6 |
| 50% | 2 of 6 | 6 of 6 | 4 of 6 | 6 of 6 | 0 of 6 |
| 60% | 0 of 6 | 5 of 6 | 1 of 6 | 3 of 6 | 0 of 6 |

Where the assistant listens, the phrase stood 7 to 18 dB over the music with
the reference and −1 to +4 dB over it without: the canceller was worth 8 to 10
dB, where on 30 November it was worth 6 to 9 dB and had run out by 60%. Every
follow-up but one ("Never hide.") was understood.

The voice assistant's version does not explain it: these margins are read off
the array's own output, before Linux Voice Assistant has anything to do with
it. The guess made at the time was the one the firmware's source points at,
the delay estimated once a power-up from the first sound the array is sent,
landing better this time than on 30 November. The custom firmware made that
readable, and [six power-ups on 9 December](#measured-on-9-december-2026-on-the-custom-firmware)
do not support it: every estimate succeeded, and the two delays it landed on
cancelled alike. What differed between the two days is still not known.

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

### Measured on 9 December 2026, on the custom firmware

Firmware 3.4.0, read through its own requests while the amp played the
synthetic programme at a music level of 40% through the music bus, as
`make listen` plays it. Everything here was measured on office-amp unless it
says it was read from source. The array had been moved since the ladders
above, so its wake counts do not compare with theirs.

**The Pi's two sound cards run on one clock.** The firmware's own tests,
playing to the two cards from two `aplay` processes, had them 150 parts per
million apart and the canceller held to 6 dB by it. Under PipeWire, with the
reference on capture channel 0 and a raw microphone on channel 1, the echo's
lag behind the reference stayed at 36 samples for 75 s: a drift of under one
part per million. The HiFiBerry is the graph's clock driver and the Lite's
playback follows it, so nothing needs changing there.

**The board is ready 1.2 s after its power returns, and its delay estimate
works.** Across six USB power cycles, three with music already playing and
three with the music started 15 s after, the firmware's version and the
canceller's readouts answered at the first request, 1.2 to 1.5 s after the
ports were switched on. Every estimate finished (2 to 6 s of music), at
−480 samples five times and −240 once, and the echo reduction was the same
at either. Fixing the delay at 0 or at −480 by hand gave what the estimate
gave, so a failed estimate, which leaves the delay at 0, costs nothing on
this amp, and there is no delay worth pinning.

**A mono reference was what limited it on stereo music.** The canceller
runs one microphone against two reference channels while music plays
(`num_x_channels = 2` in the firmware's pipeline: read from source), and the
audio manager sent it the mono mix it sends the XVF3800. Echo reduction
(`AEC_ERLE_DB`, the median of 20 s after the canceller settled):

| Programme | Mono reference | Stereo reference |
| --- | --- | --- |
| The same on both channels (`--width 0`) | 25 dB | 22 dB |
| A typical mix (`--width 0.5`) | 9.5 dB | 21 to 26 dB |
| Two unrelated channels (`--width 1`) | 4 to 5 dB | 17 dB |

So a Lite is sent the room's playback in stereo (`reference_channels: 2` in
its `boards.yml` row, `echo_reference.channels` in `audio.json`). The stereo
canceller takes longer to settle after a change: the first half-minute on
the stereo reference read 3 to 13 dB and rising, where every later reading
was over 17.

**Reading the board does not disturb it, as far as was checked.** 499 of 499
reads of the voice detector at 25 a second were answered, the slowest in
4 ms, with no error counted on the capture stream. Dropouts at the USB
packet level were not looked for under Pimus; the firmware's own tests
looked for them with the LED written fifty times a second and found none.

Three things were seen once and not explained or not measured:

- With the delay at 0 from the firmware's bench tests and the mono reference
  on fully-wide music, the canceller read 0.1 dB for 45 s and its filter did
  not move, before the first power cycle. The same delay cancelled normally
  when written later.
- The gain control was anywhere from 85 to 1000 between otherwise identical
  takes. That is the ten-decibel swing the November tests ran into; the
  firmware can now hold or cap it (`PP_AGCONOFF`, `PP_AGCMAXGAIN`), and
  whether the wake word is better for it has not been tried.
- A request that Seeed's firmware refuses is expected to reach the
  controller as libusb's stall error; that is read from the usb library's
  source, since no board here runs Seeed's firmware now.

**With the stereo reference it woke every time to a music level of 60%.**
`make listen --ladder --levels 50,60`, macOS voices, "Okay Nabu", this
computer's loudspeaker at volume 88, the array powered 36 minutes earlier:

| Music level | Mono music | Stereo music (`--width 0.5`) |
| --- | --- | --- |
| Quiet | 6 of 6 | 6 of 6 |
| 50% | 6 of 6 | 6 of 6 |
| 60% | 6 of 6 | 6 of 6 |

Every follow-up was understood, and after each scene's first phrase the wake
phrase stood 6 to 16 dB over the music where the assistant listens. The
array stood somewhere else than for the ladders above, and no ladder was run
on the mono reference from this position, so the table does not say how much
of this is the reference and how much the placement; the echo-reduction
figures above, taken minutes apart at one position, are the comparison of
the two references.

### The output headroom and lip sync

The 1920 frames of output headroom in `all.yml` exist so an XVF3800's
reference reaches it before the echo (docs/xvf3800.md). The Lite estimates its
own delay. The headroom cost 40 ms on everything the amp played.
On 15 December 2026 a computer playing over the USB gadget was timed
with a microphone against its own headphone DAC, chirps through each, eight a
side: office-amp arrived 62.5 ms later (±3 ms), and video showed it on lips.
office-amp now runs `smartamp_output_headroom_frames: 0`, and the same test
put it 19.8 ms behind the headphones, its output queue down from about 2600
frames to 550 to 970. The effect on wake words over music still needs
`make listen` at 0. If recognition suffers, try 480 frames and measure again.

The headphone comparison depends on the Windows driver. With the FiiO
driver installed the gap was 28.5 ms. Neither gap isolates the Pi. The
absolute chirp timings also include the recording device and the stream
timestamps. Discard missed startup chirps and compare repeated runs.

To check the two loopbacks together, record the gadget's first capture port
and the HiFiBerry's left monitor port into separate channels of **one**
unconnected stereo `pw-record --target 0` stream using `pw-link`. At 512
frames and 48 kHz all nine chirps peaked at identical sample indices on
both channels. That leaves the capture queue before the first port and
the playback queue after the monitor outside the measurement. Both ALSA
periods were 1024 frames. Changing the USB client's request from 20 to
5 ms left the graph at 512 frames and gave no measurable improvement.

In four runs, the median sum of paired ALSA `delay` readings from gadget
capture and HiFiBerry playback was 21.7–21.9 ms (100 pairs per run).
Those queues alone account for about two graph cycles. A temporary
384-frame trial gave no clear acoustic improvement. Allow idle teardown
after changing the cycle before taking a fresh baseline.

### Shorter USB playback queues

On office-amp the music bridge's `latency_msec` matters once the graph
cycle is smaller. PipeWire 1.4.2's [Pulse module](https://github.com/PipeWire/pipewire/blob/1.4.2/src/modules/module-protocol-pulse/modules/module-loopback.c#L182-L188)
sets `target.delay.sec`. The [loopback](https://github.com/PipeWire/pipewire/blob/1.4.2/src/modules/module-loopback.c#L309-L327)
can pad the difference between that target and the reported stream delays.
At a forced 336 frames the two ALSA queues held about 14 ms, but the
20 ms music bridge left the output monitor 256 samples (5.33 ms) behind
the USB port. With **only the music bridge** changed to 5 ms, all 15
matched chirps peaked at the same sample on the two ports. The USB
client already requested 5 ms throughout. Voice and AEC stayed at 20 ms.

One continuous Windows shared stream, with the music bridge at 5 ms,
gave the following results at 48 kHz. Each queue figure is a median of
220 paired readings. Microphone medians exclude the startup chirp and
correlation strengths below 100.

| Actual cycle | Paired queue medians | PC to RØDE median |
| --- | --- | --- |
| 512 frames | 21.7 ms | 110.9 ms (6 chirps) |
| 336 frames | 13.8–14.5 ms | 105.0 ms (17 chirps) |
| 512 frames again | 22.1–22.7 ms | 116.7 ms (10 chirps) |

The USB and HiFiBerry ERR counters stayed at 42 and 98 during that run.
The two controls differ, so allow for measurement variation. A 256-frame
trial showed irregular chirp spacing at the gadget port. Setting just
`clock.min-quantum` to 336 also produced **256** in `pw-top` because
PipeWire rounds down to a power of two. The 336-frame result used a
temporary `clock.force-quantum` override. Inventory currently accepts only
powers of two. Before adopting 336, address rounding, set the music bridge
target separately, and check sustained playback, idle wake and recognition
over music. The live tests restored the normal cycle and bridge target.

### Windows shared playback

On the office PC, `IAudioClient3` reported 480 frames by default and
336 at minimum for shared playback (10 and 7 ms). Holding an initialized
shared client at 336 worked without starting playback. Other shared audio
continued to work. The two 7 ms runs gave medians of 107 and 112.5 ms to the
measurement mic. The final 10 ms control gave 122 ms, but earlier controls
also reached 110 ms and most chirps in the first control were weak.
Treat this as a Windows option to try, with no fixed saving established.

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
