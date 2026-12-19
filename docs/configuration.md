# Configuration

Every supported setting is listed and explained in `ansible/inventory/group_vars/all.yml`, which holds the answer all
the amps share. A unit sets what makes it that unit — its hardware, its power flags, and the names it advertises — in
`ansible/inventory/host_vars/<hostname>.yml`. Re-run `make provision` after changing either, or
`make provision LIMIT=<hostname>` to reconfigure one amp.

Three settings have no value in `all.yml` at all, because no amp is the base build: every unit names its own
`hifiberry_board`, `respeaker_board`, and `streamdeck_enabled` in its `host_vars`, and preflight refuses a unit that
leaves one out, by name. What follows from each choice — the overlay, the capture channel, the array's firmware pin,
whether there is a ring to light — is derived, so naming the three is normally all a unit's hardware takes.

The other defaults in `all.yml` are deliberately the conservative ones: no USB sound card, no bootloader power
flags, no e-paper panel. A new unit names its three and turns on what else it actually has.

The physical side — what to buy, what each board can do, power and wiring — is in [hardware](hardware.md), and the
first-run walkthrough is in [setup](setup.md).

## Audio

`smartamp_audio_quantum` sets PipeWire's default and minimum processing quantum
through `pipewire.conf.d/50-smartamp-clock.conf`. It defaults to 512 frames at
48 kHz (10.67 ms); accepted values are 128, 256, 512 and 1024. Clients can request
a larger cycle, but ordinary latency requests cannot pull the graph below this
floor. This gives the processing threads more scheduling headroom than the
previous loopback-driven 256-frame cycle. A live metadata override can still
force a different quantum, so check the actual `QUANT` and `RATE` in `pw-top`.

Which device paces that cycle is not a setting. `wireplumber.conf.d/53-smartamp-output-clock.conf` gives the HiFiBerry
output a `priority.driver` above anything WirePlumber assigns on its own, so the amplifier's DAC is the clock for
every graph it plays in and each input or the microphone array follows it. In `pw-top` the output is the unindented
row with the buses, bridges, inputs and the array's playback endpoint listed beneath it; a different device at the
head of that tree while music plays means the rule did not apply ([architecture](architecture.md)).

The graph's rate is not a setting either: the same file fixes it at 48 kHz, and `pw-metadata -n settings` shows
`clock.allowed-rates` as `[ 48000 ]`. The DAC plays 44.1 kHz perfectly well; the amp does not follow a track's rate
because it is a mixer with one clock, not a stream into a DAC:

- Music, the assistant's voice, the USB sound card (`usb_audio_sample_rate`, 48 kHz) and the echo reference all run
  in one graph. At 44.1 kHz the resampler would only move onto those.
- Following the rate track by track means re-opening the HiFiBerry at the new rate, which on the speakers is a click
  of the kind the clock-driver rule exists to prevent.
- The echo canceller's measured set is in frames: 1920 frames of headroom is 40 ms at 48 kHz and about 43.5 ms at
  44.1 kHz, so each rate would need its own `make tune` values.
- Nothing would be bit-perfect anyway. The music level, each source's trim and the duck are applied in software on
  the music bus, so the samples are rewritten before the DAC whatever the rate.

So anything that arrives at another rate is resampled on the Pi, and the place to avoid that is the sender. Sendspin
offers Music Assistant every rate PipeWire will accept (48, 44.1, 96 and 192 kHz), and Music Assistant's default
**Sample rate selection** for a player, `Smart`, sends each track at its own rate: on office-amp every stream arrived
as 44.1 kHz FLAC and was converted by PipeWire. Set that player setting (it is an advanced one) to **48 kHz** on every
amp, and Music Assistant resamples on the server instead and the Pi does none. Not `96 kHz` or `Highest supported by
player`: the amp only advertises those because PipeWire accepts anything, and it would resample them back down to 48.
Sendspin's own `--audio-format` does not help, since 48 kHz is already its first choice and it still lists the others.
The rate each stream was negotiated at is in the journal:

```sh
sudo journalctl -u smartamp-sendspin --no-pager | grep 'Audio stream configured' | tail -1   # sample_rate=48000
```

`smartamp_loopback_latency_ms` remains 20. The manager's `module-loopback`
uses this as a delay target and asks for a quantum about one third of it
(320 frames at 48 kHz, rounded down to 256 without our floor). The input
clients' `pw-loopback --latency` requests a processing cycle directly
(960 frames for 20 ms). At smaller cycles the music bridge can
[add delay to meet its target](respeaker-lite.md#shorter-usb-playback-queues).
Neither setting guarantees end-to-end latency,
and the USB/aux path crosses both types of loopback. Under the 512-frame floor the
reference's value has no measurable effect at all (20, 10 and 5 ms measured
identical inside the DSP). `smartamp_aux_latency_ms` and `smartamp_usb_latency_ms`
override only the aux and USB clients' requests.

The echo reference's timing is set by two buffers instead, and by one register in
the array. `smartamp_output_headroom_frames` (1920, 40 ms) holds the amplifier's
output back so the echo leaves the speaker after the reference reaches the array;
without it the reference was 25 to 33 ms late, past what the array can correct,
and the canceller did nothing. `smartamp_aec_reference_period_frames` (64) is the
array's USB playback period; PipeWire's default let the reference wander about
150 ppm, which the canceller cannot follow. `respeaker_sys_delay_samples` (184)
then trims the reference to 28 to 42 samples ahead of the echo, and
`respeaker_reference_gain` (1.5) and `respeaker_mic_gain` (32) set the two gains
the canceller sees by the XMOS procedure. These five are one measured set, taken on
office-amp; a unit that measures differently overrides them in its `host_vars`.
`make tune LIMIT=<unit>` produces them: it measures the delay, the two gains and
the output headroom inside the array and prints all five as `host_vars` lines, the
period as deployed ([e2e](e2e.md#tuning-the-echo-canceller)). Changing the quantum,
the headroom or the period moves the reference, so re-run it rather than measuring
from separate PipeWire recordings. The headroom is that much added
latency on everything the amp plays, and is installed only with voice. See
[timing validation](troubleshooting.md#audio-timing-validation).
It is the XVF3800's need, not the Lite's, which estimates its own delay: office-amp
runs a Lite at 0, because at 1920 a computer playing over USB ran 62 ms behind its
own headphone DAC, enough to see on lips
([respeaker-lite](respeaker-lite.md#the-output-headroom-and-lip-sync)).

`hifiberry_board` names the fitted board — `dac2adcpro` (DAC2 ADC Pro, the DAC the AAmp60 add-on amplifier sits on) or
`amp100` (Amp100, an amplifier with its own DAC) — and has no default: each unit sets it in its `host_vars`. It cannot
be detected: the recipe sets `force_eeprom_read=0` so the
chosen overlay configures the HAT rather than whatever its EEPROM claims. The overlay, whether the board has an ADC,
and whether its amplifier can be muted all follow from `ansible/roles/smartamp/vars/boards.yml`, and a setting the
board cannot honour fails preflight by name.

The Amp100 has no ADC, so it has no analogue line-in. `smartamp_aux_enabled` is refused there, the generated
`audio.json` carries no `aux` source at all rather than a permanently unavailable one, and `hifiberry_aux_gain_db`,
`hifiberry_aux_input_left` and `hifiberry_aux_input_right` are not written. `audio.json` lists only the sources the
hardware has — the same is true of `usb` when `usb_audio_gadget_enabled` is off — and that list is what the deck greys
its route keys against, so the AUX key on an Amp100 draws unavailable and does nothing rather than needing to be edited
out of the compiled layout. The same two flags decide what `audio-inputs.json` lists, and a unit with neither input is
sent no inputs app. See [controls](controls.md#audio-routes--type-audio-with-a-source) and
[audio inputs](audio-inputs.md).

`hifiberry_auto_mute` (Amp100 only) ties the board's hardware mute line to the audio device opening and closing, so the
amplifier is muted whenever nothing is playing and unmuted before the first sample arrives. It is the answer to an
amplifier hissing into a quiet room, and it pairs with `smartamp_idle_teardown_seconds` below, which is what creates
that silence in the first place. It is also the one power lever the Amp100 has that the AAmp60 does not: on
`bedroom-amp` in November 2026, idle with the playback device closed, holding the mute line took the draw at the wall
from 4.5W to 3.3W, and releasing it put it back. Off by default, because muting an amplifier can be audible as a click
on some speakers; `bedroom-amp` has it on, its speakers having made no sound either way. To try a unit before
committing it to a reboot, drive the line by hand with nothing playing and listen: `sudo pinctrl set 4 dh` mutes,
`sudo pinctrl set 4 dl` unmutes.

`hifiberry_aux_gain_db` is the analogue ADC input gain. Start at `0`; line-level sources can clip if this is raised too
far. `hifiberry_output_volume_percent` is the DAC's hardware output ceiling at boot, not the playing loudness — its
percent scale is logarithmic (about −1 dB per point below 100), so values much below 90 attenuate to silence. Both
boards expose that one `Digital` control, whose switch is the DAC's own mute: off from boot until the audio manager
has found the output, so that WirePlumber probing the card is not heard ([architecture](architecture.md)). The ceiling is also the speaker protection: every day-to-day gain lives in
PipeWire, so a transient that escapes them — a client stream in the instant before the manager lands its gain, driver
garbage, a graph glitch — otherwise reaches the amplifier at full scale as a genuinely loud pop. The default of 90
trades 10 dB of rarely-used maximum loudness for a hard cap on that worst case. The deck's `AMP CEILING` key (and
`set-output-ceiling` on the control socket) can move it between 70% and 100% while the unit runs, for a room that
turns out too quiet or too loud; the card keeps that across a manager restart and the next boot restores this value,
so a change that should stick belongs in the unit's `host_vars`. A WirePlumber soft-mixer rule (deployed by
`tasks/audio.yml`) keeps PipeWire's volume handling in software on the HiFiBerry: without it WirePlumber maps sink
volume onto the same `Digital` control, and the audio manager pinning the output sink at 100% would quietly push the
ceiling back to 0 dB. The rule is a property of the ALSA card, not of its output node, and a rule that fails to apply
says nothing, so `smartamp-doctor` reads every `Digital` playback channel back: it passes at this value, warns at any
other even level (the deck moved it, or WirePlumber is on the control — and at 100% it cannot tell which), and fails
if a channel is unreadable, the channels differ, or the level is below the 70% floor.

Loudness itself is two independent levels held by the audio manager: the **music level** (Sendspin, USB computer audio,
and aux) and the **voice level** (everything the assistant plays). The output sink is pinned at 100% and each level is
a gain on that class's own bridge stream, so voice speaks at its set loudness whether the music is at 5% or 80%. The
volume dial and Music Assistant's volume for this player both move the music level;
`smartamp_startup_volume_percent` sets the music level at boot to 40% by default. `office-amp` overrides it to 50%.
Because the sink is pinned, the manager also holds any stream that
plays straight at the output — something not routed through a bus — at the music level rather than letting it play at
full amplifier gain once the stream has been discovered. Direct clients can still produce an initial burst before
reconciliation; use the named buses for normal playback.

Each music source also carries a trim of its own — `smartamp_sendspin_volume_percent`, `smartamp_usb_volume_percent`,
and `smartamp_aux_volume_percent` — the share of the music level that source plays at, for bringing sources in line
with each other (USB computers tend to play hotter than Sendspin). All three default to 100, meaning the music level
untouched. The audio manager is a mixer: `audio.json` gives it the source names and their trims, every source is
whatever streams play into the one music bus under that name (a stream's `smartamp.source` property; a stream with no
tag is `default_source`, which is `sendspin`), and the manager holds each stream at its source's trim, so the trims
balance the sources against each other and the bus's level is what they all follow. Every source shares that bus, so
all of them are dipped when the assistant speaks. The manager publishes each source with its trim, and the deck's
[TRIM folder](controls.md#the-levels-page) puts each source on its own dial, which is the way to find a balance by ear; the
audio manager saves that on clean exit for service restarts; reboot restores inventory,
so bring the number that works back to inventory for a permanent change. Provisioning a changed trim takes effect on
the restart it causes, because a saved setting whose inventory default has moved is dropped.

Music Assistant's volume for this player is the music level, in both directions. The Sendspin client runs with
`--hardware-volume`, which puts it on the PulseAudio volume backend: it sets, reads, and subscribes to its output
sink's volume and mute rather than scaling its own samples. That sink is the music bus, because the bus is the default
sink, so Music Assistant's slider moves the room — and when the volume dial or a USB host moves the level instead, the
manager writes the register, the client's subscription fires, and it reports the new level back to Music Assistant as
its own player volume. One loudness for the room, however it was set, and the only way to set it at all on a unit with
no Stream Deck.

Two details follow from that. It is the player's volume, never a group command: the client's MPRIS `Volume` property
sends a group command instead, so nothing here writes it, and Music Assistant player groups are unaffected. And the
register is a control surface rather than the gain — the level itself stays on the bus's bridge — so the round trip
costs one debounced reconcile: a slider move is heard within a fraction of a second, not instantly.

Graph events coalesce for 300 ms from the first event; later events cannot
postpone that deadline. Volume-write echoes participate in that check because
the same event can report another client's volume, mute or playback change.
Settled graph reconciliation writes only values that differ, so the follow-up
check becomes quiet. The inputs app also coalesces graph events, while ALSA
USB capture-rate notifications still schedule immediate work. Its two-second
fallback look reads only what needs no PipeWire query — the manager's status
file, the gadget's host, a loopback that died — and lists the graph again only
when an event says it moved, while a loopback it started is still arriving, or
once a minute regardless, so an amp at rest is not spawning `pactl` every second.

Gain fades advance on 50 ms selector deadlines, using elapsed monotonic time.
The music and voice bridges fade concurrently after the output guard releases;
the manager services controls and graph events between steps. A late tick skips
obsolete steps, a reversed fade starts from its last applied level, and music
mute cancels its ramp immediately. A failed write cancels that ramp and schedules
reconciliation; removing its stream also cancels it. These are control-rate
volume writes, not sample-level de-clicking, and each external command still
uses the existing five-second failure timeout.

Device match expressions search every PipeWire/Pulse node property. Use `pactl list sinks` and `pactl list sources` on
the Pi if your firmware exposes different names.

## Logging

No component writes a log file of its own. Every service logs to stdout/stderr and systemd captures it in the journal,
so `journalctl -u <unit>` is the only place to read logs: `smartamp-controller`, `smartamp-audio-manager`,
`smartamp-voice-assistant`, `smartamp-sendspin`, `smartamp-audio-inputs`, `smartamp-usb-audio-gadget`, and
`smartamp-hifiberry`.

`smartamp_journal_in_ram` chooses where that journal is stored, through
`/etc/systemd/journald.conf.d/smartamp.conf`:

| Setting | Storage | On-disk location | Cap | Survives reboot |
| --- | --- | --- | --- | --- |
| `smartamp_journal_in_ram: true` | `volatile` | `/run/log/journal/` (RAM) | 32M | No |
| `smartamp_journal_in_ram: false` | `persistent` | `/var/log/journal/` (SD card) | 64M | Yes |

Flip it to `false` while chasing a crash so the evidence survives, and back to `true` for normal duty to spare the card.

Set `smartamp_debug_logging: true` and re-provision to trace every action — deck input, route commands, Home Assistant
service calls, LVA commands, and each `pactl` invocation the audio manager makes. It sets `SMARTAMP_LOG_LEVEL=debug` in
the controller, audio-manager and audio-inputs units; all default to `info`.

Set `smartamp_aux_enabled` and `smartamp_usb_enabled` to choose whether the aux and USB sources start switched on at
boot. Both default to off. Each is a channel of the audio manager's mixer: "off" is that source's streams held at
silence, and the toggle fades them between silent and the source's trim over ~200 ms. The streams themselves are the
[audio inputs app](audio-inputs.md)'s, and the USB one is additionally gated on the computer actively streaming to
the gadget: the app only runs its USB loopback while the gadget card's `Capture Rate` control reads a non-zero rate,
because the gadget's capture clock only ticks while the host holds its playback stream open. A computer that is
plugged in but playing to another output, or a cable that was unplugged, leaves a dead clock that would stall the
whole output graph and silence everything else — including Sendspin and Home Assistant media on the music bus.
Enumeration (`/sys/class/udc/*/state` reading `configured`) cannot gate this: with the recommended VBUS-blocking
adapter the port never reports a disconnect, so that file stays `configured` after an unplug until the next replug.
Toggling USB on with nothing plugged in or nothing playing is therefore safe — the source simply waits for a stream
to arrive.

The gadget's ALSA card boots with no active profile: it has no PipeWire-visible mixer path, so WirePlumber is offered
only "off" and "pro-audio" and picks neither. The inputs app switches a parked card to its pro-audio profile itself;
that is what creates the capture node it loops into the bus. Keep `usb_audio_sample_size_bytes` at `2` (16-bit) —
the dwc2 gadget controller corrupts 3-byte (24-bit) samples on its isochronous endpoints, which plays as loud static
with the audio faintly underneath.

The gadget advertises a UAC2 mute/volume control, and the connected computer's writes to it land on the gadget card's
`PCM Capture` ALSA controls. The inputs app keeps those and the music bus volume/mute converged in both directions
(an `alsactl monitor` stream wakes it on host changes): change the volume on the computer and the amp follows, turn
the amp's dial and the computer's slider follows, and the computer's mute key is the amp's volume mute, so it
silences every music path and never the assistant. Whichever side moved since they last agreed wins; if both changed,
the music bus wins so a dial or Sendspin command is not pulled back by a stale host reading. On gadget or bus
recreation, the room's current volume/mute seed the host controls. Which inputs the app runs, and on which devices,
is `audio-inputs.json`; see [audio inputs](audio-inputs.md).

The aux stream is on the bus whenever the graph is awake, whether or not the source is on; the toggle fades it
between silent and its trim. Connecting the stream on demand used to land any DC offset on the line input as a step
on the speakers — at full amplifier gain, since the volume dial only scales PipeWire — so the pop-prone connect
always happens silent: the inputs app creates the stream at 0% and the manager fades it up to the source's level only
once it sees it. The fade is a run of volume writes rather than a sample-level ramp. Stream Deck route toggles last
until the next reboot; every boot starts from these inventory defaults.

`smartamp_idle_teardown_seconds` (default 180, 0 to disable) is the power saver: the persistent loopbacks are what
keep the HiFiBerry DAC/ADC path clocked and the XVF3800 playback endpoint awake even in silence, worth roughly a watt
at the wall. After that many seconds with nothing playing — no client stream on any sink (including USB playback), no
voice session, and the streams of a switched-off source not counting — the audio manager unloads the music and voice
bus bridges and the AEC reference, the inputs app drops its aux loopback, and the devices suspend. The null sinks stay loaded so Sendspin and LVA keep
their PULSE_SINK targets, and the wake-word capture path is untouched. Everything rebuilds within about a second and a half of a
client stream appearing, a voice session opening (the controller's duck/meter request arrives before the first TTS
audio), the USB host starting to stream, or a route being toggled on. The rebuild happens behind a mute on the output sink,
held until every fresh bridge stream is seen and, on a unit with an aux input, until the inputs app has its capture
running (opening it resets the DAC's clocks, which only a muted output hides; the wait is bounded at three seconds); each bridge is held at nothing as soon as it is seen (it is usually born there,
the teardown having parked the last one at nothing before unloading it), and faded up to its level
over a quarter of a second only after that mute has lifted, so the first moment of music after a long quiet spell
arrives as a ramp rather than a pop, a little delayed. Connections into the music bus are also guarded until their
input trims apply.
Failed reconciliation withdraws readiness; delayed streams keep the output guarded for a retry. That guard is the
only thing that mutes the sink — the volume mute is a gain on the music paths, not a sink property — so a sink found
muted is simply released once the graph settles. Idle-wake AEC timing and cancellation recovery
still need measurement; a silent reference during idle does not establish how well cancellation resumes.
The teardown knows nothing of the deck's resting states (see
[Standby and sleep](controls.md#standby-and-sleep)): a dimmed or dark panel changes nothing on the audio side, and
the quiet spell alone earns the release, on a unit with a deck exactly as on one without. To look at the idle state
without waiting it out, send `force-idle` over the control socket: it deems the quiet spell served, so the next
reconcile releases the bridges if nothing is playing, and is simply forgotten if something is. It is a one-shot, not a
held request, and does nothing when the teardown is disabled.

```sh
sudo -u smartamp python3 -c 'import socket; s = socket.socket(socket.AF_UNIX); s.connect("/run/user/'"$(id -u smartamp)"'/smartamp-audio.sock"); s.sendall(b"{\"command\":\"force-idle\"}\n"); print(s.recv(65536).decode())'
```

The socket lives in the service account's private runtime directory, hence `sudo -u smartamp`; watch for
`releasing the idle bridges` in the `smartamp-audio-manager` log, or `"idle": true` in the status file.

In full sleep,
`smartamp_sleep_usb_power_off` additionally powers off the Pi's USB-A ports through the kernel's per-port `disable`
attribute — which both cuts VBUS and forbids re-enumeration; a bare power-off is undone by the hub driver within a
second — taking the Stream Deck and ReSpeaker down entirely. Provisioning installs a systemd-tmpfiles entry that
lets the service account write those attributes (the port devices carry no udev properties, so no udev rule can),
and a logind override that hands the board's power button to the controller as the sleep/wake toggle — pressing it no
longer shuts the Pi down. Which port attributes those are is a property of the board
(`ansible/roles/smartamp/vars/boards.yml`): four one-port root hubs on a Pi 5, and on a Pi 4B the four ports of the
internal VL805 hub listed twice, once for its USB2 half and once for its USB3 half, because power only drops when both
are switched. On both boards the sockets are ganged, so this takes every USB-A device down together. A Pi 4B needs
VL805 firmware `000137ad` or newer for the switch to do anything, and has no power button, so provisioning leaves stock
`logind` handling alone there and presence returning becomes the only wake for a slept board. A Pi Zero 2 W has an
empty list — its one OTG port takes VBUS straight off the 5V rail with no switch in the path, and its devices hang off
a self-powered hub, so disabling the root port would drop them off the bus without saving a watt — and preflight
refuses the flag rather than promise a saving that cannot happen. A device re-enumerating after a power cycle can be
probed before its capture side is ready, so the audio manager also repairs a voice card that comes back with no input
profile by switching it to the best profile offering a source. The ReSpeaker's ring needs the same patience: the array
answers USB several seconds before its firmware has finished starting, and it comes up in its own direction-of-arrival
effect over whatever was written into that gap, without any transfer having failed. The controller therefore rewrites
the whole face on a slow tick for twenty seconds after the device starts answering again rather than trusting one
successful write.

Voice ducking is enabled by `smartamp_voice_ducking_enabled`. Every music input shares the
`smartamp_music_sink_name` bus and fades down to `smartamp_voice_duck_volume_percent` per cent of its normal level
during an Assist interaction — the value is the level the music plays *at* while ducked (reduced to 15%, not by 15%),
and it returns to 100% afterwards. `smartamp_voice_duck_fade_ms` controls the transition. The controller requests
ducking over the audio manager's control socket, which releases the request automatically if the controller disconnects.
A clip played on the assistant's exposed media player ducks the same way for as long as it plays, and the strip shows
an announcement banner while it does.

Aux is on that bus too, so it ducks with everything else. The flag only decides whether the assistant dips the bus —
the bus itself is the music path either way, because its sink volume is the music level's public face. A unit that
wants an analogue input which never ducks gives aux `"target": "output"` in the generated `audio.json`, at the cost of
it no longer following the shared music level.

Voice playback has a bus of its own, `smartamp_voice_sink_name`, so how loud the assistant speaks is fully independent
of the music level. `smartamp_voice_startup_volume_percent` sets the boot level for TTS, timer chimes, and announcements
to 40% by default. `office-amp` also sets it explicitly to 40%. From boot onwards the level belongs to the deck:
the SYSTEM folder's second dial sets it,
and the volume dial adjusts it live whenever Assist is listening, thinking, speaking, or ringing a timer. Like the
route toggles both levels survive a clean audio manager restart (the manager restores them before playback) but return to the
inventory defaults on reboot. The volume mute keeps that independence: it silences the music paths and leaves the
voice bus alone, so a muted amp still answers, rings, and announces out loud — provided the announcement is made
through the assist satellite (`assist_satellite.announce`), which plays on the voice bus. An announcement sent to the
Music Assistant player travels with the music and is muted with it. Like the levels, the mute is restored by the
manager before playback after a clean restart and clears on reboot.

### Speaking up in a noisy room

`smartamp_voice_noise_boost_enabled` (default `false`; `kitchen-amp` turns it on) has the assistant speak up when the
room is noisy and settle back when it is quiet, so the voice level that is right at breakfast is still heard over an
extractor fan. Only the assistant follows the room: replies, timer chimes and announcements. Music never moves, and
the voice level itself, on the deck and in Home Assistant, stays where it was set.

The audio manager reads how loud the room is from the source the assistant already records, and only while the amp is
silent: not while music, a reply or a timer plays, nor for three seconds after. So the amp never mistakes its own
sound for the room, and the cost is that music already playing when the cooking starts leaves the boost where it was
until the amp next falls silent. The mechanism is in [architecture](architecture.md#audio-ownership).

| Setting | Default | What it does |
| --- | --- | --- |
| `smartamp_voice_noise_boost_percent` | `40` | What a loud room adds, as a percent of the voice level: a level of 50% plays at 70%, about 9 dB, a little under twice as loud. Never past 100%, so a level already near the top has little to rise into. The device page's **Noise boost** slider moves it until the next reboot. |
| `smartamp_voice_noise_quiet_db` | `-60` | The room's level, in dBFS at the capture source, at or below which nothing is added. |
| `smartamp_voice_noise_loud_db` | `-40` | The level at or above which the whole boost is added. Between the two it is a straight line, in steps of five points. |
| `smartamp_voice_noise_window_seconds` | `30` | The reading is the median of this much of the room, so a shout or a dropped pan does not move it and a fan coming on does within the minute. |

The quiet and loud defaults are starting guesses, not measurements. To set a room's own pair, turn the feature on,
open the amp's device page in Home Assistant, and read the **Room noise** history through a quiet evening and a noisy
one: the quiet figure is where it rests, the loud one where it sits with everything running. Put both in the unit's
`host_vars`, settle the strength with the **Noise boost** slider, and write that there too. The figures belong to the
array's microphone gain (`respeaker_mic_gain`), so read them again if `make tune` ever moves it.

It needs an array whose output has a fixed gain. The XVF3800's ASR output does; a ReSpeaker Lite levels and
noise-suppresses its own output, so its level says nothing steady about the room, and preflight refuses the flag
there. `smartamp-doctor` checks that the room is being read and prints the reading. `make e2e` sets the strength to
`0` for its run and puts it back.

The manager's `--state` file is `/run/user/<uid>/smartamp-audio-state.json` in the
deployed service. It saves requested music volume and mute, voice volume, and source
trims and toggles only when exiting normally (including SIGTERM and SIGINT), using
an atomic replacement. There are no settings writes on volume changes or graph
reconciliation. A crash or forced kill keeps the previous clean snapshot, if any;
a missing, unreadable, or invalid file falls back to inventory defaults. Each
setting is saved beside the inventory default it was saved under; one whose default
has changed since takes the new default and the rest are restored, so a provision
that moves a level is not undone by the restart it causes. The file
is in RAM and disappears on reboot. Hardware ceiling and temporary voice-session
requests are not saved. New sources use their configured defaults and removed
sources are ignored. The separate status file remains a live graph report.

## SD-card endurance

The image is tuned for minimal flash writes. `smartamp_journal_in_ram: true`
keeps systemd logs for the current boot in RAM instead of on the card (see
Logging above for the paths and the reboot trade-off), and
`smartamp_swapfile_enabled: false` removes the
stock dphys-swapfile so memory pressure cannot grind the card — if RAM is ever
exhausted, the kernel OOM-kills the largest process and systemd restarts it.
Route toggles and duck requests live in the audio manager's memory and travel
over a Unix socket in the runtime directory; the audio status file lives under
`/run`, which is RAM-backed. Routine operation therefore never writes to the
card, and route toggles reset to inventory defaults at boot.

`smartamp_zram_enabled: true` buys headroom back without giving up any of that.
zram is a compressed block device in RAM used as the swap device itself, sized
by `smartamp_zram_percent` (default 50, a percentage of total RAM). An evicted
page is compressed and kept in memory, so nothing reaches the card. Because
there is no backing store, a genuinely full zram still ends in an OOM kill and
a systemd restart, exactly as with no swap at all.

This is deliberately not zswap. zswap is a compressed cache *in front of* a
real swap device: it needs a swapfile or partition to exist, and it writes back
to that device once its pool fills. On a Pi with disk swap removed it does
nothing, and enabling one to feed it would put the card back in the path.

Two kernel defaults are tuned alongside it in
`/etc/sysctl.d/60-smartamp-zram.conf`: `vm.swappiness` goes up to 150, because
reclaiming an anonymous page now costs a decompress instead of a card read and
is cheaper than evicting page cache that would have to be re-read; and
`vm.page-cluster` goes to 0, so a fault stops reading eight pages ahead — pure
added latency when the swap device has no seek cost. Turning the flag off
removes the generator, its configuration, and this file, and puts both sysctls
back to their stock values.

`smartamp-doctor` reports available memory and whether zram is actually swapped
on, which is the number to watch when moving to a board with less RAM. A Pi
Zero 2 W's 512MB is the tightest this stack runs in, and the one board where
turning zram off is likely to end in an OOM kill.

## Power

`smartamp_power_off_on_halt: true` sets `POWER_OFF_ON_HALT` in the bootloader EEPROM, so halting the board drops its
rails rather than leaving them energised. Because the whole stack is fed from one 20V brick through the AAmp60, that
takes the amplifier's roughly 2W quiescent draw down with the Pi: `sudo poweroff` measures at about 0W at the wall,
with no need to cut the plug to reach that floor.

The trade-off is waking it again. A halted board is not reachable over the network, so only the dedicated power button,
an RTC wakealarm, or a plug power-cycle boots it — plan any away-from-home automation around that before turning the
flag on. A Pi 4B has no such button, and cannot substitute `smartamp_wake_on_gpio` for one while keeping the floor: see
below. At near-zero load the brick's capacitors also hold the rail for a
surprisingly long time, so a plug cut has to
last **at least 60 seconds** before switching back on, or the Pi never sees the gap. Cutting the plug shortly after the
shutdown completes and simply switching it on at arrival avoids the problem entirely — which is what
`smartamp_wait_for_power_button: false` protects. Its EEPROM key, `WAIT_FOR_POWER_BUTTON`, exists on flagship models
since the Pi 5 only and does anything only when `POWER_OFF_ON_HALT` is set (preflight rejects both combinations that
would make it a lie): turn it on and the first boot after power
was removed halts immediately and waits for the dedicated power button, so restoring the plug would no longer wake the
amp on its own. Left off, power coming back is a normal boot.

`smartamp_wake_on_gpio: false` pins `WAKE_ON_GPIO`, which chooses whether a halted board can be woken by pulling GPIO3
or GLOBAL_EN to ground. Raspberry Pi document it as *not relevant* from the Pi 5 onwards, because the dedicated power
button wakes the board from HALT or STANDBY whatever the setting says, and `POWER_OFF_ON_HALT` needs no help from it
there. On a Pi 5 it is therefore managed purely so a re-flashed EEPROM cannot come back with a different value;
changing it will not alter how that board wakes.

On a Pi 4B the two flags are **mutually exclusive**: that bootloader ignores `POWER_OFF_ON_HALT` whenever
`WAKE_ON_GPIO` is set, because watching GPIO3 means leaving the PMIC partly up. Setting both does not get you a wake
path *and* the floor — it gets you the wake path and a halt that quietly does nothing, which reads at the wall as a
powered-off amp still drawing a couple of watts. Preflight refuses the pair
(`wake_on_gpio_defeats_halt` in `boards.yml`). Leave `smartamp_wake_on_gpio` off there and start the board with a plug
cycle, which is what the deep-sleep routine does anyway; turn it on only if a wire to GPIO3 matters more than the
halted draw.

Bootloader settings are applied together in one staged EEPROM update (`ansible/roles/smartamp/tasks/eeprom.yml`) that
the firmware flashes during the reboot provisioning schedules; `PSU_MAX_CURRENT` is the fourth key this role owns on a
Pi 5. Which keys exist is a property of the board (`ansible/roles/smartamp/vars/boards.yml`): a Pi 4B firmware has
neither `WAIT_FOR_POWER_BUTTON` nor `PSU_MAX_CURRENT`, so those are neither written nor stripped there. Keys set by
hand outside the board's list are carried through untouched. Check the live values with `sudo rpi-eeprom-config`.

A Pi Zero 2 W has no bootloader EEPROM to update. A BCM2710 boots `bootcode.bin` from the card, so there is no
`rpi-eeprom-config` to read and no key to write: the board's list is empty, the whole task is skipped, and every one of
the three flags above must be false — preflight names whichever is on rather than dropping it silently. Halting there
leaves the rails energised, so `sudo poweroff` reaches the board's own small idle draw plus the AAmp60's ~2W rather
than the ~0W a Pi 5 or Pi 4B reaches; cutting the plug is the only way to the floor, and switching it back on is what
boots it again.

`smartamp_wifi_enabled` and `smartamp_bluetooth_enabled` control the on-board radios through the `disable-wifi` and
`disable-bt` boot overlays (`ansible/roles/smartamp/tasks/radios.yml`), which remove the devices entirely — that is
what actually stops their draw, where rfkill or a stopped daemon would leave the silicon powered. Flipping either flag
schedules the same reboot other boot-configuration changes do. WiFi is the larger of the two, roughly 0.2–0.4W, but it
stays on while the amp connects over it: preflight refuses to disable the radio while the Pi's default route is on a
wireless interface, so the sequence for the saving is plug in Ethernet, confirm the connection moved, then turn the
flag off and provision. Bluetooth is off by default — nothing in this stack uses it, and the flag also stops
`bluetoothd` on the running system — and turning it back on (say, for Bluetooth audio streaming) restores the services
and the radio at the next reboot.

`smartamp_wifi_off_at_boot: true` switches off the NetworkManager radio at
boot while keeping the Wi-Fi device available. The office amp uses this setting
with Ethernet. Provisioning requires a wired default route before applying it.
The Stream Deck's [Wi-Fi key](controls.md#wi-fi--wifibinding) can turn the radio
back on for the rest of the boot. With the boot policy unset, NetworkManager
keeps its saved radio state.

`smartamp_wifi_background_scan` is whether an amp on WiFi may leave its channel to look for a stronger access point.
NetworkManager asks for that by default: while the signal is below -70 dBm, a scan of every channel every 30 seconds,
about four seconds each, which is more than Sendspin has buffered and is heard as a stutter every half minute on an
amp with a weak link. It is `false` in `all.yml`, which suits a house with one access point, where there is nothing to
roam to; set it `true` where several share the network name. NetworkManager has no setting for the rule, so the flag
is a dispatcher script (`ansible/roles/smartamp/files/scripts/wifi-background-scan.sh`, installed by `radios.yml` as
`/etc/NetworkManager/dispatcher.d/60-smartamp-wifi-background-scan`) that clears it in wpa_supplicant each time a
connection comes up, and once during provisioning for the connection already up, so turning the scan off needs no
reconnect and no reboot. Turning it back on removes the script, and the scan returns with the next connection
NetworkManager brings up. The WiFi profile itself is untouched either way. `smartamp-doctor` reads the running rule
under **Network** and warns when it disagrees with the flag, or when the scan is on and the signal is low enough to
set it off.

`smartamp_hdmi_enabled` is whether the kernel's display stack loads at all. The stock image names
`dtoverlay=vc4-kms-v3d` in `config.txt`, which on every boot brings up the vc4 and DRM modules, an HDMI sound card
PipeWire lists beside the HiFiBerry, and a contiguous-memory reservation sized for a desktop: 256MB, measured on
`bedroom-amp`, a Pi Zero 2 W with 512MB. `false` comments that line out behind a `# SMART AMP HDMI OFF` marker
(`ansible/roles/smartamp/tasks/display.yml`) and `true` restores it, each at the reboot provisioning schedules. It is
`false` in `all.yml`, so every amp runs without it unless its `host_vars` opts in. Nothing in this stack draws through
it: the Stream Deck is painted on the CPU and sent over USB. A unit with the flag off has no display driver, so to
debug a board with a monitor, turn the flag on in its `host_vars` and provision, or uncomment the line on the card from
another computer.

It is not a power setting. On a modern headless Pi the HDMI PHY is already powered down when no display is attached,
so taking it out of the boot configuration measures at roughly nothing at the wall. (The old ~25mA `tvservice -o`
saving belongs to earlier firmware.) For
scale, the remaining floor is the board itself: a Pi 5 idles at about 2.5–3W, a Pi 4B rather less, and the AAmp60 adds
its ~2W quiescent
draw — the idle graph teardown, deck sleep, and the halt behaviour above are the levers for those.

## Voice

`voice_assistant_version` pins the upstream release tag that is checked out,
exactly as `sendspin_version` pins the Sendspin client. `make update-versions`
refreshes both to the latest release, along with the pinned `xvf_host`
commit and checksums generated into the role's `vars/main.yml` (that upstream
publishes no releases); review the diff, run `make test`, then provision to
roll the Pi forward. `respeaker_firmware_versions` pins the microphone arrays'
firmware the same way, one entry per array since the two share no versions,
with two differences: `make update-versions` checksums
the published images but never moves a pin, and provisioning only reports an array
running something else. `make firmware LIMIT=<unit>` flashes one unit, and on
an XVF3800 `make tune` follows it — see [xvf3800](xvf3800.md#firmware). A
unit's own pin, `respeaker_firmware_version`, is its array's entry unless its
`host_vars` names another, which is how one unit goes first
([respeaker-lite](respeaker-lite.md#firmware)). A unit whose array runs a firmware with no published image
sets `respeaker_firmware_check: false`, and its version is then shown without being compared with the pin. The upstream setup script installs its declared Python dependencies into
`/opt/smartamp/linux-voice-assistant/.venv`; no container runtime is used.
`voice_assistant_wake_model` defaults to `okay_nabu`, and is only the first start's choice: the wake word chosen on
the satellite in Home Assistant is stored in its preferences and wins from then on. Wake words live under one root,
`/var/lib/smartamp/lva/wakewords`, in Linux Voice Assistant's own layout: `internal` is a link to the models the pinned
release bundles, `downloaded` holds what Home Assistant sends, and custom microWakeWord or openWakeWord files go in
`custom/microwakeword` or `custom/openwakeword` and are selected by file name.
The remote Home Assistant Assist pipeline supplies speech-to-text,
conversation handling, and text-to-speech.

`voice_assistant_stop_model` is the word that abandons what the assistant is
doing, recognised on the Pi rather than in the pipeline, so it lands whether or
not Home Assistant is quick or reachable. Say it while the amp is talking, while
it is waiting on Home Assistant, or over a ringing timer, and the reply stops
mid-word, the request is withdrawn, and the ring blips green. Which of those
phases it is listened for over is compiled into the launcher adapter rather than
configured; the one phase deliberately left out is listening, because the words
being listened for are the request itself and "stop the music" would cancel the
request instead of running it. Its sensitivity is Home Assistant's **Stop Word
Sensitivity** number on the satellite device — lower it if a shouted stop is
missed, raise it if conversation trips it. Linux Voice Assistant keeps the
setting across a restart itself.

### Deciding you have finished talking

Left to itself, Home Assistant ends a request after one fixed run of silence,
chosen by the **Finished speaking detection** select on the satellite device.
One figure has to serve both "turn on the lamp" and a sentence with a pause in
the middle of it, so it is either slow or it cuts you off. The launcher adapter
scores the microphone locally instead and closes the speech-to-text stream
itself when the request sounds complete, which is a different thing from the
stop word above: the pipeline runs on and answers, rather than being abandoned.

Home Assistant is still the backstop for every turn the Pi declines to end, so
set that select to **relaxed** once this is on and let the Pi lead. Four
settings shape the decision:

- `voice_assistant_endpoint_silence_ms` (default `350`) — the silence that ends
  a request the Pi is confident about. Set it to `0` to switch local
  endpointing off entirely and hand the decision back to Home Assistant, in
  which case put that select back to default or aggressive.
- `voice_assistant_endpoint_patient_silence_ms` (default `900`) — used instead
  when you stopped after a word shorter than the phrase length below, which is
  what trailing off mid-sentence sounds like.
- `voice_assistant_endpoint_short_phrase_ms` (default `400`) — how long that
  final run of speech has to be to count as a finished phrase. The run
  tolerates the detector's flicker: dips shorter than 200ms sit inside the
  phrase rather than splitting it, so only a real hesitation starts a new one. Raising it makes
  more endings count as hesitant, which is a slower amp, not a safer one.
- `voice_assistant_endpoint_min_speech_ms` (default `500`) — speech that must
  have been heard before the Pi may end a turn at all, so a cough or a slammed
  door is left to Home Assistant rather than sent as a request. A two-word
  command is only around half a second of speech, so raising this much drops
  short commands back onto Home Assistant's timing.

Both decisions are logged with `voice_assistant_debug: true`: `Ended the turn
locally` when the Pi called it, and `Home Assistant ended the turn first` with
the figure it was still waiting for when it did not.

The detector itself is `pymicro-vad`, pinned by `voice_assistant_vad_version`
and installed into the satellite's virtual environment. If it is ever missing
the adapter says so once in the journal and leaves the timing to Home Assistant.

The XVF3800 already performs AEC, beamforming, dereverberation, noise suppression and gain control
([xvf3800](xvf3800.md)). Leave LVA software noise suppression disabled: it is single-channel suppression of steady
noise and can affect speech. Keep software gain unchanged until the hardware reference, clipping and capture channel
have been checked; then compare gain and sensitivity against repeatable wake and false-wake measurements. See
[wake word over music](xvf3800.md#wake-word-over-music).

`respeaker_board` names the microphone array — `xvf3800` or `lite`, with no default, so each unit sets it in its
`host_vars` — and it is the one array setting a
unit normally touches: the device match expressions, the capture channel, the controller's USB ids, the doctor's bus
check, the firmware pin, whether the echo reference is sent in mono or stereo (`smartamp_aec_reference_channels`), and
whether `xvf_host` is installed all follow from its row in
`ansible/roles/smartamp/vars/boards.yml`. So does `respeaker_led_enabled`: it is on where the array has a ring the Pi
can drive and off on a Lite, whose one LED the Pi can light only on the custom firmware; a unit whose Lite runs it
turns the flag on in its `host_vars`. See [hardware](hardware.md#which-microphone-array), [xvf3800](xvf3800.md), and
[respeaker-lite](respeaker-lite.md).

Either array's USB capture channels are separate DSP outputs, not a stereo pair. On the XVF3800 channel 0 is the
Conference stream (tuned for human listeners) and channel 1 the ASR stream (tuned for recognition); on the Lite both
channels carry the same processed output, and channel 0 is the one taken. `smartamp_voice_capture_channel` (defaulting to the array's
ASR channel) names the channel a PipeWire loopback drop-in lifts into the mono `smartamp_voice_capture_name` source
that becomes the default; set it to `null` to capture the device unmapped (a genuinely mono microphone), in which case
the array's own node, renamed to `smartamp_voice_input_name`, is the default instead. The voice assistant's capture is
hardcoded to one channel in its systemd unit because that mono source is the entire capture either way — a second LVA
channel would be forwarded to Home Assistant labelled as a far-end echo reference for server-side AEC, and on the
XVF3800 that channel carries the voice, not an echo reference. Startup waits for both sources to be published rather
than silently recording a different output. The channel is `0`, `1`, or `null`; the arrays present a stereo pair, and
preflight refuses anything else by name. Both drop-ins are PipeWire 1.x and WirePlumber 0.5 configuration, so voice
needs Trixie, as Sendspin already does.

### The amp's Home Assistant device

`voice_assistant_mac_address` keeps an existing ESPHome registration when an
amp moves between interfaces. Set it to the MAC address Home Assistant already
knows. With this setting, the satellite advertises the IPv4 address of its
default interface at startup. The office amp keeps its original voice identity
while advertising its Ethernet address.

The satellite's device page in Home Assistant (Settings → Devices & services →
ESPHome → the amp) carries a few Smart Amp entities beside LVA's own, added by
the launcher adapter (`files/smartamp_ha_device.py`):

- **Volume** and **Voice level** are separate 0–100% sliders under **Controls**.
  Volume sets the amp's music level. Voice level sets the level for replies,
  timer chimes, and announcements. Both follow changes from the amp's dials.
  See [levels](controls.md#levels).
- **AUX** and **USB** are switches under **Configuration**. Each appears on
  amps with the corresponding input and shares its state with the `SYSTEM`
  key on a Stream Deck.
- **Room noise**, **Voice boost** and **Noise boost** appear on a unit with
  `smartamp_voice_noise_boost_enabled`; see
  [speaking up in a noisy room](#speaking-up-in-a-noisy-room). Room noise
  (diagnostic) is how loud the room reads, in dBFS at the assistant's capture
  source, and reads unknown until enough of the room has been heard. Voice
  boost (diagnostic) is the percent of the voice level being added now. Noise
  boost, under **Configuration**, is the most a loud room may add; `0` reads
  the room and adds nothing.
- **Stream Deck brightness** under **Configuration** sets the panel's lit level
  from 5% to 100% on units with `streamdeck_enabled`. Moving the slider switches
  to manual mode. The room's sleep policy still dims or turns off the panel
  when it is idle.
- **Stream Deck auto brightness** under **Configuration** switches the panel
  back to following the room's light level. It appears on deck-equipped units
  with Home Assistant and `room.illuminance` configured. Changes from the
  `SYSTEM` dial also update both settings. The controller restores its defaults
  on restart.
  See [auto brightness](controls.md#auto-brightness).
- **Service states** (diagnostic): each Smart Amp unit the amp runs — the
  audio manager, the audio inputs, Sendspin, and the controller — as
  `running`, `failed`, `activating (auto-restart)` and so on, with how often
  it has restarted. Read once a minute.
- **Audio output** (diagnostic): `active` while the audio manager holds the
  output path open, `idle` once nothing has played for
  `smartamp_idle_teardown_seconds` and it has released it. Idle is when the
  HiFiBerry device is closed, so on an Amp100 with `hifiberry_auto_mute` it is
  also when the amplifier is muted and the amp is at its lowest draw. A unit
  whose teardown is `0` never leaves `active`.
- **Panel** (diagnostic, a unit with a deck): `lit`, `dim`, or `off`, the
  controller's own word for what room sleep is doing. `off` is the amp asleep,
  which with `smartamp_sleep_usb_power_off` is also its USB sockets unpowered.
  The controller reports each change over the socket it already holds to the
  assistant. Both are there to be read back later: their history beside a
  smart plug's power graph says what the amp was doing when the draw changed.
- **Versions** (diagnostic): the repository commit the last provision ran
  from (`-dirty` when it carried uncommitted changes), the pinned voice
  assistant and Sendspin releases, and the firmware the microphone array and
  the deck report, with the pin beside it when they differ. The firmware is
  read every ten minutes and reads `not connected` while a sleeping amp's USB
  power is off.
- **Restart** (diagnostic): reboots the Pi, as an ESPHome device's Restart
  button does. `voice_assistant_restart_button_enabled` (default `true`)
  controls it and the polkit rule that lets the voice assistant reboot;
  anyone who can press buttons in Home Assistant can then reboot the amp.
- **Shutdown** (diagnostic): halts the Pi. `voice_assistant_shutdown_button_enabled`
  (default `true`) controls it and its own polkit grant. Nothing on the network
  can bring a halted amp back: it takes the Pi 5's power button, or cutting and
  restoring its power, which a smart plug can do from Home Assistant — see
  [the Pi does not come back after a shutdown](troubleshooting.md#the-pi-does-not-come-back-after-a-shutdown).

Every value is sent only when it changes. New entities appear once Home
Assistant reconnects to the satellite, which follows any restart of the voice
assistant; reload the ESPHome entry if they do not.

## ReSpeaker effects

Inventory carries only `respeaker_led_enabled` and `respeaker_led_brightness`.
Which face each voice state shows is compiled into the controller and edited in
`apps/controller/src/voice/led-states.mts`, exactly as the deck layout is: one
line per state, so restyling the ring is an edit and a redeploy rather than an
inventory change. The ring is the XVF3800's. A ReSpeaker Lite has one LED, which
shows the first of the twelve colours each face paints, and only on the
[custom firmware](respeaker-lite.md#the-custom-firmware): the flag is off for a
Lite unless its `host_vars` turns it on.

```ts
thinking: new Spin('#7c4dff'),
listening: new ListenWave('#001018', '#0066ff', '#9df6ff'),
```

Each face is a class in `apps/controller/src/voice/leds/`, one per file, exactly
as a tile or a dial is. It draws itself: given the moment and the live levels,
it answers with the colour of every LED. Nothing maps a description of a face
onto a frame in between, so a new effect is a new class and a new line in the
state map, with nothing else to touch.

```ts
export class Spin implements LedAnimation {
    get framePeriodMs(): number { return this.periodMs / LED_COUNT }

    ring(nowMs: number): readonly number[] { … }
}
```

An animation declares `framePeriodMs` when it needs redrawing, and `demand` when
it paints from live audio, which is what stops the microphone array being read
or the voice bus being metered for a face that is not showing.

The ring is also the quickest sign that the Pi is still booting: it lights well
before the Stream Deck is painted, and long before the voice assistant finishes
waiting for the audio graph. So a voice socket that has never connected shows
`starting` — an amber spinner — rather than the red `disconnected` pulse, which
is held back for 90 seconds or until the socket first answers, whichever comes
first. Stopping the controller darkens the ring and resets the deck to its
firmware logo, so neither surface can leave a state showing for a daemon that is
no longer running.

| Face                          | What the ring shows                                                                                     |
|-------------------------------|---------------------------------------------------------------------------------------------------------|
| `Dark`                        | Every LED off.                                                                                          |
| `Solid(color)`                | One steady colour.                                                                                      |
| `Pulse(color)`                | The colour breathing, swelling and fading without ever reaching black.                                  |
| `Spin(color \| [color, color], options)` | Two LEDs facing each other, travelling round the ring behind fading tails. A pair of colours gives each head its own; `direction` turns it `'counter-clockwise'` and `periodMs` sets one turn. |
| `Blink(color)`                | The whole ring flashing on and off.                                                                     |
| `ListenWave(base, ripple, marker)` | The LED facing whoever is speaking, held dim in the marker colour and brightened by their voice, with ripples running outwards from it in their own. |
| `SpeechPulse(color)`          | The whole ring swelling with the assistant's own speech, metered off the voice bus.                     |
| `Flash(color, startedAt)`     | The whole ring lit once and faded out, from the instant it was asked for.                               |

The controller's provisioning mode shows `PROVISIONING_FACES`, beside the map in
the same file, instead of any of it: a slow amber `Blink` while `make provision`
runs, a slow orange one when the run has stalled, and a slow red one once it has
failed.

The firmware's own effects — breathing, rainbow, solid, and direction of arrival
— are no longer used. They cannot be driven from live audio, and mixing them with
frames drawn here meant two ways of saying what the ring should look like. The
controller now streams per-LED frames for every face, and asks the firmware for
nothing but `Ring` and `Off`.

`ListenWave` and `SpeechPulse` are the two that follow live audio. The first
reads the XVF3800's own DSP over the same USB control protocol the LEDs use, so
it needs nothing but the array. The LED facing the speaker never falls back to
the ring's own floor, so the array keeps pointing at whoever last spoke through
the gaps between their words, and their voice brightens it the rest of the way.
It carries its own colour too, a pale cyan against the ripples' blue, so the
direction reads as a different light rather than a brighter one; with nobody
placed there is no origin to travel from, so the whole ring answers the level in
the ripples' colour instead. The second needs a level the device cannot
report, so the controller asks the audio manager to meter the voice bus for as
long as that state is showing; with the manager unreachable the ring still
paints, holding a dim steady face instead of a pulse.

One face is shown for a moment rather than for a state: the ring blips green as
a conversation ends. Linux Voice Assistant answers a reply it means to follow up
with `listening` and one it is finished with with `idle`, so reaching idle from a
reply is what says the exchange is over — a continued conversation is never
signed off. Being a moment, it is asked for with the instant it began
(`conversationEndedFace` in `led-states.mts`) rather than sitting in the state
map, and any event arriving mid-blip ends it.

The ring is purely reactive: it renders the configured appearance for the
current voice, media, timer, mute, or error state and nothing else. There is
no separately controllable lamp mode, no persisted LED state, and no Home
Assistant light entity.

Feature flags are reversible: disabling voice, Sendspin, USB gadget audio,
or every controller consumer stops the relevant service and removes its
installed runtime artifacts. Persistent preferences and downloaded wake-word
models under `/var/lib/smartamp` are retained for a later re-enable.

## Stream Deck+

`streamdeck_enabled` turns the control surface on or off for one unit, in its
`host_vars` file. It has no default, so every unit says which it is: `office-amp`
is the one with a deck, and the other two are LED-only amps that set it to
`false`.

`streamdeck_firmware_version` records the firmware the deck should be running,
`2.0.3.4` today: the one the layout and the panel were last proven on. The end
of a provision and `smartamp-doctor` both read the deck's own answer
(`/opt/smartamp/smartamp_deck_firmware.py`, a HID feature-report read that is
safe beside the running controller) and warn when it differs. Nothing here can
flash a deck: Elgato publishes no firmware images and updates one only through
its Stream Deck app on a Mac or PC. A mismatch is settled by updating the deck
there, or by recording what it now runs.

The deck is an addon rather than a part of the controller that happens to be
idle. `index.mts` reaches it through one dynamic import of
`streamdeck/control-surface.mts`, taken only when the flag is on, and that
subsystem is the only thing that pulls in the drawing canvas
(`@napi-rs/canvas`), the deck libraries (`@elgato-stream-deck/node`), and the
native JPEG encoder (`@julusian/jpeg-turbo`). Those three are the manifest's
`optionalDependencies`, so with the flag off provisioning installs with
`--omit=optional`, deploys neither `streamdeck/` nor `remote/` nor the bundled
font, and an already-provisioned Pi has all of it removed on the next run —
roughly 46MB of native code, and none of it loaded at startup. Turning the flag
back on restores it. What remains is the part that never needed a deck: the LED
ring, voice ducking, the audio-manager socket, and the Home Assistant client.

Remote tiles require the deck (see below), because what they push are keys.

The key and dial layout is defined in the controller itself, at
`apps/controller/src/streamdeck/layout.mts` and the feature modules beside it in
`streamdeck/features/`, and the panel's sleep timings and brightness curve at
`streamdeck/panel-policy.mts` — not in the inventory. Edit those files and run
`make deploy-controller`. The Home Assistant
entities those keys drive are inventory: see [room entities](#room-entities). Every available
action, with examples and the key feedback each one produces, is listed in
[controls](controls.md). A mistyped action name is a compile error, so
`make test` rejects any action the catalog does not understand.

### Home Assistant

`home_assistant_url` connects the controller to Home
Assistant's WebSocket API. Because everything it feeds is a deck face, a unit
with no deck empties it in `host_vars` rather than holding open a connection
nothing reads and requiring a token for it; Assist is unaffected, since the
voice satellite connects to Home Assistant on its own. This is what the keys that *show* house state need —
the fan, blinds, PC, scenes, temperature, weather, the lights dial, and
the media transport — because they read entity state as well as change it. It
also carries the assistant timers the TIMER key starts and cancels, which are
intents rather than entities (see [controls](controls.md#timers)). The
same connection carries what the touch strip shows: the playing track's title and
artist, and the notifications automations push with the `smartamp_notify` event
(see [controls](controls.md#notifications-from-home-assistant)). Neither needs
any setting of its own.

Setting the URL turns the integration on and makes `HOME_ASSISTANT_TOKEN`
required in the [secrets file](#secrets) — create that token in Home Assistant
under your profile → Security → Long-lived access tokens. A token Home Assistant
rejects is not retried: the controller logs `Home Assistant rejected the access
token` once and stays disconnected until the token is fixed and the controller
restarted. Leave the URL empty to run without Home Assistant: those keys stay on
the deck and draw an unknown state, and nothing else is affected.

Which entities the keys drive is the next section.

### Room entities

The deck builds its keys from two blocks, rendered into `controller.json`:

- **`house`** in `group_vars/all.yml` — what every deck in the house shares:
  `speakers`, the dynamic speaker group MUSIC's PLAY ON key offers beside the
  amp's own player; `weather`, the HOME strip's weather; `calendar`, the Home
  Assistant calendar entity shown on the top-level CALENDAR key (defaults to
  `calendar.me`, and an empty value leaves the key blank); and `cameras`, the
  Home folder's camera keys (`[{label, entity}]`, at most four). A camera key
  shows its still on the strip until pressed again. The
  MUSIC folder's playlist keys are not configured: they are Music Assistant's
  first four favourite playlists, read through Home Assistant when the folder
  opens.
- **`room`** in each unit's host_vars — what is in that unit's room. It is
  empty in `all.yml`, and the office's is the full example:

  | Field | What it enables |
  | --- | --- |
  | `lights` | LIGHTS' brightness and temperature dials, and its key's reading |
  | `scenes` | LIGHTS' keys: `[{label, entity, color}]`, `color` optional |
  | `radiator` | CLIMATE's reading, MODE key, and HEAT dial |
  | `fan` | OFFICE's FAN folder: speeds 1–5 and off |
  | `blinds` | OFFICE's BLINDS folder: 0%, 50%, and 100% |
  | `desk` | OFFICE's DESK folder, its SIT and STAND keys: `{height, status, stop, presets: [{label, button, height}]}` |
  | `pc` | OFFICE's PC key: `{tracker, wake}`, the tracker it reads and the wake-on-LAN button it presses |
  | `satellite` | The TIMER key, which starts timers on that `assist_satellite` |
  | `player` | This amp's own Music Assistant player: PLAY ON's `THIS AMP` |
  | `presence` | Sleep: without it the panel dims but never sleeps ([standby and sleep](controls.md#standby-and-sleep)) |
  | `illuminance` | Auto brightness: without it the panel keeps a fixed level |

Every field is optional. A feature the room does not list is a blank key on
`HOME` in its usual position, and its folder does not exist; a folder whose
room has some of its devices shows only those. The amp's own Music Assistant
player is listed like any other entity, because Music Assistant chooses its
name: since Sendspin 9.1 and Music Assistant 2.10.8 `office-amp`'s player is
`media_player.office_amp_voice` ("Office Amp Voice", the voice assistant's
name), and nothing named after the host or `sendspin_name` exists. With neither `player` nor `house.speakers`, MUSIC is a blank
key and the strip never shows a track.

Ansible replaces a dictionary rather than merging it, so a unit that wants a
different `house` writes the whole block. Preflight fails `make provision` on a
field the controller does not know or a value that is not an entity id, and
names it; the controller refuses the same file at startup. An id that is well
formed but missing from Home Assistant is caught by nothing: the key draws
unknown.

### Remote tiles

Set `remote_tiles_enabled: true` on a unit with a Stream Deck. Select a transport
with `remote_tiles_transport`:

- `usb` uses the [Pimus Remote companion](../apps/remote-companion/README.md).
  It requires `usb_audio_gadget_enabled: true` and adds a serial interface to
  the same gadget. The companion discovers it automatically and no token or
  TCP listener is needed.
- `lan` is the default for the existing WebSocket interface on
  `remote_tiles_port` (8470 by default). It requires a long random
  `REMOTE_TILES_TOKEN` in the [secrets file](#secrets). See
  [controls](controls.md#remote-tiles-from-another-computer) for the protocol.

Use full provisioning when changing to or from USB so the gadget descriptors
and device permissions are rebuilt. Setting `remote_tiles_enabled: false`
removes the page from the deck and disables its connection.

### Secrets

The tokens are the only settings that live in neither `all.yml` nor a unit's
`host_vars`. They are typed on each Pi that needs them, in that unit's
`/etc/smartamp/secrets.env` — an amp with no deck, no Home Assistant URL, and
no e-paper panel needs no such file at all:

```sh
sudo mkdir -p /etc/smartamp
sudo nano /etc/smartamp/secrets.env
```

```sh
HOME_ASSISTANT_TOKEN=eyJhbGciOi...   # when home_assistant_url is set
REMOTE_TILES_TOKEN=a-long-random-string   # when remote tiles use lan
EPAPER_TOKEN=another-long-random-string   # when epaper_board is set
```

Provisioning never writes this file and never reads the values out of it. It
checks on the Pi that each key a switched-on feature needs has a non-empty
value, and stops with that key named if not, so a forgotten token fails before
anything is reconfigured rather than becoming a controller that crash-loops.
Ansible does tighten the file to `0600 root:root` on each run; systemd loads it
into the controller's environment, and `smartamp-epaper`'s, as root before
dropping to the service account, so nothing else on the Pi can read it. Both
services see every key in the file, so a unit with a panel and a Home Assistant
URL hands its Home Assistant token to the e-paper daemon too, which never reads
it.

Because no secret ever reaches this repository or the control computer, there is
nothing here to encrypt and no vault password to manage. After changing a value,
restart the service for it to take effect:

```sh
sudo systemctl restart smartamp-controller
```

(`smartamp-epaper` for `EPAPER_TOKEN`.)

## E-paper panel

`epaper_board` names an e-paper panel on the unit's GPIO header, a row of
`smartamp_epaper_boards` in `roles/smartamp/vars/boards.yml`. It is empty for
none, which is every unit unless its `host_vars` says otherwise. With a panel,
provisioning enables SPI0 (one reboot), installs Pimoroni's driver, and starts
`smartamp-epaper`, the webhook Home Assistant's TRMNL HA add-on posts pictures
to. [E-paper](epaper.md) covers the webhook and an example schedule;
[hardware](hardware.md#e-paper-panel) covers the panel and its wiring. Emptying
the setting takes all of it off again.

| Setting | Default | |
| --- | --- | --- |
| `epaper_board` | `""` | The panel's row: `inky_impression_7_3_spectra6` |
| `epaper_pins` | `{}` | Lines the unit has rewired, laid over the row's `cs`, `dc`, `reset`, `busy` |
| `epaper_port` | `8471` | The webhook's TCP port |
| `epaper_min_refresh_seconds` | `180` | Shortest gap between refreshes; a picture inside it waits |
| `epaper_saturation` | `0.0` | The driver's palette blend, 0 (pure inks) to 1 (measured inks) |
| `epaper_rotation` | `0` | Degrees clockwise a picture is turned; 90 and 270 take 480x800 |
| `epaper_inky_version`, `epaper_gpiodevice_version` | pinned | The driver, moved by `make update-versions` |

The panel also needs an `EPAPER_TOKEN` in the [secrets file](#secrets).
Provisioning stops with the key named if it is missing, and the daemon will not
listen without it. Every request to `POST /display` must carry it as
`Authorization: Bearer <token>`.

Preflight refuses any of the panel's lines, buttons included, that the
HiFiBerry board's `gpio_claims` list. On an Amp100 that is BUSY on GPIO17, the
amplifier's reset, so a unit with an Amp100 sets `epaper_pins: {busy: 26}`
once the wire is moved, as bedroom-amp does.

The driver's own dependencies (Pillow, numpy, spidev, smbus2, and libgpiod's
v2 bindings) come from apt. Pimoroni's two packages are installed into
`/opt/smartamp/epaper-venv` without dependencies, so nothing is compiled on a
Zero. A new driver release is checked against that apt list before it is
provisioned.
