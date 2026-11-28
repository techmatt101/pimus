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
four minutes, a minute and a half of which is white noise from the amp's own
speaker at 60% by default, loud enough to be unpleasant in the room; it stops
`smartamp-controller` and `smartamp-voice-assistant` for the run and reboots
the array's DSP once. So it refuses to run without `LIMIT` naming exactly one
unit, and on the Pi it refuses while something is playing. On the Pi it is
`sudo smartamp-selftest tune`, which needs numpy (`python3-numpy`, installed
by `make provision`).

| Phase | What it does |
| --- | --- |
| baseline | Silent. Records which services run and stops the controller (it shares the array's control endpoint) and the assistant (it would wake on the noise). Reads the registers, the array's second playback volume, both playback nodes' ALSA buffers, and the tuning service's last run. Sets the music level, trims at 100 and the ceiling at its inventory value: the echo path is measured as deployed. |
| delay | For each microphone, the microphone and the reference both after the system delay (mux categories 3 and 5), recorded while a burst plays, and cross-correlated: the lag over eight seconds, each half, and each second. Then the microphone and the reference both before it (11 and 4), which says what the register should be on its own. Both playback PCMs' queues are sampled during the first burst. |
| levels | A microphone and the reference both after their gains (3 and 12), and their peaks extrapolated to the worst case: the bus at 100% and full-scale programme. |
| recommendation | The arithmetic below. |
| verify | Trials a new headroom at run time if one is recommended, reboots the DSP so the canceller starts as it would after a power cycle, waits for `smartamp-xvf3800-tuning` to write inventory's values, writes the recommendation over them, and measures the lag again and the cancellation over a 20 s burst. |
| teardown | Always, whatever failed: the mux back; the registers back (or left at the recommendation with `--apply`); a headroom trial undone by restarting the service account's session; the stopped services started; every level restored; the default source checked. |

Each burst is five seconds of silence, the noise, and more silence: the
leading silence is what lets the manager rebuild the bridges and the
reference after an idle teardown, and the report notes it if they were not up
in time.

| Flag | Does |
| --- | --- |
| `--level 60` | The music level it measures at. The recommendation extrapolates from it, so it only needs to be loud enough to stand well above the room. |
| `--amplitude 0.3` | The noise's peak, 0 to 1. |
| `--mics 0,2` | Which of the four microphones to measure the lag of. |
| `--skip-verify` | Measure and recommend without rebooting the DSP or measuring the result. |
| `--apply` | Leave the recommended registers in the array until it next enumerates (a reboot, or the controller cutting USB power in sleep). The headroom is never left: it needs `host_vars` and a provision. |
| `--force` | Tune even while something is playing. |

The report prints on this computer and is saved as JSON and text in
`tools/e2e/reports/<unit>-tune-<time>.*`.

### Reading the report

Lags are 16 kHz samples, and positive means the reference leads the
microphone, which is where the canceller needs it: XMOS wants 0 to 40
samples, and the tool aims the earliest microphone at +32.

- **Delay.** One row per microphone: the lag, its sharpness (the
  correlation peak over its tallest rival; uncorrelated noise reads about
  1.3, and under 1.6 a lag is not used), each half, and the drift between
  them, which should be a sample or none. The microphones hear the speaker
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

A ReSpeaker Lite has no control interface, so it has no mux and no registers:
the delay and level phases skip themselves by name, and the verify phase
reads the suppression straight off the device's own two channels (1 a raw
microphone, 0 the processed output). Its headroom could only be swept
acoustically, which the tool does not yet do.

## What stays manual

- Speech quality, pops, and anything you would judge by ear.
- Ring colours and deck faces, which need eyes or a camera; the playground
  covers their logic.
- Waking the assistant acoustically. A recorded wake phrase played through the
  amp's own speaker is exactly what its echo canceller removes, so it is not a
  fair test; the announcement check proves the satellite path without the
  wake word, and `docs/xvf3800.md` records how the wake word was measured.
- Sleep and wake, which the deck's presence entity drives on a timer measured
  in minutes; the hardware tier confirms the port controls are writable and
  the recovery tier confirms the devices are reopened.
