# Troubleshooting

Start with:

```sh
sudo smartamp-doctor
```

The command exits non-zero when required hardware, an enabled service, or an
enabled audio path is unavailable. Power-throttle history remains a warning so
you can distinguish a past transient from a currently broken endpoint. It
reports only what that unit is configured for, so a deck-less amp is not asked
about a deck.

Two of its sections read history rather than state, and only ever warn:

- **Network** says what the amp is connected through and, on WiFi, the network,
  band and signal level. It warns below -75 dBm, and when the access point has
  dropped the amp three or more times in the last hour, with the reason codes,
  the spacing, and when it last happened. It also reads whether the amp leaves
  its channel to scan for other access points, and warns when that is on at a
  signal low enough to set it off.
- **Logs since boot** names the faults it knows by their signature in the
  journal — a service systemd had to restart, Sendspin falling out of step,
  the controller losing the network or Home Assistant, USB devices leaving the
  bus, under-voltage, a process killed for memory, storage errors, an unclean
  shutdown — each with when it last happened and where to read next. Whatever
  else the amp's services logged as a warning or an error is then counted by
  what it said, most frequent first, so a fault nobody has met before is still
  a line in the report. A `NOTE` is something worth knowing that is expected
  on that unit, such as devices leaving the bus on an amp whose sleep cuts USB
  power.

Both are plain scripts beside the doctor (`doctor-network.sh` and
`doctor-logs.sh` in `ansible/roles/smartamp/files/scripts/`). A fault met on a
live amp that the doctor did not name belongs in `doctor-logs.sh` as a
signature, with its section here.

From the control computer, `make doctor` runs it on every amp at once, or
`make doctor LIMIT=kitchen-amp` on one. The examples below use `office-amp`;
substitute the unit you are chasing.

## A Pi Zero 2 W cannot join WiFi on first boot

On affected Raspberry Pi OS Trixie builds, the Pi can see a network that
offers both WPA2 and WPA3 but times out trying to authenticate. This happened
on `bedroom-amp` with kernel `6.18.50+rpt-rpi-v8`. With a local console or USB
Ethernet, check for repeated `Authentication with … timed out` messages before
the Pi gets a WiFi address. [Raspberry Pi issue #7634](https://github.com/raspberrypi/linux/issues/7634)

```sh
uname -r
nmcli device wifi list ifname wlan0
sudo journalctl -b -u NetworkManager -u wpa_supplicant --no-pager
```

For that affected 6.18 build, configure WiFi and SSH in Raspberry Pi Imager,
then open `cmdline.txt` on the SD card's boot partition before booting. Append
the following argument, separated by a space, and keep the file on a single
line. The argument lets the Pi join the mixed network using WPA2. Driver
feature bits vary across kernel releases. [Raspberry Pi workaround](https://github.com/raspberrypi/linux/issues/7634)

```text
brcmfmac.feature_disable=0x2282000
```

On a Pi already reachable over USB Ethernet, the same `cmdline.txt` is at
`/boot/firmware/cmdline.txt`. Reboot after editing, then check the wireless
link and address before running `make provision` from the control computer.

```sh
sudo iw dev wlan0 link
ip -4 -brief address show dev wlan0
```

Once Raspberry Pi OS ships the updated kernel and WiFi firmware together,
use the updated image for new installs. On an existing Pi, keep USB Ethernet
connected while you upgrade and remove the temporary override. If the amp
was repaired with `/etc/modprobe.d/rpi-brcmfmac.conf`, remove that local
override instead. Reboot and verify WiFi before removing the cable.
[Upstream kernel fix](https://github.com/raspberrypi/linux/pull/7762)

## Reading logs

Everything logs to the systemd journal. There are no log files to `tail`.

```sh
sudo journalctl -b -u smartamp-controller       # everything since power-on
sudo journalctl -u smartamp-controller -f       # follow live from now
sudo journalctl -b -u smartamp-controller -f    # replay this boot, then follow
```

`-b` replays the whole boot, so it is never too late to look: run it minutes
after the problem and the startup lines are still there. Only `-f` on its own
starts at "now" and misses startup.

The other units are `smartamp-audio-manager`, `smartamp-voice-assistant`,
`smartamp-sendspin`, `smartamp-audio-inputs`, and `smartamp-usb-audio-gadget`.

From a browser, the amp's device page in Home Assistant shows each service's
state and restart count, the commit last provisioned, and the firmware both
USB devices report ([configuration](configuration.md#the-amps-home-assistant-device)).
A service with restarts is the one whose journal to read; a firmware shown with
a pin beside it is [the firmware warning](#the-doctor-or-a-provision-warns-about-firmware).
The whole device going unavailable means the voice assistant is down, which
also happens whenever the audio manager is.

Before reading logs, ask the amp what works: `sudo smartamp-doctor` reports
what is present, and `sudo smartamp-selftest` (or `make e2e LIMIT=<unit>` from
the control computer) drives every feature and names the first thing that does
not behave — see [e2e](e2e.md). Both leave the amp as they found it.

The controller is deployed as three bundles rather than one module per source
file, so a raw stack trace would name a line in `index.mjs` and tell you nothing.
Their source maps are deployed beside them and the unit runs Node with
`--enable-source-maps`, so traces in the journal name the original `.mts` file
and line. If you ever need the unbundled equivalent to read alongside, it is
`apps/controller/dist/src/` on the control computer after `make build`.

From the control computer, straight over SSH:

```sh
ssh office-amp.local sudo journalctl -b -u smartamp-controller -f
```

To save a copy off the Pi:

```sh
ssh office-amp.local sudo journalctl -b -u smartamp-controller --no-pager > controller.log
```

One caveat: `smartamp_journal_in_ram` (in
`/etc/systemd/journald.conf.d/smartamp.conf`) decides whether the journal
survives a reboot:

- `false` — on the SD card, capped at 64M, survives reboots.
- `true` — in RAM, capped at 32M, wiped at reboot; capture logs before
  rebooting, or set it to `false` and re-provision while debugging.

The audio manager's live state is not a log: it is a JSON snapshot at
`/run/user/*/smartamp-audio-status.json`, which is RAM-backed and rewritten
continuously.

## HiFiBerry is missing

Confirm `/boot/firmware/config.txt` contains `force_eeprom_read=0`, `dtparam=audio=off`, and the overlay for the board
named in `hifiberry_board` — `dtoverlay=hifiberry-dacplusadcpro` for a DAC2 ADC Pro, `dtoverlay=hifiberry-amp100` for an
Amp100 (with `,auto_mute` appended when `hifiberry_auto_mute` is on). The board needs the kernel overlay rather than the
older overlay embedded in the HAT EEPROM. Both enumerate as the same ALSA card id, `sndrpihifiberry`, so after a reboot
the card name alone will not tell you which overlay actually loaded; `dmesg | grep -i hifiberry` and whether
`arecord -l` lists the card will. An Amp100 has no ADC, so a capture device appearing there means the wrong overlay
loaded.

## Voice hears the speaker output, or cannot hear over music

The XVF3800's acoustic echo cancellation requires the far-end playback reference. The audio manager mirrors the
HiFiBerry output monitor into the XVF3800 USB playback endpoint for this purpose, and pins that whole path — the
XVF3800 playback sink and the reference bridge stream — at 100% and unmuted while active. Check `aec_reference` in
`/run/user/*/smartamp-audio-status.json`: `endpoints_available` means the sink and output monitor exist; `available`
also requires a published reference stream with its gain and mute applied. Neither measures acoustic cancellation.
An idle graph deliberately has no reference stream, which the doctor now treats as expected.

The XVF3800 uses only the left playback channel as its reference. The current stereo loopback therefore needs a
left-only/right-only coverage test before blaming wake-word sensitivity. Read the
[AEC action checklist](audio-reliability-actions.md#aec-and-microphone-validation) before changing routing or gains.

`AEC_AECCONVERGED` is latched: 1 records an earlier convergence, not proof that today's path, level or timing is
correct. A 0 is not specific to timing either. Use the flag alongside controlled reference/microphone recordings,
as described in the [XMOS tuning guide](https://www.xmos.com/documentation/XM-014888-PC/html/modules/fwk_xvf/doc/user_guide/04_tuning_the_application.html).

Start with read-only parameter checks:

```sh
sudo xvf_host VERSION                    # confirms the device responds
sudo xvf_host AUDIO_MGR_SYS_DELAY        # 184 from inventory; 12 means the tuning service has not run since the array enumerated
sudo xvf_host AEC_AECCONVERGED           # historical convergence, not a live health verdict
sudo xvf_host AUDIO_MGR_REF_GAIN         # far-end reference gain, 1.5 from inventory
systemctl status smartamp-xvf3800-tuning # the last tuning run and its read-back
```

The array forgets every register with its power, and the controller cuts USB power in sleep, so the registers are
written by `smartamp-xvf3800-tuning.service` from a udev rule on each enumeration. If `AUDIO_MGR_SYS_DELAY` reads 12,
check that unit's journal first.

Do not stream full-scale `/dev/urandom` into the default sink. Use a bounded, attenuated stimulus through an explicitly
selected, verified bus; direct playback can precede the manager's gain correction. Delay or gain writes are volatile,
but can still degrade cancellation or cause loud output. Do **not** run
`save_configuration` to persist them: on this firmware it can stop the device enumerating over USB outside safe mode
([upstream issue #8](https://github.com/respeaker/reSpeaker_XVF3800_USB_4MIC_ARRAY/issues/8)). Before measuring
anything more elaborate, read the measurement traps in [the XVF3800 guide](xvf3800.md#measurement-traps): correlating
PipeWire captures against each other measures capture latency the DSP never sees, and has produced a wrong "aligned"
loopback latency before.

Do not enable LVA's software gain/noise processing until the hardware DSP path is confirmed.

## It does not wake over music

A convergence flag cannot rule out echo leakage. First verify the ASR mux, reference coverage, clipping and microphone
placement. The previous office-amp level measurements in [the XVF3800 guide](xvf3800.md#wake-word-over-music) are
historical observations, not universal wake thresholds. Once cancellation is measured, compare gain and sensitivity
changes against repeatable wake/miss/false-wake results. Leave software noise processing unchanged during that baseline.

To hear what the model hears, record both capture channels and listen on headphones — left ear is the Conference
stream, right ear the ASR stream the assistant actually gets:

```sh
sudo -u smartamp XDG_RUNTIME_DIR=/run/user/$(id -u smartamp) timeout 15 \
  parecord --device=smartamp_voice_input \
  --channels=2 --file-format=wav /tmp/mic.wav
```

## The ReSpeaker Lite's LED is dark

By design on Seeed's firmware, which releases the WS2812 at boot and offers no control interface over USB:
`respeaker_led_enabled` is off on such a unit and the deck carries the voice state. On the
[custom firmware](respeaker-lite.md#the-custom-firmware) the LED is dark while the assistant is idle and lit in every
other state, once the unit's `host_vars` turns `respeaker_led_enabled` on. If it stays dark there, `make doctor`
says which it is: `refuses host control` in the controller's log means the board is on Seeed's firmware or a
development build still in its first 20 s, and `LIBUSB_ERROR_ACCESS` means the array has not re-enumerated since the
flag was turned on (unplug it and plug it back in, or provision again).

There is no `xvf_host` on a Lite unit on either firmware. On Seeed's there is no convergence flag to read, and its
echo cancellation is judged with `make listen`; on the custom firmware `smartamp-doctor` prints the echo reduction
while something plays, as [respeaker-lite](respeaker-lite.md) describes.

## Stopping the audio manager stops voice and music too

`smartamp-sendspin` and `smartamp-voice-assistant` declare `Requires=smartamp-audio-manager.service`, so stopping the
audio manager silently stops both, and starting it again does not bring them back. Music Assistant then needs the
Sendspin player re-selected. After any `systemctl stop` or `restart` of the audio manager:

```sh
sudo systemctl start smartamp-sendspin smartamp-voice-assistant
```

## An amp shows UPDATING, UPDATE STALLED or UPDATE FAILED

All three are the controller's provisioning mode, which it runs instead of the
app whenever `/run/smartamp-provisioning` exists as it starts: `updating` while
`make provision` runs, `failed` once a task has failed. The keys are dark and
the dials do nothing on purpose, so nobody plays with a half-configured amp. A
failed run names the task at the end of its output and leaves the audio stack
stopped.

**UPDATE STALLED**, in orange, is the controller's own verdict: the run touches
the flag as it moves from one part of the playbook to the next, and fifteen
minutes without a touch means it is no longer moving. Almost always the run was
interrupted (Ctrl-C, a dropped SSH connection, a control computer that went to
sleep) before it could finish either way. A single slow step — a first
provision building the voice assistant's environment on a Pi Zero 2 W — can
outlast the limit too; that one corrects itself, back to UPDATING at the next
part and out of the mode when the run ends. Check the terminal the run was
started from before deciding which it is. Fix the cause and re-run
`make provision LIMIT=<unit>`, or reboot the Pi, which clears the tmpfs flag
and starts everything as configured. By hand:

```sh
sudo rm /run/smartamp-provisioning
sudo systemctl start smartamp-audio-manager smartamp-sendspin smartamp-voice-assistant
sudo systemctl restart smartamp-controller
```

Add `smartamp-audio-inputs` on a unit with an aux input or the USB gadget.

A run that failed at **Resume the audio stack** on `smartamp-voice-assistant`,
with `Audio routing did not become ready within 60s` in its journal, means the
microphone array was not on the bus. Before the run powered the USB ports
itself, that was what provisioning a sleeping amp with
`smartamp_sleep_usb_power_off` did: the controller had disabled the ports,
the disable attribute outlives it, and provisioning mode never touches port
power (office-amp, November 2026). `lsusb` showing only the hub, and
`USB ports unpowered` as the controller's last `usb-power` line, is that case.
Every run, `make deploy-controller` included, now re-enables the board's
switchable ports in its announcement, before preflight, so if it recurs, check
the array is plugged in and is the one `respeaker_board` names.

## It wakes, then hears nothing I say

The chime sounds, the ring or the deck says it is listening, and then
nothing you say lands: the assistant's log shows speech to text returning
` you` (or nothing) for every request, `"stop"` and `"never mind"` included,
and a conversation agent that is an AI answers "you" with a question and
keeps the microphone open, which looks like the assistant stuck listening.

```sh
ssh office-amp.local 'sudo journalctl -u smartamp-voice-assistant --since -10min -o cat | grep STT_END'
```

` you` over and over is Whisper's answer to silence. The wake word runs on the
Pi, so it still works; everything after it is streamed to Home Assistant, and
from Home Assistant 2026.12 on, Home Assistant applies the satellite's
`audio_settings` to that stream. Linux Voice Assistant 1.x sends none, which
protobuf turns into a volume multiplier of 0, so every sample reaches speech to
text multiplied by zero. That arrived on office-amp with Home Assistant's
December release (6 December 2026: 95 follow-ups understood on 30 November, 10
of 10 heard as ` you` after the update), and hits every amp on a 1.x pin.

Linux Voice Assistant 2.0 sends the settings itself, and the pin is 2.1.0
(`voice_assistant_version`), so a provision from this repository fixes it. If
it comes back, check what the unit runs (the `Linux Voice Assistant` version
on its device page, or `git -C /opt/smartamp/linux-voice-assistant describe
--tags`), and that the satellite's pipeline in Home Assistant is the one you
expect: Settings → Voice assistants.

## Saying "stop" does not stop it

"Stop" is heard on the Pi and abandons a reply, a wait on Home Assistant, or a ringing timer — it is deliberately not
listened for while the assistant is listening to you, so it cannot cancel a request like "stop the music". If it is
missed in the phases it does cover, watch for `Stop word detected` with `voice_assistant_debug: true`, and lower **Stop
Word Sensitivity** on the satellite device in Home Assistant. A stop missed only while the amp is talking is an echo
problem, not a sensitivity one: the assistant's own voice is what the DSP has to cancel, so work through the AEC section
above first.

## It cuts me off, or waits too long before answering

The Pi decides you have finished and closes the request itself; Home Assistant's
**Finished speaking detection** select is only the backstop, and should be set
to relaxed. With `voice_assistant_debug: true` each local decision logs as
`Ended the turn locally`, with the silence it waited and the speech it heard.

If it cuts you off mid-sentence, raise `voice_assistant_endpoint_silence_ms`, or
raise `voice_assistant_endpoint_short_phrase_ms` so more endings count as
hesitant and get the patient wait.

If it is slow, read which of the two lines appears. `Home Assistant ended the
turn first` names the figure the Pi was still waiting for: a large "needed"
means the turn was judged hesitant, so lower `short_phrase_ms`, and a small
speech total means it never cleared `min_speech_ms`. Neither line at all means
the adapter is not running — check for `No local voice detector installed` at
startup, and that the unit carries the `SMARTAMP_ENDPOINT_` environment. That
case is worth catching quickly, because **relaxed** on the Home Assistant select
is slower than the default the amp had before local endpointing existed.

Time after the ring stops listening belongs to the other machine, not the
endpointer: the spinner starts when Home Assistant reaches the intent, so
speech-to-text sits between the two. The pipeline debug view (Settings → Voice
assistants → ⋮ → Debug) times each stage. Setting the silence to `0` disables
local endpointing entirely and restores the old behaviour.

## A broadcast to an idle amp loses its first words

The output is released after three quiet minutes, and an announcement is meant to wait for it to come back
([architecture](architecture.md)). Compare the two logs around the broadcast:

```sh
journalctl -o short-precise --since "10 min ago" -u smartamp-voice-assistant -u smartamp-audio-manager \
  | grep -E "Holding an announcement|Announcing without|Playing|Rebuilding|Output sink|Fading the voice"
```

`Holding an announcement` should come first and `Playing` only after `Output sink unmuted`. `Playing` ahead of the
unmute with no hold means the launcher had no word from the audio manager. `Announcing without the output` means the
rebuild took longer than six seconds. If the assistant is not logging `Playing` at all, check that it is not
restarting: an announcement sent while it is down is lost.

## The microphone is connected but the assistant keeps restarting

The assistant logs `No audio from microphone ... for at least 10.0 s` and restarts about every 26 seconds. Read the
capture twice, a few seconds apart:

```sh
grep -E "state|hw_ptr" /proc/asound/Array/pcm0c/sub0/status
```

`RUNNING` with `hw_ptr` stuck at 0 means the Pi's USB host side has stopped delivering. Resetting the array or
replugging it does not help; a reboot does. It happened twice on `kitchen-amp` (Pi Zero 2 W, XVF3800) in December 2026,
each time seconds after the idle teardown closed the echo reference, on the legacy `dwc_otg` driver. A
[ReSpeaker Lite on the same board](https://github.com/respeaker/reSpeaker_Lite/issues/14) froze on that driver too.
Provisioning now selects `dwc2` there. Check which one is running:

```sh
ls -d /sys/bus/platform/drivers/dwc*/*.usb
```

If it recurs on `dwc2`, `smartamp_idle_teardown_seconds: 0` in the unit's `host_vars` keeps the reference open, at about
a watt of idle draw.

## The assistant is too loud, or too quiet, in a noisy room

On a unit with `smartamp_voice_noise_boost_enabled` the voice level is the one
that was set plus whatever the room is earning. Read the three entities on the
amp's Home Assistant device page, or `room_noise` and `voice_bus.boost` in
`/run/user/*/smartamp-audio-status.json`:

- **Room noise reads unknown.** The amp has not heard a quarter of its window
  with nothing playing. It reads only while the amp is silent, so an amp that
  has played since it started has no reading yet, and neither does one with an
  input that never stops. `smartamp-doctor` fails if the capture itself is not
  running.
- **Voice boost is at the full strength in a quiet room, or never moves in a
  loud one.** The unit's `smartamp_voice_noise_quiet_db` and `_loud_db` do not
  fit the room; the shared defaults are guesses. Read the Room noise history
  for a quiet spell and a noisy one and set the pair in its `host_vars`
  ([how](configuration.md#speaking-up-in-a-noisy-room)).
- **It did not get louder although the room did.** Music was playing. The
  reading stops while the amp makes any sound, and the boost stays where it
  was until the amp is next silent for a few seconds.
- **It is right, but too much or too little.** Move **Noise boost**; `0` turns
  the effect off without turning the reading off. Write the value you settle
  on to the unit's `host_vars`, or the next reboot puts the old one back.

`journalctl -u smartamp-audio-manager | grep 'The room reads'` lists every
change of boost with the reading that earned it.

## Music does not duck or restore

Check the `music_bus` section in `/run/user/*/smartamp-audio-status.json`. `available` confirms that the music
sink and HiFiBerry bridge exist; `ducked` reports whether any connected controller is currently requesting a duck.
Sendspin should have `PULSE_SINK=smartamp_music` in `systemctl cat smartamp-sendspin`, and an enabled USB route
should target the same sink in `pactl list sink-inputs`.

The controller sends `set-duck` over the audio manager's control socket from LVA events. The manager holds that request
against the controller's connection, so a controller crash or restart releases it immediately and the music
returns to full volume; there is no lease file to inspect or expire. If the gain does not change, check that the
controller is connected to the socket in the `smartamp-controller` log, then look for `Ducked`/`Restored` lines in
`smartamp-audio-manager`.

## Music Assistant's volume does nothing, or fights the dial

Music Assistant's slider for this player is the music bus sink's own volume, which the audio manager mirrors onto the
music level and back. Confirm the wiring first — the client must be on the PulseAudio volume backend, and the bus must
be the default sink it resolves to:

```sh
systemctl cat smartamp-sendspin | grep -E 'hardware-volume|PULSE_SINK'
journalctl -u smartamp-sendspin | grep -iE 'hardware volume|volume changed externally' | tail
sudo -u smartamp XDG_RUNTIME_DIR=/run/user/$(id -u smartamp) pactl get-default-sink
```

The default sink must be `smartamp_music`. If it is the HiFiBerry, the client is watching the pinned output
instead and will fight the manager's 100% pin; check for `Pinned the output sink` repeating in
`smartamp-audio-manager`.

Then watch the register and the level move together. Turn the deck's dial and Music Assistant should follow; move the
slider and the level should follow:

```sh
sudo -u smartamp XDG_RUNTIME_DIR=/run/user/$(id -u smartamp) \
  pactl list sinks | grep -A 8 smartamp_music
jq '{music_bus, output_volume, sources}' /run/user/*/smartamp-audio-status.json
journalctl -u smartamp-audio-manager | grep -E 'Music volume set to' | tail
```

`Music volume set to N% on the bus` is the manager adopting a change something else made. If the two nudge each other
back and forth instead of settling, the agreement is being dropped every pass — look for the sink quantising the value
it was written, which the register re-reads specifically to avoid.

If music plays much quieter than the level says, the bus's monitor is attenuating as well as its bridge. The sink is
created with `monitor.channel-volumes=false` to prevent exactly that; confirm it survived:

```sh
sudo -u smartamp XDG_RUNTIME_DIR=/run/user/$(id -u smartamp) \
  pactl list sinks | grep -B 20 smartamp_music | grep -i monitor.channel-volumes
```

## Music stops and starts every minute or two

Silence for a few seconds, then the music carries on, while every service stays up. Look at the network before the
audio stack: Sendspin plays to the server's clock, and a WiFi drop leaves it too far behind to catch up, so it logs
`Sync error … ms too large; scheduling reanchor` and starts again. `sudo smartamp-doctor` counts both halves: the
access point's drops under **Network**, and Sendspin's restarts under **Logs since boot**. To see them line up, put the
two logs side by side:

```sh
sudo journalctl -b -u wpa_supplicant -u smartamp-sendspin | grep -E 'DISCONNECTED|ASSOC-REJECT|reanchor|Stream started'
```

A reanchor a few seconds after each `CTRL-EVENT-DISCONNECTED` is the link, not the amp. The reason code says whose
doing it is: `reason=34` with no `locally_generated=1` is the access point dropping the Pi, and drops at an even
interval (96 seconds on the office amp) are a router policy rather than chance. That amp had been joined to a network
its router did not want it on; it hopped between the 2.4 and 5 GHz radios of one access point and was put off each
in turn. Pinning the band stopped the hopping and not the drops; joining the network the router expected stopped both.

The WiFi profile is Raspberry Pi Imager's, kept by NetworkManager through netplan, and nothing in this repository
writes it. Change it on the Pi, where `band bg` holds a unit to 2.4 GHz:

```sh
nmcli -f NAME,DEVICE connection show --active
sudo nmcli connection modify <profile> 802-11-wireless.band bg
tail -1 /proc/net/wireless
```

A level near -80 dBm in that last line is a weak link whatever the network, and a Pi 4 has an Ethernet socket.

## Music stutters every half minute

A dropout of a second or two, sometimes a second skip half a minute later, with the amp never leaving the access point
and nothing in the journal. That is Sendspin's queue running dry: it holds about 0.7 seconds of music, pads with
silence when the queue empties without logging it, and only says `scheduling reanchor` once it is 500 ms behind. Two
things empty it, and the first is the amp's own doing.

NetworkManager's background scan takes the radio off its channel to look for a stronger access point: every 30
seconds while the signal is below -70 dBm, about four seconds a time, for all 24 channels a Pi 4 has. Watch it happen,
and compare the times with the stutters:

```sh
sudo iw event -t | grep scan             # "scan started" every 34 s is the background scan
sudo wpa_cli -i wlan0 get_network 0 bgscan   # "simple:30:-70:86400" is the rule; "" is off
```

`smartamp_wifi_background_scan: false` turns it off (`docs/configuration.md`), and `sudo smartamp-doctor` says under
**Network** whether the running link has the rule. Other devices on the same access point never show this because they
hear it above -70 dBm, so the scan never starts for them.

The second is the weak link itself. With the scan off, the office amp played at -82 dBm and lost the stream when the
signal faded to -89 for half a minute. The access point's view is the quick check: in UniFi the client's signal was
-78 dBm with a "Poor" signal balance, where other devices on the same radio read -37 to -52, while the client list
still rated it "Excellent". A HiFiBerry stacked over the Pi's on-board antenna costs range, and a case under a desk
costs more; move the amp until the doctor's signal reads in the low -70s or better, or use the Ethernet socket.

To see the queue itself, run Sendspin at debug level for a while (`sendspin_extra_args: "--log-level DEBUG"`, or a
drop-in under `/run/systemd/system/smartamp-sendspin.service.d/`), which logs it once a second:

```sh
sudo journalctl -f -u smartamp-sendspin | grep 'Sync error'   # "buffer: 0.00 s" is the gap
```

## Music crackles or pops every few seconds

Steady, quiet crackling through the speakers — with `vcgencmd get_throttled` reading `0x0` and low CPU load — is the
audio graph missing its cycle deadline. Confirm it by watching the xrun counter climb on the HiFiBerry nodes:

```sh
sudo -u smartamp XDG_RUNTIME_DIR=/run/user/$(id -u smartamp) pw-top   # ERR column on the soc_sound nodes
```

A rising ERR count with `BUSY` times far below the quantum means scheduling, not CPU. PipeWire's processing loop must
run realtime; check its class:

```sh
ps -eLo tid,user,cls,rtprio,comm | grep data-loop   # FF 88 is healthy, TS - is the fault
```

Every `data-loop` matters, not only PipeWire's own: the `pw-loopback` children of `smartamp-audio-inputs` carry the
aux and USB audio into the bus and get their grant from that unit's own `LimitRTPRIO`.
The voice assistant's libmpv uses native PipeWire playback and receives the same
grant in `smartamp-voice-assistant.service`; a system unit does not inherit the
user session's resource limits. The grant allows the library to promote its
audio thread; it does not make the Python assistant or wake-word inference run
with FIFO scheduling. An amp that is clean on
Sendspin but snaps every minute or so on the USB input, and distorts while the volume dial turns, is those threads
timeshared while the dial's burst of `pactl` calls preempts them; the ERR column then climbs on the gadget's
`alsa_input.platform-…usb` node and the `smartamp_input_usb…_capture` stream first.

`TS` means the thread could not take SCHED_FIFO. Provisioning installs
`/etc/systemd/system/user@<uid>.service.d/realtime.conf` raising `LimitRTPRIO` and `LimitNICE` and setting
`DISABLE_RTKIT=1`; re-provision if it is missing, and restart the session
(`sudo systemctl restart user@$(id -u smartamp)`) after changing it. All three lines matter: rtkit itself refuses
users without an active logind session (which a lingering service account never has), and PipeWire's module-rt wants
nice -11 as well as SCHED_FIFO — if either rlimit blocks it, it silently demotes the loop and routes the whole
request over D-Bus to that dead end. With the drop-in in place a failure is loud: `journalctl` shows `mod.rt`
saying exactly what it could not do.

Crackling that only happens while someone is SSH'd into the Pi is the other classic: each login used to start a second
PipeWire under the admin user that busy-spun against the missing session infrastructure. Provisioning masks the
PipeWire user units for the admin account; `pgrep -au matt pipewire` should find nothing.

## Audio timing validation

After deploying scheduling, quantum or fade changes, test each board separately,
including the Pi Zero 2 W under voice-inference load. Local tests exercise gain
ordering and deadlines but cannot establish acoustic behaviour or CPU headroom.

1. Record `pw-top`'s `QUANT`, `RATE`, `WAIT`, `BUSY` and starting `ERR` counts,
   and `ps -eLo pid,tid,user,cls,rtprio,comm` during actual playback. Check the
   PipeWire, input-loopback and libmpv data threads. The configured 512-frame
   floor is 10.67 ms at 48 kHz; the actual graph may choose a larger cycle.
2. Exercise Sendspin, USB and aux where fitted, along with spoken replies,
   rapid volume changes, mute/unmute and repeated duck/restore. Run a sustained
   session and compare error-counter deltas, rather than treating an old
   cumulative error count as a new fault. Watch CPU/memory pressure, temperature
   and `vcgencmd get_throttled` alongside the graph.
3. Test idle wake, input unplug/replug and stream recovery. Listen for pops,
   lost first syllables, delayed controls and stale ramps after a mute.
4. Recheck DSP-side reference causality and cancellation, including stereo
   playback and speaking over music, following [the AEC validation procedure](audio-reliability-actions.md).
   Retaining the 20 ms delay target does not prove its actual delay is unchanged
   after the processing quantum changes.

## No sound at all, and everything reads unmuted

The output is muted in two places that multiply: on the card's port, which is the mute `pactl` reads and normally
writes, and on the sink's own node, which `pactl` shows nothing of. For the first moments of the node's life
PipeWire's pulse server does not know its port yet and puts a mute asked for then on the node; an unmute a second
later goes to the port. Until 29 November 2026 that left office-amp silent after any boot in which the audio
manager's first pass found the card already there and guarded it at once, with the manager's status, `pactl list
sinks` and the mixer all reading open. The manager's unmute now clears both. To look, and to clear it by hand:

```sh
as() { sudo -u smartamp XDG_RUNTIME_DIR=/run/user/$(id -u smartamp) "$@"; }
id=$(as pactl list sinks | awk '/Name: alsa_output.platform-soc_sound/{f=1} f&&/object.id/{gsub(/"/,"",$3);print $3;exit}')
as pw-cli enum-params "$id" Props | grep -A1 'Props:mute'   # Bool true is the hidden mute
as pw-cli set-param "$id" Props '{ mute: false }'
```

`Could not unmute the output sink's node` in the manager's journal is that second unmute failing.

The DAC has a mute of its own as well, the switch on its `Digital` control, which the boot leaves off and the audio
manager switches on once it has the output (`DAC opened` in its journal). `amixer -c sndrpihifiberry sget Digital`
reading `[off]` on a running amp means the manager is not running, has not found the output, or could not write the
control; `smartamp-doctor` fails on it.

## A rare loud pop from the speakers

A single loud pop out of nowhere — not the steady crackle above — is a full-scale transient reaching the amplifier: a
stream connecting in the instant before the audio manager lands its gain, a DC step from a bridge being loaded or
unloaded, or driver garbage during a graph rebuild. The backstop is the DAC's hardware ceiling,
`hifiberry_output_volume_percent` (default 90, about −10 dB): it sits below everything PipeWire does, so it caps every
one of those cases at once. Confirm it is actually holding — WirePlumber must not be managing the same control:

```sh
amixer -c sndrpihifiberry sget Digital        # both values should read the boot value, or where AMP CEILING left it
grep -r soft-mixer /etc/wireplumber/          # the smartamp rule keeping PipeWire volume in software
```

If `Digital` reads 100% and nobody raised it from the deck's `AMP CEILING` key, PipeWire has folded the pinned sink
volume back into the hardware control — re-provision so the soft-mixer rule above is installed, and restart the
session. `smartamp-doctor` makes the same check, and warns rather than fails at 100% because it cannot tell the two
apart; a reboot puts the inventory value back either way. The rule has to match the ALSA *card*
(`alsa_card.platform-…`), because `api.alsa.soft-mixer` is
a device property: an earlier version matched the output node instead, which WirePlumber ignores without a word, and
would have left the amp playing about 10 dB above its ceiling with no cap on transients. Read `Digital` back on each
unit after re-provisioning to confirm.

A related symptom is an amp that comes up silent after the audio manager restarts. Its temporary rebuild guard uses
an ordinary sink mute, which WirePlumber persists. Nothing else is meant to mute the sink — the deck's volume mute is
a gain on the music paths — so the manager treats any mute it finds as an abandoned guard and releases it once playback
gains settle; a failed unmute keeps the guard held for retry. If the output stays silent, check the deck's volume
reading first (`MUTED` means the volume mute, and a press of the dial ends it; a computer on the USB port can set it
with its mute key too), then the journal for repeated gain or mute failures. Hard
reconciliation failures remove readiness status, so a missing status file can also indicate active recovery rather
than a stopped manager.

To catch the culprit rather than just cap it, note the clock time of the next pop and read what the graph was doing:

```sh
journalctl -u smartamp-audio-manager --since "10 min ago" -o short-precise
```

A pop that lines up with `releasing the idle bridges` or `Rebuilding the idle bridges` is the idle teardown
(`smartamp_idle_teardown_seconds`, default 180) — set it to `0` for a day to confirm, at the cost of about a watt of
standing draw. A rebuild is meant to be silent: the journal should show `Output sink muted`, each bridge `Found … at`
whatever level WirePlumber restored for it (`0%` after an idle teardown, which parks the bridge at nothing before
unloading it; the music's level means the last bridge went some other way), `Output sink unmuted`, and only then
`Fading the music bridge in`. A pop
before the unmute line is the DAC itself waking. A pop that lines up with `Holding client stream` is a client that
connected loud before the manager caught it; the ceiling is the intended protection for that race.

A pop on every boot, about twenty seconds in and before anything has played, is WirePlumber probing the card with
the DAC unmuted ([architecture](architecture.md)). The DAC's own switch is meant to be off until the audio manager
has the output: check that `hifiberry-init.sh` still ends its `Digital` line with `mute`, and that the manager logs
`DAC opened` after `Output sink muted`. To see what opens the card, and when, trace it from a unit that starts before
PipeWire: the `regmap_reg_write` event shows every register written to the DAC (`1-004d`), and register `103` is
its mute.

A pop a split second *after* the music starts, with the journal showing nothing wrong, is the aux capture being
opened while the DAC plays. On the DAC2 ADC Pro the kernel reconfigures the DAC's clocks whenever the capture side
of the card is opened ([architecture](architecture.md)), so the inputs app holds the output shut until its capture is
running. A wake should read, across the two journals:

```text
smartamp-audio-manager  Rebuilding the idle bridges
smartamp-audio-manager  Output sink muted
smartamp-audio-inputs   Releasing the output
smartamp-audio-manager  Holding the output shut for the inputs
smartamp-audio-manager  Output sink unmuted
```

A boot reads the same way from `Output sink muted` on, with `Holding the output` from the inputs app before it:
the app waits for the manager to find the card before it opens the capture. `Releasing the output` *before* the
boot's first `Output sink muted` is the capture opened ahead of the output, with nothing muted in front of it.

`Opening the output without the inputs` means the manager gave up waiting after three seconds: the inputs app is
not running, could not connect to the socket, or its capture never reached `RUNNING` in `pactl list sources`. No
`Holding the output` line from the inputs app as the graph goes idle means the hold was never taken. To see where
the capture start falls against the unmute:

```sh
grep trigger_time /proc/asound/sndrpihifiberry/pcm0?/sub0/status   # seconds since boot; playback (p) and capture (c)
sudo journalctl -u smartamp-audio-manager -o short-monotonic | grep "unmuted" | tail -1
```

The capture's time should be the earlier of the two. To prove the kernel's part, trace it: `echo
'pcm512x_hw_params snd_rpi_hifiberry_dacplusadcpro_hw_params' > /sys/kernel/tracing/set_ftrace_filter`, `echo
function > /sys/kernel/tracing/current_tracer`, wake the amp, and read `/sys/kernel/tracing/trace`; each capture
open shows the DAC's `hw_params` called from the board driver's. Restarting `smartamp-audio-inputs` while music
plays does *not* reproduce it if the app is back within five seconds, because PipeWire keeps the device open that
long; leave it stopped for ten and the start pops, since nothing holds an output that is already open. (The first
theory, that the output was being re-clocked by a higher-priority capture device, produced
`53-smartamp-output-clock.conf`; the rule holds, `pw-top` shows the output heading the tree, and the pop was
unaffected by it.)

A tick on a single detent of the volume dial, on loud music, is a level written whole instead of ramped. With
`smartamp_debug_logging` on, a detent on its own shows in the manager's journal as two `pw-cli set-param <id> Props`
lines, the second carrying `volumeRampSamples`. A `pactl set-sink-input-volume` on the bridge is expected while the
dial is being spun (every move within a quarter of a second of the last is written whole, to keep up with the
knob); on a lone detent it means the stream's `object.id` was missing from the listing. A level that trails the
knob is counted the same way: the gap between one `set-music-volume` and the next in that journal is how long the
amp took over a detent, about a tenth of a second when it is keeping up. PipeWire's own journal saying
`volume ramp sequence is being applied try again` means a write reached the master volume while a ramp was running
and was lost: nothing the manager does should cause that, so look for another writer.

Music quieter than the dial says, with `pactl` showing the right level on the bridge, is the bridge's master volume
left away from 1 by a move that did not finish; the manager logs `Reset the music bridge after an unfinished volume
move` when it catches one, and the next turn of the dial or the next idle wake puts it back in any case. Do not
judge it from `pw-cli enum-params <id> Props`: after a lost write PipeWire 1.4 reports the value it dropped.

## USB audio device does not appear on the computer

The cable must be connected to the Pi's USB-C port, not a USB-A port. On a Pi 4B it must also be a cable with the power
line cut: that board wires USB-C VBUS onto the same 5V rail the AAmp60 feeds through the GPIO header, with no PMIC
between them. A Pi Zero 2 W cannot do this at all — its one data port is already hosting the deck and the ReSpeaker —
and provisioning refuses `usb_audio_gadget_enabled` there, so the deck's USB key draws greyed. Work down the chain on
the Pi:

```sh
systemctl status smartamp-usb-audio-gadget   # the gadget was assembled and bound
ls /sys/class/udc                            # dwc2 probed a device controller
cat /sys/class/udc/*/state                   # "configured" once the computer enumerates it
dmesg | grep -iE 'dwc2|gadget'               # controller mode and enumeration attempts
```

If `/sys/class/udc` is empty, confirm `dtoverlay=dwc2,dr_mode=peripheral` survived in `/boot/firmware/config.txt` and
reboot. If the state never leaves `not attached` while the computer reports only a charging or power event, the data
pairs are not connecting: try a different USB-C cable (charge-only and some e-marked cables fail here) and the
computer's other ports.

A Mac connected directly with a C-to-C cable may settle into a pure power relationship — it supplies 5V (visible as
`EXT5V_V` in `vcgencmd pmic_read_adc`) but never takes the USB host role, so the state stays `not attached` with any
cable. The likely cause is the Pi's VBUS backfeed described below, so try a charge-blocking adapter first; failing
that, connecting the Pi through a USB-C dock or hub forces the Mac into host mode and it enumerates immediately.
Setting `PSU_MAX_CURRENT` in the bootloader EEPROM does not change this — it was tested and the Mac still refused the
direct connection.

The state file is only reliable in the attach direction: with the VBUS-blocking adapter in place the controller never
sees the session drop, so it keeps reading `configured` after an unplug until the next replug. The live signal is the
gadget card's rate control, which reads the negotiated rate while the computer is actually streaming and `0` when it
is idle, playing to another output, or gone:

```sh
amixer -c UAC2Gadget cget iface=PCM,name='Capture Rate'   # values=48000 streaming, values=0 idle or unplugged
```

The audio inputs app gates its USB loopback on that control, and the Stream Deck's USB icon is the audio manager
seeing that loopback's stream on the bus, so both follow actual playback rather than enumeration.

If the computer is playing but no sound arrives, check `journalctl -u smartamp-audio-inputs` and
`/run/user/<smartamp UID>/smartamp-audio-inputs-status.json`: under `inputs.usb`, `streaming` should be true, `node`
should name the gadget's capture node, and `playing` should be true once the loopback stream has reached the graph.
Then check the manager's `smartamp-audio-status.json`: `sources.usb.available` should be true and `enabled` is the
deck's toggle — a switched-off source plays at silence, so a stream that is there but inaudible is usually the toggle.
The inputs app activates the gadget card's pro-audio profile itself when the card is parked off; an older deployment
without that logic needs `pactl set-card-profile alsa_card.platform-1000480000.usb pro-audio` once.

Because the Pi is powered through GPIO, its 5V rail sits directly on the USB-C VBUS pin — there is no switch firmware
could open — so the Pi backfeeds power into whatever it is plugged into. A connected laptop may report it is charging
(slowly) from the Pi, an unpowered dock boots up from the Pi alone, and a host port seeing unexpected VBUS can decide
the Pi is a charger rather than a device (the likely reason a directly attached Mac refuses the data-host role). The
backfeed also makes dock connections order-sensitive: a dock plugged into the Pi first latches the Pi as its power
source and never routes the port when the computer arrives later, so connect dock to computer first and the Pi last.

A USB-C charge/VBUS-blocking adapter on the Pi's cable fixes the backfeed properly (confirmed working): data passes,
no power crosses in either direction, and the Pi does not need incoming VBUS because its gadget controller has no
VBUS sensing. With the blocker in place the dock no longer powers on from the Pi and plug order stops mattering. The
USB-C port cannot simultaneously be the normal dedicated PSU connection in gadget mode; the HiFiBerry/AAmp60 stack
powers the Pi through GPIO.

## macOS names the USB device "Playback Inactive"

macOS labels a USB audio device with the string of its AudioStreaming interface's first alternate setting, and the
kernel's UAC2 gadget function hardcodes that one to "Playback Inactive" (and "Playback Active", "Capture Inactive",
"Capture Active" for the others). Configfs exposes every other string the function has, which is why
`usb_audio_product` reaches the rest; mainline was still hardcoding these four at 7.4, after a 2024 proposal to make
them configurable was turned down for not scaling to more alternate settings. Windows and Linux name the device from
the product string and were never affected.

Provisioning works around it with a patched build of that one module (`roles/smartamp/files/uac2-names/`): the stock
`f_uac2.c` and its three local headers, copied from the Raspberry Pi kernel tree, plus `names.patch`, which gives all
four strings the function's `function_name` (the product name). `build.py` compiles it against the running kernel's
headers and installs it as `/lib/modules/<kernel>/updates/smartamp/usb_f_uac2.ko`, which modprobe prefers over the
stock module; the gadget picks it up at the next boot. Checked on office-amp (6.18.34+rpt-rpi-v8, December 2026):
the Mac lists "Office Amp USB".

The copy is only safe on the kernel it came from, because its headers describe structures the in-tree `u_audio` module
owns. So `build.py` builds only when the copied sources hash to the stock module's `srcversion` — the hash modpost
records of a module's source and the headers beside it — and on any other kernel it removes its module, and the stock
one (with the stock names) loads again. Symbol versioning would not catch the difference: an out-of-tree module
records the in-tree exporter's CRCs, whatever its own copy of the headers says. `smartamp-doctor` warns while the stock
module is loaded.

After a kernel upgrade that changed these files, refresh the copy. The kernel package's changelog names the Raspberry
Pi commit it was built from:

```sh
ssh office-amp 'zcat /usr/share/doc/linux-image-$(uname -r)/changelog.Debian.gz | grep -m1 "Linux commit"'
cd ansible/roles/smartamp/files/uac2-names
for f in f_uac2.c u_audio.h uac_common.h u_uac2.h; do
  curl -fsSL "https://raw.githubusercontent.com/raspberrypi/linux/<commit>/drivers/usb/gadget/function/$f" -o "upstream/$f"
done
python3 build.py srcversion upstream/f_uac2.c upstream/u_audio.h upstream/uac_common.h upstream/u_uac2.h
ssh office-amp '/usr/sbin/modinfo -F srcversion /lib/modules/$(uname -r)/kernel/drivers/usb/gadget/function/usb_f_uac2.ko.xz'
```

The two hashes must agree. Check that `names.patch` still applies (`patch --dry-run -p5 -d upstream -i names.patch`)
and provision the unit; a changed module reboots it.

## Pimus Remote does not connect over USB

The `REMOTE` key on `HOME` stays greyed out with a line through its icon until
a companion says hello. Over USB the companion opens a serial port the amp's
gadget adds beside its sound card, so check both ends:

```sh
ls /dev/cu.usbmodem*                     # on the Mac: no port, no gadget serial
ssh office-amp 'ls /sys/kernel/config/usb_gadget/*/functions/'   # want acm.usb0
ssh office-amp 'journalctl -u smartamp-controller -b | grep remote-usb'
```

No `acm.usb0` means the unit's `host_vars` lacks `remote_tiles_enabled: true`
with `remote_tiles_transport: usb`; set both and provision that unit, which
reboots it to rebuild the gadget. `USB serial unavailable: … stty … unable to
perform all requested operations` was a controller that asked the gadget's tty
for a baud rate: it keeps 9600 whatever is set, so stty failed its read-back
and the controller never opened the port (office-amp, December 2026). The
controller no longer names a speed.

After Mac sleep, the USB serial port can reappear on the Mac while the amp's
open `/dev/ttyGS0` handle keeps returning end-of-file (office-amp, December
2026). The controller now closes and reopens the handle on hangup. On older
controller builds, restart `smartamp-controller` on the affected amp to reopen
the port.

If the reopened port still receives no bytes, stop `smartamp-controller`,
disconnect and reconnect the amp's USB cable, then start the controller once
the Mac sees the port again. This also briefly disconnects USB audio.

If a page of pictures is slow to appear, set `smartamp_debug_logging: true`,
provision the unit, and read `journalctl -u smartamp-controller | grep remote-usb`. The controller
logs every frame over 32 KiB with the time it took to arrive, such as
`frame 48 KiB in 12 ms`. The audio shares the cable but not the bandwidth:
USB reserves the sound card's share and the serial port gets what is left.

## USB audio plays but sounds like an old radio

Loud static with the music faintly underneath means the sample format, not the route: the dwc2 gadget controller
corrupts 3-byte (24-bit) samples on its isochronous endpoints. Keep `usb_audio_sample_size_bytes: 2` in
inventory (16-bit is the tested, clean configuration) and re-provision; the gadget descriptors only change on a
reboot, which provisioning schedules automatically.

## USB devices disconnect or LEDs flicker

Run `vcgencmd get_throttled`. Any non-zero under-voltage bits indicate a power problem. Put the ReSpeaker and Stream
Deck+ on a quality powered USB hub, ensure the AAmp60 supply and wiring are appropriately rated, and use active
cooling.

On a Pi 4B a powered hub is the likelier answer from the start: its four USB-A ports share a fixed budget of roughly
1.2A whatever the board is powered from, and there is no bootloader setting to raise it. On a Pi Zero 2 W the hub is
not optional and must be self-powered — a bus-powered one puts the deck and the ReSpeaker back on the Pi's single
micro-USB port, which is where this symptom comes from.

On a Pi 5, provisioning sets `PSU_MAX_CURRENT` in the bootloader EEPROM from `usb_audio_psu_max_current_ma` (check with
`sudo rpi-eeprom-config`). A GPIO-powered Pi has no USB-PD source to negotiate with, so without the setting the
firmware assumes a weak supply, logs a low-power warning, and caps the USB-A ports at 600mA total. The 3000 mA
default states what the AAmp60's 5V rail realistically provides; do not raise it to 5000 without validating the
stack's power budget. Disabling `usb_audio_gadget_enabled` removes the declaration again so a USB-C PSU negotiates
normally.

## The POWER key arms but nothing happens

The second press runs `systemctl poweroff` — or `systemctl reboot` when the dial
was turned to REBOOT — as the `smartamp` account, which logind only allows
because of the polkit rule provisioning installs. Check the controller log for
`poweroff failed` or `reboot failed` (`journalctl -u smartamp-controller`); an
"Interactive authentication required" message means the rule is missing or
polkitd is not running. Confirm both with
`ls /etc/polkit-1/rules.d/50-smartamp-poweroff.rules` and
`systemctl status polkit`, then re-provision. The key unlatches after a failure,
so it can be pressed again once the permission is in place.

## The Pi does not come back after a shutdown

With `smartamp_power_off_on_halt: true` (the default) the bootloader cuts the board's rails on halt, so a halted Pi
draws nothing and answers nothing — no ping, no SSH, no wake-on-LAN. Boot it with the dedicated power button, an RTC
wakealarm, or by power-cycling the plug. On a Pi 5 `WAKE_ON_GPIO` has no bearing on this: from the Pi 5 onwards the
power button wakes the board from HALT or STANDBY whatever that setting is. A Pi 4B has no power button, and there
`WAKE_ON_GPIO` cannot be the answer: that bootloader ignores `POWER_OFF_ON_HALT` whenever it is set, so provisioning
refuses the two together and a plug cycle is the wake path. None of this applies to a Pi Zero 2 W: it has no
bootloader EEPROM, so the flag must be false there and a
halt leaves the rails up. If such a board is unreachable after a shutdown it has genuinely stopped rather than powered
down, and cutting the plug is what restarts it.

A plug cut has to be long enough. The whole stack sits at roughly 0W once halted, so the 20V brick's capacitors keep
the rail up through a brief interruption: a 10 second off/on does nothing. Leave it off for **at least 60 seconds**, or
switch the plug off shortly after the shutdown finishes so that turning it on is a clean cold start. If the board is up
but you expected it to be off, check `sudo rpi-eeprom-config` for `POWER_OFF_ON_HALT=1` — a hand-flashed or re-imaged
EEPROM loses it, and re-provisioning puts it back.

## A halted Pi 4B still draws a couple of watts

Check the same output for `WAKE_ON_GPIO`:

```sh
sudo rpi-eeprom-config | grep -E 'POWER_OFF_ON_HALT|WAKE_ON_GPIO'
```

`WAKE_ON_GPIO=1` makes the BCM2711 bootloader ignore `POWER_OFF_ON_HALT` altogether, so the halt leaves the rails up
and the board sits at roughly the draw it would if it had never powered down. Both keys set is the combination to look
for; provisioning now refuses it, but an EEPROM flashed before that check went in can still carry it. Set
`smartamp_wake_on_gpio: false` for the unit and re-provision. This is a Pi 4B trait — on a Pi 5 the two are
independent, which is why the same inventory measured near 0W there.

## The doctor or a provision warns about firmware

Both compare what the microphone array and the Stream Deck report with the
versions inventory pins, and neither changes anything. An array that differs
is flashed with `make firmware LIMIT=<unit>` and then re-measured with
`make tune LIMIT=<unit>` ([xvf3800](xvf3800.md#firmware)); a deck that differs
was updated or replaced, and `streamdeck_firmware_version` should record what
it now runs once the deck has been seen working. "Could not be read" means the
device did not answer: a sleeping amp has cut its USB power, so wake it and run
`make doctor` again.

## Stream Deck is dark

Unplug/replug it once after the initial udev rule installation, then check `lsusb | grep 0fd9` and the controller
service log. The Node dependency may compile `node-hid` locally on Raspberry Pi; the playbook installs its compiler and
`libudev` prerequisites.

The renderer sends the deck only what changed since the last frame, trusting it to hold the rest. The deck can drop
the frames it is sent in the first moments after it opens (seen at boot, as the USB ports are powered), so a still
part — the clock panel — once stayed blank until the minute turned or the volume moved. The renderer now repaints
everything in full five seconds after the deck opens (`SETTLE_REPAINT_MILLISECONDS` in `streamdeck/renderer.mts`); a
part of the deck still blank after that is lost later, not at start.

## The e-paper panel does not change

Start with `sudo smartamp-doctor`, whose **E-paper panel** section says whether
SPI is up, when the panel last refreshed, and the last error. Then read
`journalctl -u smartamp-epaper -b`:

- **`Busy: (line 17, GPIO17) currently claimed`.** The panel's BUSY line is
  still where the Amp100's reset is. `epaper_pins` has not been set, or the
  unit was provisioned before it was. Move the wire as
  [hardware](hardware.md#sharing-the-header-with-an-amp100) describes, set
  `epaper_pins: {busy: 26}`, and provision. Preflight refuses an Amp100 unit
  that has not done so.
- **`Chip Select: (line 8, GPIO8) currently claimed by spi0 CS0`.** The SPI
  block (`# BEGIN SMART AMP EPAPER` in `/boot/firmware/config.txt`, with
  `dtoverlay=spi0-0cs`) is missing or has not been booted into. Provisioning
  reboots once after writing it; reboot by hand if that was interrupted.
- **A refresh takes minutes (`last_duration_seconds` in the doctor), or the
  journal warns `Busy Wait: Timed out after 40.00s`.** The driver is not
  seeing BUSY on the line it was given. A line that is already high at the
  start of a wait it takes to mean "no BUSY wired", and sits out the whole 40
  s timeout, several times per refresh. A line that never goes high times out
  with that warning. Check the jumper with a meter: the panel's pin 11 should
  reach the Pi's pin 37 (GPIO26).
- **The amp drops out or clicks while the panel refreshes.** The panel's pin
  11 still reaches the Pi's pin 11, so BUSY is pulling the amplifier's reset
  down. Cut it on the extender; this is a wire no software can see.
- **Nothing in the journal at all.** No picture is arriving. In Home Assistant
  look for TRMNL HA's "screen not delivered" notification: a `401` is a
  token mismatch with `EPAPER_TOKEN`, and a `400` names the size the panel
  wants. If there is no notification, the add-on cannot reach the amp: use its
  IP address, not `bedroom-amp.local` (see [e-paper](epaper.md#example-schedule)).
  TRMNL HA does not resend an unchanged picture for four hours, so press
  **Send Now** to test.

## An amp is missing from Music Assistant after a boot

Sendspin and the voice assistant each read the Pi's address once, as they
start, and advertise what they found until they stop. On `bedroom-amp` in
November 2026 the first boot after provisioning took two minutes to get a DHCP
lease; `NetworkManager-wait-online` gave up after one, both services started
with no address, and:

- Sendspin logged `Could not determine local IP address` and advertised itself
  at `127.0.0.1`, so Music Assistant never listed the player.
- The voice assistant named itself `lva-000000000000` with a MAC of zeros.
  Home Assistant will adopt that device, and lose it at the next restart, when
  the assistant comes back under its real name.

Both units now wait up to two minutes for an IPv4 address before they start
(`wait-network-address.sh`, an `ExecStartPre`), and fail the start rather than
run without one; systemd restarts them and they wait again, so a slow router
delays the amp instead of hiding it. `smartamp-doctor` names a unit that gave
up a wait. To see what an amp is advertising, and when its lease arrived:

```sh
avahi-browse -rtp _sendspin._tcp | grep '^='
sudo journalctl -b -u smartamp-voice-assistant | grep 'Device name'
sudo journalctl -b -u NetworkManager | grep dhcp4
```

An amp already in that state is put right by restarting the two once the
network is up: `sudo systemctl restart smartamp-sendspin smartamp-voice-assistant`.
If Home Assistant has adopted `lva-000000000000`, delete that ESPHome entry and
add the amp again under its real name.

## Home Assistant does not discover voice

If `smartamp-voice-assistant` reports that audio routing did not become ready,
run `smartamp-doctor`. Its PipeWire section checks the two halves separately:
the status file at `/run/user/*/smartamp-audio-status.json` must name the
output `sink` (check `smartamp-audio-manager` logs for the HiFiBerry match if
not), and `pactl list sources short` as the `smartamp` user must list
`smartamp_voice_input` (the array's capture node, renamed by the WirePlumber
rule in `/etc/wireplumber/wireplumber.conf.d/60-smartamp-voice-input.conf`)
and `smartamp_voice_capture` (the mono ASR source the loopback in
`/etc/pipewire/pipewire.conf.d/60-smartamp-voice-capture.conf` lifts from
it), and `pactl get-default-source` must answer with the latter. The doctor
also looks for the array `respeaker_board` names, by USB id, so a unit
configured for an XVF3800 with a ReSpeaker Lite plugged in (or the reverse)
fails there by name: the two match different node names and want different
capture channels, and neither works under the other's settings.

If the array is plugged in but `smartamp_voice_input` is missing, WirePlumber
did not rename its node: compare the ALSA name in `pactl list sources short`
against the rule's pattern, and check the card is on a profile with an input
(`pactl list cards`), which the rule asks for but a stored profile can
override; `pactl set-card-profile <card> output:analog-stereo+input:analog-stereo`
puts it right. If `smartamp_voice_input` is there but `smartamp_voice_capture`
is not, check that PipeWire still has the loopback loaded: `pw-cli ls Module`
as the `smartamp` user should list `libpipewire-module-loopback`. The loopback
loads when PipeWire starts, before WirePlumber has enumerated the array, and
WirePlumber destroys a stream whose named target is missing unless the stream
also sets `node.linger`; a loopback whose stream is destroyed unloads itself,
so a drop-in without that line leaves no module and no source, with nothing
in the journal at the default log level. If `smartamp_voice_capture` exists
but the assistant hears silence, the loopback is not linked to the node: `pw-link -l` shows whether
`smartamp_voice_capture.input` has a link from `smartamp_voice_input`, and the
node's channel positions (`pactl list sources`, Channel Map) must include the
one the drop-in names, front-left for channel 0 or front-right for channel 1.

Ensure the Pi and Home Assistant share an mDNS-capable LAN/VLAN, and ports 6053/tcp and mDNS are not filtered. Add it
manually through **Settings → Devices & services → ESPHome** using the Pi IP and port 6053 if discovery is blocked.
