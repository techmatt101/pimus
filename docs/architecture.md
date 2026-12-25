# Architecture

Runtime logic is grouped by deployable component under `apps/`; each app owns
its `src/` and tests. Ansible only installs that code, renders configuration,
and manages operating-system services.

```text
                                      +--------------------------+
XVF3800 microphones --USB/PipeWire--->| Linux Voice Assistant    |--ESPHome API--> Home Assistant
                                      | local wake word + media  |
                                      +------------+-------------+
                                                   | peripheral WebSocket
                                      +------------+-------------+
                                      | Node hardware controller |
                                      +------+---------------+---+
                                             | USB           | HID
                                      XVF3800 LEDs       Stream Deck+

Aux (DAC2 ADC Pro only) --+                                                   |
Computer --USB-C UAC2------+-- audio inputs app --+                             |
                                                  +--> duckable music bus ------+--> HiFiBerry DAC --> amplifier --> speakers
Sendspin / MA ------------------------------------+                             |
Linux Voice Assistant TTS/media --> voice bus ----------------------------------+
```

The amplifier is either an AAmp60 bolted to the DAC2 ADC Pro, or an Amp100 that is itself the DAC. An Amp100 has no
ADC, so the aux path above does not exist on one; see [configuration](configuration.md).

A unit with an e-paper panel (bedroom-amp) runs one more daemon beside all of this, sharing nothing with the audio
path:

```text
Home Assistant + TRMNL HA --HTTP POST image/png--> smartamp-epaper (webhook :8471) --SPI0--> Inky Impression
```

See [e-paper](epaper.md).

## Audio ownership

PipeWire and WirePlumber run in a persistent `smartamp` system-user session. The audio manager finds the output by a
configurable regular expression instead of an unstable ALSA card number, makes the music bus the default sink, and
mixes whatever plays into that bus. Anything that plays to the default is playing music, so it lands on the bus behind
a trim and the music level rather than straight at the pinned hardware output. The manager knows nothing about where
a stream comes from — no card, no gadget, no capture node — and nothing about the microphone: the local inputs are the
[audio inputs app](audio-inputs.md), and what the assistant records is PipeWire's own configuration, described below.

The XVF3800's USB capture is not a stereo microphone: the chip beamforms its four mics internally and presents two
independent DSP outputs — channel 0 is the Conference stream (post-processed for human listeners) and channel 1 is the
ASR stream (tuned for wake-word and speech recognition). The chip's pipeline, its reference requirements, and which
module owns each part of it are in [xvf3800](xvf3800.md). A unit may carry a ReSpeaker Lite instead
([respeaker-lite](respeaker-lite.md)): the same remap then lifts its channel 0, the processed output, and the AEC
reference lands on its playback endpoint the same way, in stereo, because its canceller reads both channels. Which array is fitted is a row in `boards.yml` that inventory
reads its defaults from; nothing in either daemon branches on it. Recording the device in mono would downmix the two, so
Ansible deploys two pieces of PipeWire configuration: a WirePlumber rule
(`60-smartamp-voice-input.conf`) that renames the array's capture node to the fixed `smartamp_voice_input` and starts
its card on its full-duplex profile, and a loopback drop-in (`60-smartamp-voice-capture.conf`) that lifts exactly the
ASR channel (`smartamp_voice_capture_channel`, default 1) out of that node into the mono `smartamp_voice_capture`
source, which outranks every other source for the default. The loopback targets the node by name and never falls back,
so an unplugged or power-cycled array means silence until it returns and the link re-forms on its own. Linux Voice
Assistant records this one channel; it must not be given a second channel, which it would forward to Home Assistant
advertised as a far-end echo reference for server-side AEC — on this device that second channel is the voice itself,
not a reference. The one microphone-side thing the audio manager does is send the array its echo reference.

The voice service waits for a fresh audio-manager status file naming the output sink and voice bus, and for PipeWire's
source list to carry both capture nodes. It then lets the audio library resolve PipeWire's selected defaults; `default`
is not passed as a literal hardware-device name.

Every music input — Sendspin, the USB computer, and aux — feeds one named music bus. Its monitor is bridged to
HiFiBerry through a single gain-controlled loopback; only Linux Voice Assistant bypasses it. The bus exists whether or
not the assistant ducks it, because it is the music path either way. The controller requests ducking on
wake/listen/think/TTS, announcement, and timer events by sending `set-duck` over the audio manager's control socket. The
manager holds the request against that connection, so the music cannot remain quiet indefinitely: if the
controller stops unexpectedly the socket closes and the duck is released at once. The assistant's own media player
plays on the voice bus too, so a clip Home Assistant sends that entity (`media_player.play_media`, with or without
`announce`) ducks the music for as long as it plays: the launcher adapter emits the playing and idle events for it,
and the controller holds that reason apart from the pipeline's, so a clip ending under a reply restores nothing
until both are over.

Linux Voice Assistant playback (TTS, timer chimes, announcements) feeds a second bus of the same shape, the voice sink,
selected by `--audio-output-device pipewire/<sink>` in its unit — LVA plays through libmpv, whose native PipeWire
output outranks pulse on mpv ≥ 0.36 and ignores `PULSE_SINK` (Sendspin, by contrast, plays through the ALSA-pulse
path, which is why the music bus can be selected by environment).

Loudness is two independent gains on those bridges, not the sink volume: the manager pins the output sink at 100% and
holds the music level on the music bridge (with aux and any direct route following it, and ducking dipping to a
share of it) and the voice level on the voice bridge. Music at 5% with voice at 50% plays voice at 50%; music at 80%
with voice at 30% plays voice at 30%. `set-music-volume` and `set-voice-volume` on the control socket move them, and
`set-source-trim` moves one input's share of the music level. Under all of those sits the card's hardware ceiling,
the `Digital` control, which the manager reads back on every pass and reports as `output_volume`. It boots at the
inventory value, written by `hifiberry-init.sh`, and `set-output-ceiling` moves it from there, no lower than 70%
(the control's scale is about a decibel a point, so lower would be a dial that silences the amp); the card keeps it
across a manager restart and the next boot puts the inventory value back. It is the amplifier's protection rather
than a gain, so it is a level to set and leave, not one to ride.

On a unit with `smartamp_voice_noise_boost_enabled` the voice bridge carries one more thing: a boost the room earns.
The manager reads the source the assistant records a second time (`room_noise.py`, an 8 kHz `parec` in half-second
blocks), takes the median of the last `smartamp_voice_noise_window_seconds` of block levels as the room's level in
dBFS, and adds a share of the voice level to the voice bridge's gain: nothing at `smartamp_voice_noise_quiet_db`, all
of the strength at `smartamp_voice_noise_loud_db`, a straight line between, in steps of five points and never past
100%. It composes as the duck does, on the bridge only: `voice_bus.volume`, the saved level, the deck's dial and Home
Assistant's Voice level slider all stay where they were set, and `voice_bus.boost` says what is being added. The amp
must never hear itself, so a block counts only while no client stream is playing and no duck or meter lease is held,
and for three seconds after; the two newest blocks are always held back, because a stream is on the graph before a
pass has listed it. The boost is likewise left alone while anything plays, so a reply is one level from its first
word to its last. `set-room-noise-boost` moves the strength (the device page's Noise boost slider), is applied at
once, and is saved and restored with the other levels. The state document gains `room_noise: {available, level,
strength}`, where `level` is `null` until a quarter of the window has been heard. Music is never touched. This is the
manager's second microphone-side job beside the echo reference and as narrow: it is told a source name and meters it,
and still builds no capture path, picks no channel, and names no device. It needs a capture with a fixed gain, which
is the XVF3800's ASR output and not a ReSpeaker Lite's, so preflight refuses the flag on a Lite. An input that is
always playing, such as an aux route left on with a source connected, holds the reading where it was.

The manager is a mixer, and its channels are the `sources` in `audio.json`: a list of names, each with a trim and,
for the switchable ones, an on/off. A stream on the music bus belongs to the source its `smartamp.source` property
names; a stream with no tag belongs to `default_source`, which inventory names `sendspin` — Sendspin's own ALSA-pulse
stream, and anything that plays to the default sink. The manager holds every stream of a source at that source's trim
(or at silence while the source is off), fades in a new stream that starts at zero, and never asks how the
stream got there. Only the sources a unit has are listed, so the deck greys a route key for one it cannot have.

Everything the manager says about the graph is one document, written to `smartamp-audio-status.json` and sent over
the socket as the `state` event with `event` in front. Each bus section carries its own level (`music_bus.volume` and
`music_bus.muted`, `voice_bus.volume`, `music_bus.ducked`), and `sources` lists every configured source as
`{trim, enabled?, available}`: `enabled` only on a switchable source, `available` when at least one stream carrying
its name is on the bus. The controller reads that one list for the TRIM dials and the AUX and USB keys, and the strip's cyan USB
icon is `sources.usb.available` — a computer streaming to the gadget, switched on or not.

The streams themselves come from the [audio inputs app](audio-inputs.md) for the aux line-in and the USB gadget: it
finds each input's capture node, runs a `pw-loopback` into the bus born at volume zero and tagged with the source's
name, gates the USB one on the computer actually streaming, keeps the gadget's mixer agreed with the bus register, and
owns no trim and no toggle. The root gadget setup service remains separate.

The music level also has a second face: the music bus sink's own volume and mute. That is an ordinary PipeWire control
anything can read, write, and subscribe to, and the manager keeps it and the level agreed in both directions on the
last-mover-wins terms — so a player watching its output device moves the room by moving
it, and is told through the same sink event when the dial or a USB host moved it instead. It is a control surface, not
the gain: the bus is created with `monitor.channel-volumes=false` so that volume never reaches the monitor the bridge
carries, which means a property that stopped applying could only ever play the room quieter than asked, never louder.
The voice bus is a sink of its own and is not mirrored, so the assistant keeps its level whatever a music player does.
The volume mute (`set-music-mute`, `music_bus.muted` in the state event) sits beside the music level as one boolean: while it
is on, every path that follows the music level plays at 0% and the level itself is untouched, so an unmute lands
where the dial was. The voice bus is not a music path, so the assistant's replies, timers, and announcements made
through the satellite still play; an announcement sent to the Music Assistant player is music and is muted with it.
The mute is not a sink mute: the sink's own mute belongs to the manager alone, as the rebuild guard below. A ready
bridge gives new client streams an already-applied gain. Direct clients on the hardware
sink follow the music level both on a volume command and on reconciliation, but can still start playing before the
manager sees them. The voice bus is never ducked.

A bus bridge cannot be asked to start silent: a `node.param.Props` entry in its stream properties makes
pipewire-pulse 1.4 refuse the stream's node ("can't set node param: Operation not permitted"), and the module then
loads with no stream behind it, so the bus never becomes available and the output stays muted. Instead the manager
mutes a newly discovered output before adjusting gains and guards every new bridge it loads into the output; the
bridge comes up behind that mute at whatever level WirePlumber restores for its name, and the manager holds it at
nothing the moment it sees it. WirePlumber restores the last level the previous bridge held, so the manager parks a
bridge at nothing before the idle teardown unloads it: the next one is then born silent, with nothing to write
before the fade, and only a bridge that died some other way comes up at the music's level behind the mute. A fresh
bridge is held at nothing while the guard lifts, and only then faded up to
its level over a quarter of a second, so the first moment of music after an idle spell, a manager restart, or a
bridge PipeWire recreated arrives as a ramp rather than a step. The inputs app's streams need no guard for their level: each is
created at volume zero inside its own PipeWire client, and the manager's first sight of it fades it up to its
source's trim, so it is never audible before its gain lands and never arrives as a step. (Opening the aux capture
device is another matter, and does hold the guard; see below.) Direct hardware clients
still follow the manager's gain enforcement. An AEC-only connection does not need the speaker guard.
An unpublished playback stream keeps the guard held and schedules another pass a second later while the rest of the
graph is reconciled and published. A failed command removes readiness status. The guard releases only after playback
gains are applied and the unmute is successfully written; failed writes retain the guard for retry, and a bridge
not yet faded in stays silent until a pass settles.

Because nothing but the guard is meant to mute the sink — the volume mute is a gain, never a sink property — the
manager keeps no state about it: a sink found muted at
start-up — by a daemon killed mid-rebuild, or by WirePlumber restoring that mute across a reboot — is guarded again
and released once the first pass settles, and a mute another client leaves during normal operation is undone on the
next pass. Sound always comes back. The guard is a mute switch, not a sample ramp. Direct clients and independently
recreated streams can still play before the manager sees them; driver and amplifier transients still need hardware
validation.

The guard also covers the aux capture starting, which is the inputs app's doing and not the manager's. On the DAC2
ADC Pro the capture and playback sides share one I2S link, and the kernel's driver for the board runs the DAC's own
set-up whenever the capture side is opened: the DAC's clock dividers are rewritten and its clock synchronisation is
halted and resumed, while it plays. Fed silence that is inaudible; fed music it is a pop, which is what a wake
sounded like while the inputs app started its capture after the unmute (traced on office-amp, November 2026: the
pop landed on `pcm512x_hw_params`, 0.7 s after the unmute, every time). So the inputs app holds the output shut. It
keeps a connection to the manager's control socket and holds `set-output-hold` on it for as long as the aux device
is present and not running, which includes the whole of an idle spell, so the hold is in place before a wake
begins. It also opens no capture, and holds the output, while the manager has found no output at all: at boot the
manager publishes its buses a pass before WirePlumber has made the card's nodes, and a capture started on that word
was opened with nothing muted in front of it (office-amp's cold start of 29 November 2026 opened it 0.4 s before the
output's first mute, and before the DAC had ever started). The manager says it is awake, and says an output that has
just appeared, to the status file and to its clients, before it rebuilds rather than after;
the inputs app starts its loopback on that word, alongside the bridges (a wake, an idle, or the output coming or
going is all it acts on in the manager's broadcasts; a level moving on each detent of the dial is ignored), and lets go once PipeWire reports the
capture node running (the loopback's stream is listed before the device under it is opened, so the stream is not the
signal). Letting go runs the pass that unmutes. The hold only delays lifting a guard that is already up: it never
mutes an open output, it is dropped with the connection that held it, and the manager opens the output regardless
after three seconds, with a warning, so an inputs app that has died delays a wake and nothing more. On a unit that
runs the inputs app the first unmute after the manager starts waits the same three seconds at most to hear from it
(`await_inputs` in `audio.json`), because its first pass finishes before any client can speak. A wake costs about
0.4 s more than it did with nothing to wait for. The USB gadget's capture is another card and holds nothing.

That mute is PipeWire's, and PipeWire is not the first thing to open the card. Before WirePlumber makes a card's nodes
it probes what the card can do: it opens the playback side at a few formats with no stream behind it, and the capture
side beside it. On the DAC2 ADC Pro each of those takes the DAC out of standby, unmuted, with the Pi's transmitter
idle, and rewrites its clocks under it, and the AAmp60 has no mute line, so every boot ended that probe with a loud
pop about half a second before the audio manager had an output to guard (recorded and traced on office-amp, 29
November 2026: the pop lands inside the 120 ms the probe takes, and opening the DAC and the ADC by hand earlier in
the boot, with a stream, makes no sound at all). What hides it is the DAC's own mute, the switch on the same `Digital`
control that carries the hardware ceiling: `hifiberry-init.sh` leaves it off, before PipeWire starts, and the audio
manager switches it on in the pass that first finds the output sink, behind its guard, since a sink exists only once
the probe is over. It reads the switch on every pass with the ceiling, so one shut under it is opened again, and it
shuts it when the sink goes or the daemon stops, so a restarted WirePlumber probes a muted DAC too. With the switch
off through the probe the same boot peaks 43 dB lower, at the level of the room.

PipeWire paces a graph by whichever linked ALSA device has the highest `priority.driver`, and WirePlumber ranks
every capture device above the output. A WirePlumber rule (`53-smartamp-output-clock.conf`) ranks the HiFiBerry
output above them all, so it is the driver for as long as it runs and a device that joins later follows it. The rule
was written on the theory that the wake pop was the output being re-clocked; it was not, and the rule did not cure
it. It stays because the echo reference's timing was since measured with the array's playback endpoint following
this clock. `smartamp-doctor` checks that no device outranks the output.

It also mirrors the HiFiBerry output monitor into the XVF3800 USB playback endpoint. Nothing is connected to the
ReSpeaker speaker jack; the stream exists to give the XMOS DSP the far-end reference required for acoustic echo
cancellation.

Those persistent loopbacks are also what keep the audio hardware running through silence, so after a configurable
quiet spell (`smartamp_idle_teardown_seconds`) the manager unloads the bridges, the AEC reference, and the muted aux
bridge and lets the devices suspend. The null sinks and the voice capture path stay, so clients keep their targets and
the wake word keeps hearing; the next client stream, voice session, or route toggle rebuilds the graph. That took about
2.3 seconds on kitchen-amp, a Pi Zero 2 W (December 2026), and whatever plays meanwhile goes into a muted output. A
reply is not affected, because the wake word starts the rebuild long before there is anything to say. An announcement
from Home Assistant would lose its opening, so the launcher adapter holds it: it sends the manager `wake`, waits for a
state with `output_open` true and the voice bus available, and only then hands the request to the assistant. It waits
six seconds at most, and not at all when the output is already up or the manager cannot be reached.

The initialisation service selects the DAC2 ADC Pro unbalanced line inputs, sets ADC gain, and limits the initial
hardware output level. These are adjustable in the Ansible variables. A failed mixer command fails that service,
which the audio manager requires. Ansible restarts its dependent playback services after restarting the manager.

Voice startup waits for the configured mono capture source and the voice bus, allowing an intentionally unbridged
idle bus. A missing configured capture channel never falls back to a different DSP output. When the microphone fails,
Linux Voice Assistant exits by itself — on an error in its capture thread, and from 2.0 also when a read stays pending
with no error at all — so its systemd restart policy and readiness gate reopen the device.

## Service boundaries

- `smartamp-hifiberry`: applies hardware mixer settings after ALSA detects the HAT.
- `smartamp-xvf3800-tuning`: writes the XVF3800's echo-canceller delay and gains, and the card's second playback
  volume, every time the array enumerates (a udev rule starts it), because the array forgets them with its power.
- `smartamp-usb-audio-gadget`: creates the stereo UAC2 peripheral on the board's USB-C controller.
- `smartamp-audio-inputs`: brings the local inputs onto the music bus — the aux capture while the graph is awake,
  the USB gadget's capture while a computer streams to it — as tagged client streams born at volume zero, and keeps
  the gadget mixer agreed with the bus register. It holds no trim and no toggle and serves no socket; the doctor reads
  its status file. Deployed only on a unit with an input.
- `smartamp-audio-manager`: the mixer. Maintains PipeWire defaults, the music bus and its ducking gain, every source's
  trim and toggle on that bus, the voice bus and its volume, and the volume mute, driven by `pactl subscribe` events
  and a Unix control socket.
- `smartamp-sendspin`: runs the Sendspin player that Music Assistant discovers and streams to. Run with
  `--hardware-volume`, so it sets, reads, and subscribes to its output sink's volume — the music bus register — rather
  than applying a gain of its own.
- `smartamp-voice-assistant`: pinned OHF Linux Voice Assistant checkout and Python virtual environment.
- `smartamp-epaper`: the e-paper panel's webhook (`apps/epaper`), deployed only with an `epaper_board`. It takes a PNG
  that Home Assistant's TRMNL HA add-on has already rendered and dithered, checks the bearer token and the size, and
  refreshes the panel over SPI with Pimoroni's driver. A newer picture replaces one still waiting, and refreshes are kept
  a minimum gap apart. It is the Pi's only inbound HTTP listener and takes nothing but pictures; strip notifications
  still arrive as the `smartamp_notify` event. It is independent of the audio stack: a provision does not pause it,
  and it runs at a low CPU and I/O priority so decoding a picture never competes with the voice assistant.
- `make provision` announces itself before it does anything else: its first play, ahead of fact gathering and the
  preflight checks, writes `/run/smartamp-provisioning`, powers any USB port a sleeping controller had cut (the
  provisioning mode never touches port power, so the deck and the microphone array would otherwise stay off the bus
  for the whole run), and restarts the controller, so an amp says UPDATING within seconds of the run reaching it. A
  unit preflight then refuses has the flag removed and its controller restarted back
  into the app, untouched. Past preflight the run stops the voice assistant, Sendspin, the audio inputs, and the audio
  manager for the rest of its length. A controller that starts while that flag exists
  runs its provisioning mode (`apps/controller/src/provisioning.mts`) instead of the app — the ring and the strip say
  UPDATING, or UPDATE FAILED once a task has failed — and starts nothing else, so the app itself never has to know a
  provision is running. The run touches the flag as it goes, and the controller (`ProvisioningWatch`) shows UPDATE
  STALLED once it has gone fifteen minutes untouched, so an interrupted run does not say UPDATING for ever. The end of the run starts the stack, removes the flag, and restarts the controller back into
  the app; a failed run leaves the stack stopped. `make deploy-controller` (`playbooks/controller.yml`) makes the same
  announcement and the same preflight checks, then runs only the controller's tasks and restarts it back into the app;
  it never pauses the audio stack, so music plays on while the deck and ring say UPDATING.
- `smartamp-controller`: maps Assist events to music ducking and XVF3800 effects, and renders/handles Stream Deck+
  controls without Elgato desktop software. The deck half is an addon behind one dynamic import
  (`apps/controller/src/streamdeck/control-surface.mts`), taken only when `streamdeck_enabled` is on, so a unit
  without one loads none of it and is never sent the drawing packages it needs. The optional Remote page receives faces
  and relays presses over one configured transport. USB opens the gadget's serial interface for the desktop companion.
  LAN opens the authenticated WebSocket port for existing clients. Both run in the addon, and the controller remains
  the only owner of the deck. That dynamic import is also where the deployed code is cut in
  two: `make build` compiles the sources with `tsc` and then bundles them into `index.mjs`, the
  `streamdeck/control-surface.mjs` addon, and one shared chunk, which is what a Pi is sent instead of 75 modules.

The controller is one long-running Node process because ducking and both control
surfaces consume the same voice, mute, media, and audio-route state.
The audio manager remains a separate Python daemon because it continuously
reconciles the PipeWire graph and owns its gain nodes.

The controller's unit is ordered after nothing but the service account's session,
which is what creates the runtime directory its sandbox mounts. Its companions
are wanted rather than required: the audio manager spends its own startup waiting
for PipeWire and the voice assistant blocks for up to a minute waiting for the
audio graph, so waiting on either would leave the panel dark for the whole boot,
and requiring either would take the deck down during an outage the deck exists to
report. It polls both sockets instead, keeps driving Home Assistant and the LED
ring throughout, and says where it has got to: an amber ring and a "STARTING UP"
strip while it is still connecting, then a red icon and a banner once a
subsystem is genuinely late rather than merely slow.

The controller switches routes and requests ducking by sending commands over
the audio manager's Unix control socket in the runtime directory, and mirrors
the state events it receives back onto the Stream Deck. The manager reconciles
immediately on `pactl subscribe` events and on route commands, with a 15-minute
safety-net resync in case an event is missed. The controller sends one
level command per kind at a time and only the newest asked for meanwhile, so
a fast turn never queues a detent behind the last; how many detents fold into
one step is therefore how long the manager takes over a command, and every
`pactl` it spawns is part of that. A music level command moves the bridge's
gain first, with nothing listed ahead of it, then the half of the bus register
that moved (the volume on a detent, the mute on a press, never both), reads
the register back, and lists the streams once for any client playing straight
at the output. The level it wrote comes back as a `change` event like any
other and books the ordinary coalesced pass, because the same event can be
another client's doing.

A level move on a bridge is ramped by PipeWire rather than written whole. A
volume set with `pactl` lands on a quantum boundary as a step in the waveform,
4 to 6 dB for one detent, which on loud music is a tick from the speakers.
PipeWire can ramp a volume sample by sample, but only a stream's master
volume, which `pactl` neither writes nor shows; the level the manager holds
and reads back is the per-channel volume beside it, and the stream plays the
product of the two. So a move is two `pw-cli` writes (`glide.py`): the
per-channel volume goes to the new level and the master to old/new in one
object, which changes nothing audible, and then the master ramps back to 1
over 30 ms. The master rests at 1, so every other reader and writer of the
bridge's level is still right. Only a move that stands on its own is ramped:
one that follows the last within a quarter of a second is a dial being spun,
and is written whole with `pactl`, because the ramp's second process halved
how many detents a second the amp could follow and the level trailed the
knob. A spin has no single step to hear; the lone detent into steady music is
the one that ticks. A move to nothing, or down by more than the
master may be raised (PipeWire clamps it at 10), ramps the master down first,
waits 100 ms for the ramp to finish, and swaps the pair afterwards; a write
to the master while a ramp is running is lost, which is also why no ramp but
one ending at 1 is ever left running. A move that fails between its two
writes is reset to the level `pactl` shows by the next pass. The wake fade,
duck fades and source trims are still runs of `pactl` writes on selector
deadlines (`fades.py`), and a bridge PipeWire's listing gives no id for is
written whole as before. On the way out the manager takes any bridge still
carrying sound down over 150 ms before unloading it; the players are ordered
to stop first, so that is for an exit they did not see coming. On clean exit
it atomically saves music volume and mute, voice volume, and source trims and
toggles to `/run/user/<uid>/smartamp-audio-state.json`. It restores those settings
before its first graph reconciliation, so playback never waits for the controller
to restore a mute after a clean restart. While the socket is down the
controller refuses every audio change instead of queuing it, and the deck says
it is waiting; on reconnect it adopts the manager's state rather than
re-asserting its cache. Each setting is saved
beside the inventory default it was saved under, and one whose default has moved
since takes the new default, so the restart a provision causes never undoes the
provision. Missing or invalid state uses the inventory defaults; an abrupt exit
leaves the last clean snapshot, and a reboot clears the runtime file. Ducking, metering, idle state, graph identities,
and the hardware ceiling are not saved. Recreating a music bus seeds its volume
register from the manager's current level and mute instead of adopting the new
sink's defaults.

One piece of upstream timing is corrected as events arrive rather than in each
thing that reacts to them. Linux Voice Assistant answers `tts_finished` as soon
as mpv reports end-of-file, but mpv buffers 0.8s of output, so the reply is
still coming out of the voice bus for about 0.6s afterwards (measured on this
device). Delivered as it arrives, that event ends the speaking ring, the voice
key, and the duck mid-word, so `voice/lva-client.mts` holds the end of a reply
back before applying it. A pipeline that has moved on in the meantime abandons
the held event, and cancelling is exempt because stopping the player discards
its buffer with it.

A duck request is scoped to the connection that made it, so the socket doubles
as the liveness check. The controller re-asserts an active duck on reconnect,
and the manager releases it the moment the connection drops, which is what
keeps a controller crash from leaving the music quiet.

The Stream Deck driver uses `@elgato-stream-deck/node`, which supports the Plus model's eight key LCDs, four rotary
encoders, and 800×100 touch strip. The ReSpeaker module uses USB vendor-control transfers for XVF3800 LED effects.
Everything runs headlessly.

Two of the ring's states are drawn from live audio rather than handed to the
firmware. While the satellite is listening, the controller reads the XVF3800's
own DSP over the same vendor-control transport — a processed direction of
arrival and a speech energy per beam — and paints ripples running outwards from
whoever is talking, which is why that state no longer uses the firmware's
direction effect. Those reads answer with a status byte ahead of the payload and
must be paced and retried, so every transfer to the device is serialised through
one queue; a frame written mid-read would come back as the read's answer.

The device reports nothing about its far end, so the speaking pulse is metered
in the audio manager instead. The voice bus is a null sink of its own, meaning
its monitor carries the assistant's speech and no music; the manager captures
that monitor, reduces it to one level per 40 ms block, and sends the levels to
whichever control-socket connections asked for them. The request is held against
the connection exactly as a duck request is, and the controller only asks while
a state that paints from it is showing, so nothing is captured between replies.

The panel dims and then switches itself off when the room is empty. `streamdeck/sleep.mts` follows a Home Assistant
presence sensor over that same connection and writes one field of shared state — `lit`, then `dim` as a five-second
warning, then `off`. The renderer reacts to it exactly as it reacts to the deck being unplugged, dropping the mounted
tiles so their frames and entity watches stop with the light. Dimming stops short of that: the renderer fades the deck's
brightness down over 3s and back up over a quarter of a second, the faces stay
mounted and current, but the renderer freezes the time it hands them and stops asking them for animation frames — only
the ticks their content needs remain, the clock's minute and a running timer's second — so
every animation holds still and resumes where it stopped. The renderer keeps the one frame clock for every key and the
strip (`streamdeck/frames.mts`); no face runs a timer of its own.
Nothing else sleeps: the wake word, the ReSpeaker ring, and music playback are untouched. It fails towards a lit
panel — an unreachable Home Assistant, a sensor reporting `unavailable`, or a hand on a deck the sensor thinks nobody is
near all keep it awake. Keys and dials act as soon as they wake the panel. A gesture on the touch strip only wakes it
when it is dark or dimmed, and subsequent taps run their usual actions.

How bright that lit level is comes from the room, not from a key: `streamdeck/auto-brightness.mts` reads an illuminance
sensor over the same connection and writes the panel percent, rate-limiting the sensor's constant drift to one change a
minute while letting the jump of the lights coming on through at once. It writes each change to shared state once, with
how long it should take to land (3s for the sensor, at once for the dial); the fading itself is
`streamdeck/panel-brightness.mts`, the renderer's one brightness fade, which also does the dim and wake and writes the
deck a point at a time along an eased, perceptual curve. So a fade repaints nothing and reports nothing: the faces, and
the brightness slider on the amp's Home Assistant device page, see only where it is going. A dark panel writes nothing and takes the newest
reading whole when it wakes, which is the same moment the room's lamps come on. The SYSTEM folder's first dial
is the way into that policy: its dial tunes the lux the room counts as fully lit, and a second press switches the
following off and leaves the level to the same dial by hand.

Each key is a tile that owns its own behaviour and face; the touch strip is one full-width display owned by
`streamdeck/strip.mts`, which picks between screens — a notification, a folder's controls, or what is playing — and answers which control sits under each of the first three dials. Home
Assistant automations reach that strip by firing a `smartamp_notify` event on the same WebSocket the entity cache is
built from, so a doorbell or a finished washing machine needs no entity and no inbound port on the Pi.

A small local LVA launcher adapter supplies pause, idle, and natural media
completion events missing from the pinned upstream peripheral protocol. This
keeps the Stream Deck play/pause state accurate without modifying the verified
upstream checkout. The same adapter completes `stop_pipeline`: upstream only
cancels a response that has reached speaking, so pressing cancel while the
satellite is listening or thinking left the microphone streaming, Home Assistant
still running the pipeline, and no idle event for the deck to follow. The
adapter withdraws the request from Home Assistant, drops the wake chime's
callback — which would otherwise start the very stream being cancelled — and
emits the idle the control surface waits on. A cancel also has to outlive the
instant it happens: Home Assistant can already be running the intent when the
request is withdrawn, so the adapter ignores what that abandoned run reports
next rather than letting a reply generated a moment too late start speaking into
a quiet room. The ending it emits is marked cancelled, which is how the
controller knows to drop the ring and the duck at once instead of holding them
for the output buffer a reply that ran out would still have.

The spoken stop word reaches the same cancel. Upstream detects it on every audio
chunk but only acts on it over a spoken reply, an announcement, or a ringing
timer, so an assistant waiting on Home Assistant hears "stop", recognises it,
and throws it away. The adapter arms the word for thinking as well, so a request
that is taking too long or was never wanted ends on the word from either side of
the reply. Listening is deliberately left out: those words are the request
itself, and "stop the music" would cancel it rather than run it.

The same adapter decides when the request is over. Upstream streams the
microphone from the wake word onwards and stops only when told, and Home
Assistant tells it after a fixed run of silence, so one figure has to serve both
a three-word command and a sentence with a pause in the middle of it. The
adapter scores 10ms frames locally and closes the speech-to-text stream itself
once the request sounds complete — a short silence after a finished phrase, a
longer one after a word too short to be the end of a sentence, and never at all
before enough speech has been heard. This is the graceful counterpart of the
cancel above: an audio message marked `end` lets the pipeline run on to the
intent, where `start=False` abandons it. Home Assistant's own detector, turned
up to relaxed, stays as the patient backstop for the turns the Pi declines to
end, and setting the silence to 0 hands the whole decision back to it.

Either way of stopping emits a `transcribing` state upstream has no event for.
Home Assistant only reaches the intent — what upstream calls thinking — once the
words are ready, and transcribing them is the longest part of the round trip on a
machine without a GPU. Without it the ring would show listening throughout,
which reads as a request that was never heard and invites the speaker to repeat
themselves. The controller shows it as a cyan spinner on the ring and a HEARD YOU
face on the deck, and it counts as a live pipeline everywhere one matters: the
duck holds, the panel stays awake, and the voice key cancels rather than
starting a second request.

The amp's device in Home Assistant is the satellite itself, so the launcher
adapter adds the amp's own entities to LVA's list in `smartamp_ha_device.py`.
The **Volume** and **Voice level** sliders and the **AUX** and **USB** switches
share a connection to the audio manager. The adapter reads `audio.json` for
which switches to expose, then follows the manager's `state` events for every
value. Home Assistant and the deck both send commands to the manager and
receive the resulting state. The page uses the same events to show whether the
audio output is `active` or `idle`, and on a unit that reads the room, its
**Room noise**, **Voice boost** and **Noise boost**. A unit with a deck also shows its panel's
`lit`, `dim` or `off`: `streamdeck/panel-report.mts` sends each change to the
assistant as a `smartamp_panel` message on the peripheral socket, and the
adapter takes it off there before upstream's dispatcher sees a command it
does not know. The service states come from one
`systemctl show` a minute, the firmware from the doctor's own readers every ten
minutes, and the commit and releases from `/etc/smartamp/build.json`, written
by provisioning. A value is sent only when it changes, and none of it can stop
the satellite starting: a reading that fails shows as unknown.

The service units use a compact isolation baseline: core system configuration is
read-only, home directories are hidden, temporary directories are private, and
privilege escalation is blocked. File ownership protects application and state
paths, while USB, network, PipeWire, and configfs APIs remain available to the
hardware features that need them. The root USB-gadget service retains only its
mount and module-loading capabilities.

The controller also holds a second, separate connection to Home Assistant: its
WebSocket API, authenticated with a long-lived access token, used by the Stream
Deck keys that read and change house state. It subscribes with
`subscribe_entities` to exactly the entities a visible key is watching — a
compressed per-entity feed, replaced when a page change moves that set — so a
house with hundreds of entities costs this daemon neither the traffic nor the
cache of the ones it never draws. Losing the connection clears that
cache, and the affected keys draw an unknown state rather than a stale one that
still looks live. With no token configured the whole thing is replaced by an
offline stand-in and the keys behave the same way, permanently.

Assistant timers are the one thing that connection cannot carry as an entity:
Home Assistant keeps them per device, and the satellite only mirrors them to the
deck over the voice socket. Acting on one is an intent, which has no WebSocket
command, so the controller posts it to `/api/intent/handle` with the same token
— naming the device behind the satellite entity, resolved once from the entity
registry. That is what makes the TIMER key and a spoken "set a timer" the same
timer rather than two that happen to look alike.

Home Assistant and Music Assistant are not part of this image. The Pi is a client endpoint: the ESPHome protocol
connects voice to the remote HA instance, the HA WebSocket API connects the control surface to it, and the Sendspin
protocol connects the local player to the remote Music Assistant.
