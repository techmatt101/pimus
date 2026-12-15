# Setup

From a fresh Raspberry Pi OS Lite install to a working amp. Provisioning is
idempotent: run it as often as you like, and it applies later changes safely.

## 1. Prepare the Pi

Flash 64-bit **Raspberry Pi OS Lite** (Trixie or newer for Sendspin, which
needs Python 3.12, and for the voice assistant, whose capture source is
PipeWire 1.x configuration; Bookworm works with both off) with Raspberry Pi
Imager, and in its advanced
options enable SSH and create your normal admin user. Nothing else is needed on
the Pi — it never gets Ansible, pnpm, or a TypeScript toolchain.

If a Pi Zero 2 W cannot join a mixed WPA2/WPA3 network, see
[first-boot WiFi troubleshooting](troubleshooting.md#a-pi-zero-2-w-cannot-join-wifi-on-first-boot)
before provisioning.

## 2. Prepare the control computer

The control computer can be a Mac or a Windows PC, and both work the same way.
The build, the playground, and most checks run natively. Ansible and the checks
that need Linux (the Python daemons' tests, shellcheck) run in one pinned
Docker image, the [toolbox](../tools/toolbox/Dockerfile), on both systems, so
Docker Desktop must be running for `make test` and every command that
contacts an amp. The first run builds the image, which takes a few minutes;
changing one of its pins rebuilds it.

Both systems need:

- **Node.js 26** (the LTS the Pis run) and **pnpm**. The workspace pins Node
  for [Volta](https://volta.sh), which switches to it inside the repository;
  with another version manager, select Node 26 yourself. With Volta, turn on
  its pnpm support (set `VOLTA_FEATURE_PNPM=1` permanently) and install pnpm
  while Node 26 is the default (`volta install node@26 && volta install pnpm`),
  or install scripts cannot find `node`.
- **Python 3**, for the native type checks and the e2e tools' virtual
  environment.
- **[Docker Desktop](https://www.docker.com/products/docker-desktop/)**.
- **make**, run from a POSIX shell.

On Windows, also:

- **[Git for Windows](https://gitforwindows.org)**. Run `make` from its Git
  Bash: the recipes are shell. Only `make remote-install` also works from
  Command Prompt or PowerShell.
- A **GNU make** (`winget install GnuWin32.Make`) and **Python** from
  python.org or `winget install Python.Python.3.13`. Windows' own `python3`
  is a Microsoft Store placeholder, so the Makefile calls `python` there.

```sh
make install   # Node workspace, the toolbox image, and the e2e venv
```

Ansible reaches the amps over SSH with your key from `~/.ssh`, which the
toolbox copies in for each run, and records new host keys in your own
`~/.ssh/known_hosts`. Add the key to each amp once:

```sh
ssh-copy-id matt@office-amp.local                       # macOS
cat ~/.ssh/id_ed25519.pub | ssh matt@office-amp.local \
  'mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys'   # Git Bash
```

Containers cannot resolve `.local` names, so the toolbox looks each
`ansible_host` up on this computer and hands the address in. An amp that does
not resolve is reported unreachable. Settings files must stay LF on every
system (`.gitattributes` enforces it): the Pi is sent them as they are.

## 3. Describe your amps

- [`ansible/inventory/hosts.yml`](../ansible/inventory/hosts.yml) — one entry per
  unit. Its name is the hostname Ansible sets on the Pi; set `ansible_user` to
  the admin user you created.
- [`ansible/inventory/host_vars/`](../ansible/inventory/host_vars) — one short
  file per unit, holding only what makes it that unit: its HiFiBerry board,
  its microphone array, whether a deck is attached, the names it advertises,
  its power flags.
- [`ansible/inventory/group_vars/all.yml`](../ansible/inventory/group_vars/all.yml)
  — everything the units share, with every setting explained. It names no
  board, array, or deck: each unit's file must set `hifiberry_board`,
  `respeaker_board`, and `streamdeck_enabled`, and preflight refuses one that
  does not. The defaults it does hold are deliberately conservative: no USB
  sound card, no bootloader flags.

Anything the hardware cannot honour fails preflight **by name**, before
provisioning changes anything. See [hardware](hardware.md) and
[configuration](configuration.md).

## 4. Provision

```sh
ssh matt@office-amp.local   # accept the host key, then exit
make provision
make doctor                 # health report once it finishes
```

Boot-configuration changes trigger one reboot along the way.

The first thing the run does to each amp, within a few seconds of reaching it,
is restart its controller into provisioning mode: the ReSpeaker ring flashes
amber and the Stream Deck's strip shows **UPDATING** over dark keys, so nobody
plays with an amp that is about to change. The preflight checks come next, and
a unit they refuse goes straight back to normal. Past them, the amp stops its
audio stack (the voice assistant, Sendspin, the audio inputs, and the audio
manager) for the rest of the run. The stack and the normal controller come back
at the end. If a task fails, the stack stays stopped and the amp shows
**UPDATE FAILED** in red until it is provisioned again or rebooted. A run that
is interrupted instead leaves **UPDATING** showing, which turns to an orange
**UPDATE STALLED** after fifteen minutes without progress; see
[troubleshooting](troubleshooting.md#an-amp-shows-updating-update-stalled-or-update-failed).
The first provision of a fresh Pi has no controller yet, so it shows nothing.

## 5. Connect Home Assistant and Music Assistant

In Home Assistant, open **Settings → Devices & services**. Each unit's voice
satellite — named by `voice_assistant_name` in its `host_vars` — is discovered by
the ESPHome integration. Add it and pick an Assist pipeline. 🗣️

For Music Assistant, the Sendspin players appear on their own: the provider is
built in and mDNS discovery normally just works. If it does not, set
`sendspin_server_url` to the Music Assistant Sendspin WebSocket URL and provision
again. In each amp's player settings there, show the advanced settings and set
**Sample rate selection** to **48 kHz**: the amp mixes everything at 48 kHz, so
this has the server do the one conversion a 44.1 kHz track needs rather than the
Pi ([why](configuration.md#audio)).

Stream Deck keys that read house state need a second connection: set
`home_assistant_url` in inventory and put a long-lived access token in the Pi's
[secrets file](configuration.md#secrets). Without them those keys stay in place
and draw an unknown state.

This project installs no Home Assistant or Music Assistant server components.
Each amp is only a network audio/voice endpoint.

## Day to day

Every command that contacts a Pi runs against all of them; `LIMIT` names one or a
few:

```sh
make provision LIMIT=kitchen-amp
make deploy-controller LIMIT=office-amp,bedroom-amp
```

| Command | Does |
| --- | --- |
| `make provision` | Configure every Pi, rebooting when boot settings change |
| `make deploy-controller` | Rebuild and push **only** the controller to an already-provisioned Pi |
| `make doctor` | Run the diagnostic report on the Pi |
| `make verify` | Local checks, then inspect the configured Pi |
| `make e2e` | Exercise a live amp end to end, from the Pi and from here — see [e2e](e2e.md) |
| `make tune LIMIT=<unit>` | Measure one amp's echo canceller and print its `host_vars` tuning; loud — see [e2e](e2e.md#tuning-the-echo-canceller) |
| `make check` | Ansible dry run |
| `make test` | Every local check, without contacting a Pi |
| `make playground` / `make dev` | Run the controller here against fake hardware — see [playground](playground.md) |
| `make listen LIMIT=<unit> SPEAKER=<output>` | Measure how one amp hears speech from a second loudspeaker over its own music, and count wakes; audible, macOS — see [e2e](e2e.md#listening-over-music) |
| `make firmware LIMIT=<unit>` | Flash one amp's microphone array to its pinned firmware; follow it with `make tune` — see [xvf3800](xvf3800.md#firmware) |
| `make update-versions` | Refresh every upstream version pin to the latest; the array's firmware pin is reported, not moved |

The Node controller changes more often than anything else, so
`make deploy-controller` recompiles and bundles the TypeScript, puts the amp
into UPDATING as a provision does, runs the same read-only preflight checks,
copies the bundles, dependencies, and generated `controller.json`, and restarts
`smartamp-controller` back into the app — without touching audio, voice, or boot
configuration, and without pausing the music. Use the full `make provision`
after changing anything else.

Something wrong? [troubleshooting](troubleshooting.md), `sudo smartamp-doctor`
on the Pi for what is there, and `sudo smartamp-selftest` for what works.
