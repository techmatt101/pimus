# Controller playground

A local debug environment for `smartamp-controller`. It runs the real controller
on your own machine with every piece of hardware and every remote service
replaced by a fake, and draws the Stream Deck+ in a browser.

```sh
make dev          # rebuilds and reloads as you edit — the one to use
make playground   # build once and run
```

The page opens at <http://127.0.0.1:8787/>. Stop it with `Ctrl-C`.

Nothing here touches the Pi, and the playground is never deployed: it is its own
app under `tools/playground/`, outside the tree Ansible copies.

The playground stands in for `office-amp`: `tools/playground/src/office.mts`
holds that unit's `room` block and the shared `house` block, copied from
inventory and passed through the controller's own config loader. To see how a
room with fewer devices draws, empty fields there; keep it in step with
`host_vars/office-amp.yml` otherwise.

## What is real and what is fake

Only the outermost boundary is replaced. Everything above it is the controller's
own code, imported straight from `apps/controller/src/`:

| Replaced                   | By                                              | Still real                                                                                                                 |
|----------------------------|-------------------------------------------------|----------------------------------------------------------------------------------------------------------------------------|
| Stream Deck+ over USB HID  | a canvas in the browser                         | the deck loop, reconnects, dispatch queue, paging, tiles and their `mount`/`unmount`, the renderer and the faces it paints |
| LVA peripheral WebSocket   | a loopback WebSocket server                     | `LvaClient`, its reconnect, the action catalog, voice-state handling                                                       |
| Audio manager Unix socket  | a Unix socket server speaking the same protocol | `AudioManagerClient`'s optimistic route cache, its refusal while disconnected, ducking, the voice bus level, the volume mute |
| Network, for the health monitor | a flag that is up, except early in a cold boot | `HealthMonitor`, its `LOST` banners, the status column's fault flash, and the start-up face it settles |
| ReSpeaker XVF3800 USB LEDs | a ring drawn in the browser, one dot per LED    | `ReSpeakerController`'s state-to-face mapping, every animation's own drawing, and write de-duplication                     |
| XVF3800 DSP microphone readouts | a speaker circling the array, talking in phrases | `MicSensor`'s levelling and direction hold, and the ripples `listenWave` paints from them                              |

Two boundaries are not faked at all. Home Assistant is the real one: the
playground runs the controller's own WebSocket client against your instance, so
the keys read your actual lights, radiator, desk and player. It needs
`HOME_ASSISTANT_URL` and a long-lived `HOME_ASSISTANT_TOKEN`, from the shell or
from `tools/playground/.env` (copy `.env.example`; the file is git-ignored), and
exits with that instruction when they are missing.

**That means a key pressed here acts on the real house** — the playlist key
plays music, the desk key moves the desk — unless dry run is on. The `house`
pill in the page header switches it: **dry run** logs every service call and
intent the deck would send (`dry run, not sent: button.press …`) and sends
nothing, while everything the keys read stays live. Start in dry run with
`--dry-run`, or `PLAYGROUND_DRY_RUN=1 make dev`. The switch stays where you
left it across every restart — a rebuild under `make dev`, or a cold boot —
so a playground you put in dry run does not come back acting on the house.

The other is the remote-tile server, real code with no
hardware behind it, so the playground runs it on `ws://127.0.0.1:8470` with the
token `playground`. Point a client at it — for example

```sh
pnpm --filter pimus-remote-demo start -- --url=ws://127.0.0.1:8470 --token=playground
```

— and its keys appear on the REMOTE page of the browser deck, presses and
strip banners included.

The controller configuration is written out and then read back through the real
`loadConfig`, so the playground also exercises the validation that
`controller.json` has to pass on the Pi.

## Try the Pimus Remote companion

```sh
PLAYGROUND_OFFLINE=1 make playground
```

Select **Debug → Use playground** in the [companion](../apps/remote-companion/README.md)
tray menu and open **Remote** at <http://127.0.0.1:8787/>. The companion supplies
faces from its local YAML and plugins. Clicking the fake keys sends presses
back to the companion. The sandbox uses the same tile messages as USB over a
loopback-only WebSocket on port 8471. Offline mode skips Home Assistant even
if credentials are available. Try the [plugin examples](remote-plugins.md#copyable-examples)
to see changing faces, press actions and submenus.
The [Volume Mixer](../plugins/volume-mixer/README.md#try-it-in-playground)
shows seven simulated apps so you can test dial input and switching groups.

## Using it

- **Keys** — click one to press it, or use number keys `1`-`8`. The faces are
  the actual 120×120 faces the renderer painted, pixel for pixel. Folder
  keys open their pages and the top-left key goes back, exactly as on the
  device.
- **Dials** — `◀`/`▶` turn one detent, the knob presses, and scrolling over a
  dial turns it. Shift-click an arrow to flick five detents in one report, the
  way a quick spin of the real knob arrives; a scroll is gathered into one
  report too. Dial 4 is the volume, and turning it changes only the clock
  panel on the right. Clicking the strip presses the dial under that point, or
  acknowledges a notification when one is showing; clicking the panel does
  nothing. The first three dials are whatever the strip shows above them: on
  HOME, dial 1 skips tracks while a track is showing; in a folder they are the
  folder's controls — open `LIGHTS` and turn dials 1 and 2 for brightness and
  colour temperature.
- **The panel** — the browser draws the keys and strip at full brightness by
  default. Turn on **Preview display brightness** in the header to see the
  controller's brightness, standby dimming, and sleep. The deck heading always
  shows the page and panel state (`CLIMATE · panel dim 18%`). Standby starts
  after thirty seconds (`--standby=<seconds>`). The first key press or strip tap
  on a dimmed panel only wakes it, and a dial turn or press wakes it and acts.
- **Deck size** — the `deck` button in the header switches between one deck
  pixel per CSS pixel and one per physical pixel, which on a high-density
  display is life size. Either shrinks to fit a narrow window, where the page
  stacks into one column with the deck pinned to the top.
- **Inject** — pushes a voice event as if Home Assistant had sent it: wake word,
  timer ringing, media playing, mute, or the assistant going offline. Pressing
  the voice key also plays a scripted pipeline (wake → listening → thinking →
  speaking → idle) so ducking, LEDs and key colours move on their own; untick
  **simulate pipeline** to drive every step by hand instead.
- **Fault injection** — unplug the deck, plug it back in, or drop either socket
  to watch the reconnect paths run. An unplug is delivered the way a real one
  is: an error on the open handle plus an empty device list.
- **Cold boot** — starts the controller again as it starts on an amp, where it
  is up long before what it talks to. The network arrives after about four
  seconds (and Home Assistant with it), the audio manager after nine, and the
  voice assistant after fourteen, so the strip's `STARTING UP` face ticks its
  three subsystems off one by one, the keys go from `?`, `OFFLINE` and
  `WAITING` to live readings, and the ring holds its start-up face until the
  assistant connects. The health monitor samples every five seconds during a
  cold boot, as on the Pi, so a subsystem reads as ready a moment after it
  arrives. The page reloads itself onto the new session.
- **Event log** — every command the controller sends, every event it receives,
  and the local decisions in between, colour-coded by module. The same lines go
  to the terminal, so the playground is still useful with the browser closed.
- **Provisioning** — plays `make provision` at the controller. **start update**
  restarts it into its real provisioning mode, as the run's first step does on
  an amp: every key dark, dials and strip inert, the strip saying `UPDATING`,
  the ring blinking amber. **progress** touches the flag the way the playbook
  does before each long stretch; left alone, the run reads as `UPDATE STALLED`
  after 30 seconds here (`--stall=<seconds>`; fifteen minutes on an amp, which
  is what the strip's caption still says). **fail** writes `failed` into the
  flag, as the playbook's rescue does, and **finish** removes it and restarts
  the controller back into the app. The flag is a file of the playground's own
  in the system temp folder, never `/run/smartamp-provisioning`.
- **Notifications** — the buttons hand the strip the same payload a real
  automation's `smartamp_notify` event would.
- **Show an entity as** — draws one entity in a state the house is not in
  (`radiator heating`, `desk moving`, `pc on`), so a key's other faces can be
  looked at without changing the thing itself. It lasts until the real entity
  next reports.
- **Pending** — with dry run on nothing reaches the house, so every prediction
  a key makes draws its turning arc for ten seconds and then rolls back. That
  is the path a dropped command takes on the amp, and the log says when it
  happens.
- **State** — the shared control state, the page and panel, the audio manager's
  sources with their trims and toggles, and whether the music is ducked. The
  same snapshot is served as JSON at `/state` for a script driving the page,
  and every key, dial and button carries a `data-` attribute to find it by.
- **ReSpeaker ring** — every frame the controller writes, streamed as it is
  written rather than sampled with the panel above, with the measured frame rate
  beside it. That is what makes an animation debuggable: a 25-frame-a-second
  face is only worth watching if all 25 arrive. Playing the scripted pipeline
  shows the listening ripples tracking a faked speaker around the array, and the
  speaking pulse riding a synthesised envelope the fake audio manager sends over
  the real socket.

Options: `--port=<n>` to move the web server, `--no-open` to skip launching a
browser, `--dry-run` to start with Home Assistant calls logged rather than sent,
`--standby=<seconds>` for the idle time before the panel dims, `--stall=<seconds>`
for how long an update may go untouched before it reads as stalled. Pass them through pnpm, e.g.
`pnpm --filter pimus-playground start -- --port=9000`.

## Working on the layout

`make dev` is the loop to leave running. It watches the controller and
playground sources, recompiles on save, restarts the playground, and reloads the
open page — so a change to `streamdeck/layout.mts`, a feature module, a tile,
or the action catalog is on screen a second or two after you save, with no click anywhere.
Editing `tools/playground/ui/index.html` reloads the page without a restart. A
mistyped route or volume command still fails to compile, and the error appears
in the same terminal while the last good build keeps running.

`make playground` does the same thing without the watchers: one build, one run.
Reach for it when you want a fixed build rather than a moving one.

Both targets run `tools/playground/src/supervisor.mts`, which runs the session
(`main.mts`, the controller and its fakes, or `provisioning-session.mts`, its
provisioning mode) as a child process and starts another when a rebuild lands,
the cold boot button is pressed, or an update starts or finishes. Nothing in the
controller can be torn down and rebuilt inside one process, so a fresh start is
a fresh process; the supervisor is also what carries dry run across it.

The browser reconnects to the event stream on its own and reloads whenever it
finds a playground that has restarted underneath it, so nothing needs a manual
refresh and no second tab piles up.

Because the playground compiles those sources with the same strict settings as
the controller's own build, it is also a fast check that a refactor did not
break the wiring — but it is **not** covered by `make test`, which never builds
this app. After changing a controller module's shape, run `make dev` (or
`pnpm --filter pimus-playground typecheck`) as well.

Both apps are members of the repository's pnpm workspace, so one `pnpm install`
at the root covers them. The playground loads the controller's own modules, so
it must pin the same `ws`, `usb`, and Stream Deck versions its package.json
declares — `make test` fails if the two drift apart.

## What it cannot tell you

The playground proves control-surface logic, not audio. There is no PipeWire
graph, no XVF3800 firmware, and no real timing: the fake audio manager only
flips booleans, and a "ducked" indicator means the request was made, not that
anything got quieter. Use `make verify` and `smartamp-doctor` for the parts that
only exist on the Pi.
