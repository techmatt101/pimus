# End-to-end hardware tests

`make e2e` checks that a real amp does everything it is configured to do. It
is on demand, never scheduled, and leaves every level where it found it. It
has two halves:

- **On the Pi**, `smartamp-selftest` (`tools/e2e/selftest`, deployed by
  Ansible because it must run there, kept under `tools/` because it is a test
  rather than an app of the amp's) drives every feature the unit has: the
  audio manager's socket vocabulary, the buses, idle teardown and the rebuild,
  the local inputs, the devices, and, audibly, the speaker and the microphone
  array. `make provision` installs it beside `smartamp-doctor`, which it
  does not replace: the doctor reports presence and state in a second, the
  self-test exercises behaviour over a couple of minutes.
- **On this computer**, `tools/e2e/src/e2e.mjs` runs that suite over SSH and then makes
  the checks only an outside party can: it plays into the USB-C sound card,
  fires a `smartamp_notify` event at Home Assistant, has the voice satellite
  announce, and streams a file to the Sendspin player, asking the Pi to watch
  for each.

`make tune` is the same package's other on-demand job: it measures the echo
canceller inside one amp's microphone array and recommends its tuning; see
[Tuning the echo canceller](#tuning-the-echo-canceller).

The controller's display logic is not covered here: tiles, dials, screens and
ring faces are exercised in the [playground](playground.md). What the
controller does to hardware and to the daemons is: its socket connection, the
duck it sends for a reply, the notification an automation pushes, the deck
and array it opens, the USB ports it can cut.

## Running it

```sh
make e2e LIMIT=office-amp                       # one amp
make e2e                                        # every amp, in turn
make e2e LIMIT=office-amp E2E_ARGS="--silent"   # skip the audible tier
make e2e LIMIT=office-amp E2E_ARGS="--restart"  # also restart the daemons
make e2e LIMIT=office-amp E2E_ARGS="--reboot"   # also reboot and retest
```

Flags in `E2E_ARGS` are passed through to the Pi's suite except `--reboot`
and `--pi-only`, which are the tool's own:

| Flag | Does |
| --- | --- |
| `--silent` | Skip the audible tier. Everything else is near-silent: the ceiling is parked at its floor and the level kept low, so a tone reaches the amplifier some 80 dB down. |
| `--force` | Test even while something is playing. Otherwise a tier that would move levels skips itself when a client stream is live. |
| `--restart` | Include the recovery tier, which restarts the audio manager and the controller and watches everything find each other again. |
| `--only services,commands` / `--skip acoustic` | Choose tiers by name. |
| `--level 50` / `--min-rise-db 10` | The audible tier's music level and how far the array's output must rise. |
| `--reboot` | After everything else, reboot the Pi, wait for it, and rerun the silent tiers. |
| `--pi-only` | Run the Pi's suite and none of the checks from this computer. |

On the Pi itself the same suite is `sudo smartamp-selftest`, with the same
flags, and prints the report as text; `--json` prints it for a script. Each
`make e2e` run also writes its JSON report to `tools/e2e/reports/`, which git
ignores.

Every run exits non-zero if any check failed. A `WARN` does not fail the run;
a `SKIP` names the reason, most often a feature the unit does not have.

### What this computer needs

- SSH as the inventory's `ansible_user` with passwordless `sudo`, which is
  what `make provision` already uses.
- `HOME_ASSISTANT_TOKEN` in the environment for the Home Assistant, voice and
  player checks: a long-lived access token, the same kind the office amp's
  `secrets.env` holds. Without it those checks skip. The checks reach Home
  Assistant at the group-wide `home_assistant_url` in `all.yml`, and
  `HOME_ASSISTANT_URL` overrides it. A unit that sets its own URL empty still
  gets the voice and player checks, because its satellite and player are still
  Home Assistant's; only the `smartamp_notify` check skips, since that unit's
  controller does not listen. It skips on a unit without a deck too: only the
  touch strip shows a notification, so a deck-less controller does not
  subscribe to the event.
- `sox` (`brew install sox`) and the amp's USB-C cable plugged into this
  computer for the USB check, which plays a tone into the sound card named
  `usb_audio_product`. Without either it skips.

## The tiers on the Pi

In the order they run:

| Tier | Checks | Audible |
| --- | --- | --- |
| `services` | Every configured unit is active; the status files are published with the sinks and sources inventory expects; since it started, the controller reached the voice assistant, Home Assistant and the deck, and has not logged a socket error in the last minute. | no |
| `hardware` | The HiFiBerry card and its ceiling control read; the array is on the USB bus and, on an XVF3800, answers `xvf_host` (`VERSION`, `AEC_AECCONVERGED`, `AUDIO_MGR_SYS_DELAY`, `AUDIO_MGR_REF_GAIN`); the capture sources are published and the assistant's is the default; the deck is on the bus; every USB port control the controller cuts in sleep is writable by the service account; the controller has logged no device trouble in ten minutes. | no |
| `commands` | The socket vocabulary: `get-state`; malformed and out-of-range commands are refused; every level command lands in the published state; the ceiling lands on the card; a switchable source toggles; a non-switchable one refuses; `resync` answers; a duck held by a second client is released when that client disconnects. | no |
| `playback` | A tone into the music bus is heard on the bus monitor at its own level, on the output monitor at the music level, moves by the predicted decibels for a level step, dips to the duck share under a duck lease, and vanishes under the mute. | no |
| `idle` | `force-idle` unloads the music bridge and the echo reference while leaving the null sink and the reference endpoints; a stream rebuilds them, and the rebuilt bridge fades in to the music level. | no |
| `voice` | A meter lease brings the voice bus up; a tone into it is reported by `voice_level` events and reaches the output at the voice level; the meter falls silent after. | no |
| `inputs` | On a unit with an aux input: switching it on puts its tagged stream on the bus at its trim, reported by both daemons; switching it off silences it. The USB input is reported, and driven by this computer's check. | no |
| `acoustic` | Broadband noise at a listening level: the ASR output the assistant records rises over the quiet room by at least the configured decibels, and the echo canceller reports converged. | **yes** |
| `recovery` | Only with `--restart`: the manager restarts and republishes; its dependants come back (they stop with it, and are started again if nothing did); the controller restarts and reconnects to everything. | no |

Every level the suite moves is snapshotted first and put back last: the music
and voice levels, the mute, the hardware ceiling, every trim and toggle, and
the duck and meter leases. Each is put back on its own, reconnecting once if
the manager has gone away, so one that fails leaves the rest restored and is
named in a single failed check. The ceiling is never parked above the level it
was found at, and a ceiling configured under the socket's floor is written
back to the card directly. A switched-off aux input's loopback does not count
as something playing. A tier that raises is recorded as one failed check and
the run continues.

### What the levels mean

The manager's levels are PulseAudio percents, which PipeWire maps to a cubic
amplitude, so a step from 30% to 60% is predicted as +18 dB and checked to
within 3 dB. Levels are read as float samples off a monitor source, the
graph's own precision, so a ducked tone 80 dB down is still counted rather
than lost in a 16-bit floor. The first run on each unit is worth reading in
full: the tolerances were chosen from the mapping, not measured on a Pi.

### The audible tier

Noise rather than music, because music's self-similarity confounds both the
array's DSP and the measurement; five seconds at 40% by default. It fails only
when the array does not hear the speaker rise at least 6 dB over the quiet
room, which is what a dead amplifier, an unplugged speaker or a deaf array
look like. `AEC_AECCONVERGED` is read as supporting evidence and can only
warn: it latches, so a 1 records an earlier convergence, not this one. The
controller shares the array's control endpoint, so an implausible reading is
worth repeating, exactly as `docs/xvf3800.md` says of any tuning session.

## The checks from this computer

Each starts an observation on the Pi (`sudo smartamp-selftest observe usb`,
`player`, `voice`, `notify`), stimulates, then judges what the Pi saw. The
observations park the amp near-silent like the tiers do, and restore it after.

| Check | Stimulus | The Pi watches for |
| --- | --- | --- |
| `usb` | `sox` plays a 1 kHz tone at -20 dBFS into the CoreAudio device named `usb_audio_product` | the inputs app reporting a host attached and streaming, a stream tagged `smartamp.source=usb` on the music bus, and the tone on the output monitor |
| `home-assistant` | `POST /api/events/smartamp_notify` with a unique marker as the message | the controller's journal line for the event, which it logs with the message |
| `voice-satellite` | `assist_satellite.announce` on the satellite entity whose name is `voice_assistant_name` | a stream on the voice bus, a `voice_level` reading, and the music bus ducked |
| `sendspin` | `media_player.play_media` on the unit's `room.player`, or else the player entity whose name is `sendspin_name`, with a tone served over HTTP from this computer's LAN address | a live client stream on the music bus, the Sendspin source reported available, and sound on the output monitor; then `media_stop` |
| `reboot` | `systemctl reboot`, with `--reboot` | SSH back within four minutes, then the silent tiers pass again |

Home Assistant entity ids are not derivable from names, so the tool finds the
satellite and the player by their friendly names in `/api/states`; a name that
matches nothing or several things fails the check by saying so.

## Tuning the echo canceller

`make tune LIMIT=<unit>` measures the echo canceller inside one amp's
microphone array and recommends the values that place and scale its
reference: the array's delay register (`respeaker_sys_delay_samples`), its
two gains (`respeaker_reference_gain`, `respeaker_mic_gain`), and the
amplifier's output headroom (`smartamp_output_headroom_frames`). It is the
mux procedure [the XVF3800 guide](xvf3800.md#the-reference-path-and-its-timing)
describes, run end to end: the array's output mux puts two of the DSP's own
signals on its two capture channels, so timing and level are read inside the
chip rather than from PipeWire recordings, whose capture latency the DSP never
sees. A unit's hardware decides the answer - another amplifier, another Pi, a
hub - so each unit is measured rather than given office-amp's numbers.

```sh
make tune LIMIT=office-amp                              # measure, recommend, verify
make tune LIMIT=office-amp TUNE_ARGS="--skip-verify"    # measure and recommend only
make tune LIMIT=office-amp TUNE_ARGS="--apply"          # keep the recommended registers
```

It is not a tier of the self-test and not a pass or a fail. It takes about
six minutes, a minute and a half of which is white noise and forty seconds a
pulsing music-like programme from the amp's own
speaker at 60% by default, loud enough to be unpleasant in the room; it stops
`smartamp-controller` and `smartamp-voice-assistant` for the run and reboots
the array's DSP once (a ReSpeaker Lite's run is two minutes, the programme
alone, and reboots nothing). So it refuses to run without `LIMIT` naming exactly one
unit, and on the Pi it refuses while something is playing. On the Pi it is
`sudo smartamp-selftest tune`, which needs numpy (`python3-numpy`, installed
by `make provision`).

| Phase | What it does |
| --- | --- |
| baseline | Silent. Records which services run and stops the controller (it shares the array's control endpoint) and the assistant (it would wake on the noise). Reads the registers, the array's second playback volume, both playback nodes' ALSA buffers, and the tuning service's last run. Sets the music level, trims at 100 and the ceiling at its inventory value: the echo path is measured as deployed. |
| delay | First 45 s of silence into the music bus, which wakes an idle amp and lets the reference settle (below). Then, for each microphone, the microphone and the reference both after the system delay (mux categories 3 and 5), recorded while a burst plays, and cross-correlated: the lag over eight seconds, each half, and each second. Then the microphone and the reference both before it (11 and 4), which says what the register should be on its own. Both playback PCMs' queues are sampled during the first burst. |
| levels | A microphone and the reference both after their gains (3 and 12), and their peaks extrapolated to the worst case: the bus at 100% and full-scale programme. |
| recommendation | The arithmetic below. |
| verify | Trials a new headroom at run time if one is recommended, reboots the DSP so the canceller starts as it would after a power cycle, waits for `smartamp-xvf3800-tuning` to write inventory's values, writes the recommendation over them, waits the same 45 s of silence, and measures the lag again and the cancellation over a 20 s burst. |
| reference | On either array. Twenty seconds of a music-like programme (pink noise pulsing twice a second, as loud as the noise) played twice and recorded off the processed output: once as deployed, then with the reference withheld. An XVF3800 records its ASR output with the reference tap beside it (mux 7 and 5); a Lite records `smartamp_voice_capture`, what the assistant hears. |
| teardown | Always, whatever failed: the reference given back if it was being withheld; the mux back; the registers back (or left at the recommendation with `--apply`); a headroom trial undone by restarting the service account's session; the stopped services started; every level restored; the default source checked. |

The reference is withheld by muting the reference sink's own node with
`pw-cli`, the mute `pactl` shows nothing of
([troubleshooting](troubleshooting.md#no-sound-at-all-and-everything-reads-unmuted)).
The audio manager pins that sink unmuted as `pactl` sees it, so it leaves this
one alone, and the loopback keeps running: the reference's timing is where it
settled when the mute comes off. The tool reads the mute back at the end of
the second take and fails the phase if it did not last, and an XVF3800's
reference tap has to fall silent as well; a take that proves neither is not a
result. A run killed between the two takes leaves the canceller without its
reference until the array next enumerates, and the last command in that
troubleshooting section, on the array's sink, clears it.

Each burst is five seconds of silence, the noise, and more silence: the
leading silence is what lets the manager rebuild the bridges and the
reference after an idle teardown, and the report notes it if they were not up
in time.

The 45 s of silence is there because the reference does not start where it
rests. The array's playback buffer overshoots when its stream starts, and the
lead rides it: on office-amp, woken from an idle teardown, the same microphone
read −48, 0 and +48 in the first fifteen seconds and came within two samples
of its resting +35 only after fifty
([xvf3800](xvf3800.md#after-a-wake)). A reading whose halves still disagree
by more than eight samples is noted, not used, and taken once more.

| Flag | Does |
| --- | --- |
| `--level 60` | The music level it measures at. The recommendation extrapolates from it, so it only needs to be loud enough to stand well above the room. |
| `--amplitude 0.3` | The noise's peak, 0 to 1. |
| `--mics 0,2` | Which of the four microphones to measure the lag of. |
| `--skip-verify` | Measure and recommend without rebooting the DSP or measuring the result. |
| `--apply` | Leave the recommended registers in the array until it next enumerates (a reboot, or the controller cutting USB power in sleep). The headroom is never left: it needs `host_vars` and a provision. |
| `--force` | Tune even while something is playing. |
| `--headrooms 480,3840` | Repeat the reference check at each of these output headrooms (48 kHz frames, up to 9600), tried in the running graph: about two minutes and forty loud seconds each. More headroom holds the echo back, so the reference arrives earlier against it. The deployed value, if named, is the run's own check and is not played again. The teardown restarts the service account's session to put the rule's value back, which stops whatever was playing. |
| `--working-copy` | Run this checkout's `selftest` package on the Pi in place of the deployed one, as `make listen` can, to try a change to the Pi half without a provision. |

The report prints on this computer and is saved as JSON and text in
`tools/e2e/reports/<unit>-tune-<time>.*`.

### Reading the report

Lags are 16 kHz samples, and positive means the reference leads the
microphone, which is where the canceller needs it: XMOS wants 0 to 40
samples, and the tool aims the earliest microphone at +32.

- **Delay.** One row per microphone: the lag, its sharpness (the
  correlation peak over its tallest rival; uncorrelated noise reads about
  1.3, and under 1.6 a lag is not used), each half, and the drift between
  them, which should be a sample or none; over eight the reference was still
  settling and the row is taken again. The microphones hear the speaker
  within a few samples of each other. The pre-delay row's lag less 32 is the
  register value that would give a 32-sample lead on its own.
- **Recommendation.** The register moves the lead one sample per step:
  `SYS_DELAY + (lead − 32)`. Where that leaves −64 to 256 the register stops
  at the end and the output headroom takes the rest, three 48 kHz frames per
  sample: less headroom when the reference leads too far, more when it is
  late. A lead within sixteen samples (a millisecond) of the target keeps
  the register: the lead settles differently each time the reference stream
  starts, by about that much on office-amp, so a smaller change would be
  chasing noise. The
  gains are set by XMOS's procedure, each tap's worst-case peak scaled to −1
  dBFS for the reference and −7 dBFS for the microphones (the loudest one
  read), and kept when within 1.5 dB of it, the spread of a noise peak
  between runs. A reading taken while `AEC_FAR_EXTGAIN` was not 0 is
  corrected for it, since the tuning service holds it there.
- **Verify.** The lag after the recommendation, then the cancellation: the
  microphone and the ASR output's medians of 0.25 s frames before the noise,
  in its first second, and 5 to 9.8 s in; the leak (the ASR output over its
  own floor), the suppression (the microphone's rise less the leak), the same
  five seconds at a time as the canceller settles, and per octave over the
  last three seconds. On office-amp at 60% the converged ASR output sits
  near −65 dBFS with 10 to 16 dB of suppression; from a fresh DSP it can take
  20 to 30 s of noise to get there. `AEC_AECCONVERGED` is printed and, as
  everywhere, only supporting evidence.
- **Reference.** The processed output's floor, its level over the
  programme's second half and its peak, as deployed and with the reference
  withheld, as medians of half-second frames; what the reference takes off
  the echo (the second level less the first), and how far the echo stood
  over the quiet without it, which is all the room the comparison has. Then
  the same five seconds at a time, and per octave. Everything else the array
  does to its output is in both takes alike - beamforming, noise suppression,
  gain control - but the gain control turns up whatever is left, so the
  figure understates the canceller, and on an array whose gain moves on
  its own it means nothing: the Lite's output level changes by ten decibels
  between identical takes, and this check has read 0 dB and 16 dB the wrong
  way on a Lite whose canceller `make listen` shows working
  ([respeaker-lite](respeaker-lite.md#measured-on-office-amp-29-and-30-november-2026)).
  Trust it on an XVF3800, whose reference tap also proves each take. It is not the verify phase's
  suppression, which sets the ASR output against a raw microphone; it is what
  the canceller does *with its reference*, so a reference that is late,
  silent, or ignored reads near 0 here whatever else looks right. Under 3 dB
  the notes say the canceller is not using it; an echo under 10 dB over the
  quiet leaves too little to remove, and a higher `--level` gives a firmer
  figure.
- **Headrooms.** One row per headroom asked for: what the output node read
  back, the output PCM's queue with it in place (the proof it took), the two
  levels, what the reference removed, and the same per octave. A negative
  figure is an output that was *louder* with the reference. Not for a
  ReSpeaker Lite: its levels move by ten decibels between identical takes,
  and it fixes its delay once a power-up, so a headroom changed while it
  runs is not a timing it ever adapts to
  ([respeaker-lite](respeaker-lite.md#measured-on-office-amp-29-and-30-november-2026)).
- **Restore** names each thing put back and fails the run if one was not.
- **Notes** collect every anomaly: a loud room, a tap that never carried the
  noise, a weak correlation, drift, clipping, a reference loopback that was
  slow to come up, a service that did not come back.

The report ends with the lines for `ansible/inventory/host_vars/<unit>.yml`,
each marked as deployed or `DIFFERS` from what the unit runs now; a value the
run did not measure (the array's USB period, always; anything a phase failed
to measure) is the deployed one. Keep only the lines that differ from
`group_vars/all.yml`, then `make provision LIMIT=<unit>`; the buffers are
WirePlumber rules and the registers the tuning service's environment, so both
need the provision, and `make tune` again confirms them.

A ReSpeaker Lite has nothing `xvf_host` can speak to, so for `make tune` it
has no mux and no registers, and no raw microphone either: both its capture
channels carry the same processed output
([respeaker-lite](respeaker-lite.md#what-the-pi-sees); the custom firmware can
supply a raw microphone, which `make tune` does not use yet). The
delay, level and verify phases skip themselves by name, and the reference
check is the whole of its run: about two minutes, 45 s of it silence, with
nothing written to the array and nothing rebooted. Its headroom could only be
swept acoustically, which the tool does not yet do.

## Listening over music

`make listen LIMIT=<unit> SPEAKER=<output>` answers the question the tuning
only sets up: with music playing, how well does the amp hear someone speak?
It needs a second loudspeaker, driven by this computer and stood where a
person would stand, because speech played through the amp's own speakers is
the echo its canceller removes. This computer is the talker; the amp plays
the music and listens.

```sh
node tools/e2e/src/listen.mjs --list-speakers                      # this computer's outputs
make listen LIMIT=office-amp SPEAKER="External Headphones" LISTEN_ARGS="--only quiet"   # set the loudspeaker's volume
make listen LIMIT=office-amp SPEAKER="External Headphones"         # the whole run
make listen LIMIT=office-amp SPEAKER=3 LISTEN_ARGS="--levels 40,60,80 --music ~/Music/track.flac"
make listen LIMIT=office-amp SPEAKER="External Headphones" LISTEN_ARGS="--ladder --tts elevenlabs"   # where waking stops
```

Like `make tune` it is neither a tier nor a pass or a fail, and it takes one
unit. A default run is six scenes over about six minutes, three of them with
music from the amp at 60%. It is macOS only: the speech is rendered with
`say`, and played to the chosen output with `ffmpeg` (`brew install ffmpeg`).
Nothing on the amp is stopped, because a wake is only a wake with the
controller and the assistant running. An amp that sleeps when its room is
empty has cut the array's power by the time a loud test has driven everyone
out, so the run asks the controller to hold it awake, and wakes it first if
it was already asleep ([controls](controls.md#standby-and-sleep)); `make
tune` does the same before it stops the controller. On the Pi it is
`sudo smartamp-selftest listen --plan <file>`, which needs numpy as `tune`
does and refuses while something is playing.

### The wake ladder

`--ladder` is the run that answers "how loud can the music be before this amp
stops hearing its name": the wake phrase six times in a quiet room, then over
mono music and over stereo music at 20, 30, 40, 50 and 60% (`--levels` names
other steps), eleven scenes over about twenty minutes. Read it as a table of
wakes by level; the level at which a row drops from six of six is the amp's
limit, and the decibels printed beside each phrase say how far it stood over
what was left of the music where the assistant listens. Six phrases a scene is
a small sample: a row of two or four of six is "about half", and two runs of
it should agree before a difference between two rows is believed.

```sh
make listen LIMIT=office-amp SPEAKER="External Headphones" LISTEN_ARGS="--ladder --tts elevenlabs"
make listen LIMIT=office-amp SPEAKER="External Headphones" LISTEN_ARGS="--scenes wake-quiet,wake-music --levels 40,50,60 --withhold-reference"
```

The second line is the same steps with the echo reference withheld
(`--withhold-reference`): the reference sink's own node is muted for the run,
as `make tune`'s reference check does it, so the canceller has nothing to
cancel with while everything else the array does goes on. Set beside a run
with the reference, it is what the canceller is worth in wakes and in
decibels of speech over music, and it is the only such measure on a ReSpeaker
Lite, whose levels cannot be trusted and which has no microphone before its
canceller to compare with. The mute is read back around every scene, a scene
it did not last through is marked, an array that re-enumerates is muted
again before the next one, and the teardown gives the reference back and
checks. On office-amp in November 2026 a Lite went from six of six to three
of six at 40% without its reference
([respeaker-lite](respeaker-lite.md#measured-on-office-amp-29-and-30-november-2026)).

Before a ladder: the loudspeaker where a person would stand and awake, this
computer's output volume where it was for the run it will be compared with
(88 on office-amp's runs; the tool does not set it), and nothing else playing
in the room.

### Cold starts

A scene over music measures the amp as it is a minute into playing, not as
it is in the first seconds, and the two are different amps:

- **The reference path settles.** When the graph has been idle the audio
  manager has let the echo reference go, and the first music brings it back
  on a buffer that overshoots: about 50 s to rest on office-amp, with the
  reference *behind* the echo for the first eight
  ([xvf3800](xvf3800.md#after-a-wake)).
- **A ReSpeaker Lite fixes its delay on the first sound it is sent.** Its
  firmware estimates the delay between reference and echo once after it is
  powered and holds it until it is powered again
  ([respeaker-lite](respeaker-lite.md#measured-on-office-amp-29-and-30-november-2026)),
  and an amp that sleeps cuts the array's power, so the first music after a
  wake is that estimate being made. It takes 2 to 6 s and landed well on
  each of six power-ups on office-amp
  ([respeaker-lite](respeaker-lite.md#measured-on-9-december-2026-on-the-custom-firmware)).
- **The loudspeaker here sleeps too.** A powered loudspeaker left silent for
  a few minutes swallows the first words that wake it. Each run plays it six
  seconds of soft noise first, and a quiet scene reports a phrase that never
  reached the microphone as not played; over music nothing can tell, so check
  the loudspeaker's light before a long run and do not leave minutes between
  runs.

So the run checks before each scene with music whether the echo path is cold
- the reference not flowing yet, or the array powered within the last two
minutes - and if it is, plays the scene's music for 45 s before the usual
fifteen and the recording. The report's first lines say how it found the path
(`the array was powered 4 min ago; the echo reference was not flowing`), and
the scenes list says which scene was warmed up. Nothing needs doing by hand.

To measure the cold start itself, pass `--no-warm-up`: a cold scene is then
recorded as it is, marked `COLD START` in the scenes list and noted, so its
numbers are never mistaken for the amp's. Put the scene to be caught cold
first among those with music, and let the amp go idle (three minutes with
nothing playing) or to sleep and back before the run.

**How it measures.** For the run the array's left capture channel, which
nothing on the amp listens to, is pointed at microphone 0 before the echo
canceller (mux category 3); the right stays the ASR output the assistant
hears (a ReSpeaker Lite has no mux and no microphone before its canceller:
both its channels are the processed output, the report says so, and its `mic`
columns only repeat the `ASR` ones). Each scene is one recording of both. This computer renders six Harvard
sentences in four voices onto one track, every utterance at the same level,
and plays that same track in every scene. The Pi starts recording, prints
`READY`, and this computer plays; the Pi then finds the track in the quiet
room's recording by cross-correlating the whole of both, and every later
take by cross-correlating it with that quiet take. The two takes share the
room's echoes, so they line up to the sample with the music 8 dB over the
speech, where the track's own file was not found at all. Because the words
are the same, a scene over music can then be laid over the quiet room's take
of them:

| Column | Is |
| --- | --- |
| noise | The level between the utterances: the room when quiet, the music at the microphone and what is left of it at the ASR output otherwise. |
| speech | The level of the utterances in the quiet take; at the ASR output over music, less what was lost (`kept`). |
| SNR | Speech over noise, at the microphone and at the ASR output. The difference between the two is what the canceller was worth, by level. |
| SDR | Each utterance compared with the quiet take of it: the ratio of that speech to everything else in the take, music, residual echo, and whatever the processing did to the words that a filter cannot undo. Its difference between the two columns is the same worth, measured another way; the two should agree. |
| kept | The gain the quiet take's speech is found at in this take; 0 dB is untouched, negative is speech the array's processing removed along with the music. |
| alike | The share of the take that is that speech, 1 being all of it. |

The comparison allows any short filter between the two takes (it is made
from their cross-spectrum in 32 ms windows), because the array does not
answer the same words with the same beam once music plays: laid over each
other sample for sample, the same recordings read as 15 dB of lost speech
where 7 dB was lost.

Every level is taken in the speech band, 200 to 4000 Hz, so the numbers are
not `make tune`'s full-band ones: music measured full-band is mostly bass a
recogniser never weighs. The second quiet scene is the first one again, and
its SDR is the ceiling: what a repeat of the same words reaches with no music
at all, the array's own processing not being the same twice.

**The music** is synthetic by default: pink noise pulsing at two beats a
second at the loudness of mastered music (−14 dBFS), once the same on both
channels and once as stereo with the side signal 6 dB under the mid
(`--width 0.5`), about what a pop mix carries. The pair is the point: the
canceller is sent a mono reference, so the difference between the two rows is
what stereo playback costs it. `--music <file>` plays a real track instead of
the stereo row (anything `ffmpeg` reads; it is looped to length and copied to
the Pi for the run). Music plays for fifteen seconds before a scene is
recorded, so the canceller is measured adapted to it.

**Wake phrases** are counted in their own scenes: the unit's wake word
(`voice_assistant_wake_model`, or `--wake "Alexa"`) six times in rotating
voices, fourteen seconds apart. A wake is seen as the controller ducking the
music, which it does the moment the assistant reports one, so the count needs
ducking on. What speech to text made of the words after each wake is read from
Linux Voice Assistant's own log (its `VOICE_ASSISTANT_STT_END` line) and
printed beside the wake, with a count of the ones that came back as asked.
With a quiet wake scene in the run, each phrase over music is also compared
with the quiet take of itself, and printed with how far it stood over what
was left of the music where the assistant listens.

**The assistant's state is read, not guessed.** For the whole run the Pi
follows the assistant's log (`selftest/voice_log.py`): the wake chime, each
run starting and ending, the microphone opening (`STT_START`), and whether the
conversation agent asked to go on. With that:

- **The words after a wake are said when it is listening.** "Never mind."
  (`--follow`) is not part of the track: the Pi prints `FOLLOW` the moment the
  log says the microphone has opened, and this computer plays it then, in the
  voice of the phrase that woke it. A fixed gap was tried twice and was wrong
  both times: half a second after the phrase was too soon in November 2026,
  and in December a slower pipeline opened the microphone 1.35 s after the
  chime, so words 1.5 s after the phrase lost their start. An agent that
  answers with a question opens the microphone again on its own, and is
  answered the same way, twice a phrase at most.
- **A scene starts on an idle assistant.** Before each scene the run waits,
  up to 45 s, for the music to be unducked and the log to show no
  conversation for two seconds. A scene that starts with one still running is
  marked in the scenes list.
- **A phrase spoken into a running conversation is `busy`, not missed**,
  whether the music showed the conversation or only the log did: an agent's
  follow-up question reopens the microphone with the music no longer ducked,
  and a phrase said into that is not a wake the detector could have made.
- **A wake that never listened is marked `NEVER LISTENED`**, and one whose
  agent asked to go on says so.
- **Speech to text that understands nothing in a quiet room is named.** If
  no follow-up in a quiet wake scene comes back as asked, the notes say so with
  what it returned: Home Assistant's pipeline is not hearing requests, the
  wake counts stand and the understood counts do not
  ([troubleshooting](troubleshooting.md#it-wakes-then-hears-nothing-i-say)).

A duck with no phrase behind it, in any scene, is listed as a false wake.

**The voices** are macOS's by default, rendered afresh by `say` each run.
`--tts elevenlabs` uses ElevenLabs' instead, which sound like people and come
in more accents, and whose clips are part of this repository
(`tools/e2e/speech/elevenlabs/<voice>/<phrase>.mp3`): "Okay Nabu" and "Never
mind." in eight premade voices, six of them British, one Irish and one
Australian. A run that needs only those speaks with the same recordings on
any computer and needs no account, which is what makes one ladder comparable
with the next; prefer it for anything that will be compared later. A phrase
or a voice the folder lacks is synthesised once and saved beside the others
(commit it), which needs an API key in `ELEVENLABS_API_KEY` or
`~/.elevenlabs-key`, never in this repository, and sends ElevenLabs that
phrase and nothing else. With a key that may list voices it picks up to eight
of the account's English ones, British first and one each of the other
accents it finds, or the ones `--voices` names (`--list-voices` shows what
there is). macOS's voices are not kept here: Apple licenses them for personal
use on the computer that has them, not for publishing recordings of them.

| Flag | Does |
| --- | --- |
| `--speaker <name or number>` | The output of this computer the second loudspeaker is on (`SPEAKER=` in the make target). |
| `--levels 40,60` | The music levels to test; each adds a mono, a stereo and a wake scene. |
| `--width 0.5` | The synthetic stereo programme's side level against its mid, 0 to 1. |
| `--music <file>` | A real track in place of the synthetic stereo programme. |
| `--only quiet\|speech\|wake\|wake-music` | One quiet scene (to set the loudspeaker's volume), the speech scenes, the wake scenes, or only the wake scenes over music. |
| `--scenes quiet,stereo,wake-quiet,wake-music` | The scenes to run, in order, from `quiet`, `quiet-again`, `mono`, `stereo`, `wake-quiet`, `wake-mono` and `wake-music`; the ones with music once per level. |
| `--ladder` | The wake ladder above: `wake-quiet`, then `wake-mono` and `wake-music` at 20, 30, 40, 50 and 60%, or at `--levels`. |
| `--withhold-reference` | Hold the echo reference back from the array for the whole run, and give it back at the end. |
| `--no-warm-up` | Record a scene whose music starts a cold echo path as it is, marked cold, where the run would otherwise play 45 s of the music first. |
| `--voices Daniel,Karen` | The `say` voices to rotate through; four of the usual English ones by default. |
| `--wake "Okay Nabu"`, `--wakes 6` | The phrase, and how many times. |
| `--follow "Never mind."` | What is said after each wake phrase. Keep it to something that changes nothing in the house. |
| `--tts elevenlabs`, `--list-voices` | ElevenLabs' voices in place of macOS's; and the voices either has. |
| `--left 7,2` | Another output of the array on the spare capture channel in place of the raw microphone, to compare a candidate with what the assistant hears in the same take. The report's `mic` columns are then that output. |
| `--right 7,2`, `--set AEC_ASROUTONOFF=0` | Trial another output on the channel the assistant hears, or hold a register, for the run: the wakes are then counted through it. Both are put back at the end. |
| `--working-copy` | Run this checkout's `selftest` package on the Pi in place of the deployed one, to try a change to the Pi half without a provision. |
| `--no-recordings` | Do not copy the recordings back. |
| `--force` | Test even while something is playing. |
| `--dry-run` | Render the tracks and the plan here and stop. |

**Setting it up.** Put the loudspeaker where you would stand, facing the
array, and set its volume so the speech is about as loud as you would speak
from there; `--only quiet` is a twenty-second run that reports the level it
arrived at. On office-amp a level that sounded "a little quiet" in the room
read −50 dBFS at the microphone and one that sounded right −44. A powered
loudspeaker that has sat silent goes to standby and swallows the first words
that wake it, so each run begins with six seconds of soft noise from it, and
an utterance of a quiet scene that never reached the microphone is reported
as not played and left out of the counts. The report notes it when the track could not be found in the
recording at all, which is a loudspeaker that is off, muted, or on another
output.

The report prints here and is saved in `tools/e2e/reports/` as
`<unit>-listen-<time>.json` and `.txt`, beside a folder of the same name with
each scene's recording: a 16 kHz stereo WAV with the microphone on the left
and what the assistant heard on the right, which is the quickest way to hear
what a number means.

## What stays manual

- Speech quality, pops, and anything you would judge by ear.
- Ring colours and deck faces, which need eyes or a camera; the playground
  covers their logic.
- Waking the assistant with your own voice. `make listen` counts wakes from a
  second loudspeaker and synthetic voices, which is repeatable but is not
  you; a recorded wake phrase played through the amp's own speaker is
  exactly what its echo canceller removes, so `make e2e` does not try. The
  announcement check proves the satellite path without the wake word.
- What Home Assistant transcribes after a wake: `make listen` measures the
  audio the recogniser is sent, not the text it returns.
- Sleep and wake, which the deck's presence entity drives on a timer measured
  in minutes; the hardware tier confirms the port controls are writable and
  the recovery tier confirms the devices are reopened.
