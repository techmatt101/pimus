# Pimus development guide

Read this whole file before changing anything. It is written for an agent
working without the author present: the rules are the ones the code was built
to, and most of the surprising ones exist because a real amp misbehaved.

## Project purpose

Pimus provisions a fleet of Raspberry Pi audio and voice endpoints built from a
HiFiBerry DAC2 ADC Pro + AAmp60 or a HiFiBerry Amp100, a ReSpeaker XVF3800 or
ReSpeaker Lite microphone array, and optionally an Elgato Stream Deck+. It targets a fresh 64-bit Raspberry Pi OS
Lite installation on a Pi 5, a Pi 4 Model B, or a Pi Zero 2 W (which reaches its
USB devices through a self-powered hub). Three units are configured today:

- `office-amp` — Pi 4 Model B, DAC2 ADC Pro + AAmp60, Stream Deck+, USB sound
  card. The reference build and the only one with a deck or an aux input.
- `bedroom-amp` — Pi Zero 2 W, Amp100, no deck, USB devices on a powered hub,
  and an Inky Impression 7.3" e-paper panel on a header extender, with its BUSY
  line rewired off the Amp100's GPIO17.
- `kitchen-amp` — Pi Zero 2 W, Amp100, no deck, USB devices on a powered hub.

Every unit has a ReSpeaker (the office carries the Lite, the other two the
XVF3800) and runs the voice assistant. A
unit's hardware is its `host_vars` file; nothing in the code branches on which
room it is.

Home Assistant and Music Assistant run on another machine. This repository
must remain a lightweight client: do not add Docker to a Pi, a local HA/music
server, or an OS-image build pipeline unless the user explicitly changes that
scope. The one container is the control computer's toolbox (`tools/toolbox/`):
Ansible and the Linux-only checks run in it on macOS and Windows alike, so a
deploy behaves the same from either. Keep everything else native, and keep the
toolbox to tools; it never runs a service.

## Orientation for agents

**Where to look.** The docs are the explanation; this file is the rules.

| Question | Read |
| --- | --- |
| Which service owns what, how audio and voice flow | `docs/architecture.md` |
| What a setting does, and where it lives | `docs/configuration.md`, then `ansible/inventory/group_vars/all.yml` (every setting is commented there) |
| A key, dial, strip screen, or action | `docs/controls.md`, then `apps/controller/src/actions/catalog.mts`, `streamdeck/layout.mts`, and `streamdeck/features/` |
| The microphone array: capture channels, echo reference, `xvf_host`, tuning, firmware | `docs/xvf3800.md`; `docs/respeaker-lite.md` for the two-mic array |
| The e-paper panel: its webhook, TRMNL HA, the pins it shares with an Amp100 | `docs/epaper.md`, then `docs/hardware.md#e-paper-panel` |
| Boards, power, wiring, what each Pi can do | `docs/hardware.md`, then `ansible/roles/smartamp/vars/boards.yml` |
| A symptom on a live amp | `docs/troubleshooting.md` |
| Proving a live amp works end to end | `docs/e2e.md`, then `tools/e2e/selftest/tiers/` |
| Running the controller here with fake hardware | `docs/playground.md` |
| Module-by-module map of each app | `apps/README.md` |

**Commands that are safe to run here.** `make test` (the full local check),
`make build`, `make playground-check`, `make icons`, `make update-versions`,
`make cad` (rewrites the generated files in one `cad/` case folder; needs uv
and Bambu Studio). None contacts a Pi. The control computer is a Mac or a
Windows PC; run `make` from a POSIX shell (Git Bash on Windows). `make test`
and every Ansible target need Docker Desktop running, because they go through
`tools/toolbox/run.mjs`.

**Commands that touch the real amps.** `make provision`, `make check`,
`make verify`, `make doctor`, `make e2e`, `make tune`, `make listen`,
`make firmware`, `make deploy-controller`, and anything over SSH. They run
against every unit unless `LIMIT` names one (`make tune`, `make listen` and
`make firmware` refuse to run without exactly one). Do not run them unless the
user asks for remote deployment or verification; provisioning can reboot a Pi,
`make e2e` moves levels, plays sound, and with `--restart` or `--reboot`
restarts daemons or the Pi, and `make tune` plays bursts of loud noise over six minutes, stops
the controller and the voice assistant, and reboots the microphone array's
DSP. `make listen` plays music from the amp and speech from a loudspeaker on
this computer for about six minutes (twenty for `--ladder`), and wakes the assistant on purpose.
`make firmware` rewrites the microphone array's firmware, and leaves the
unit's echo-canceller values measured on a firmware it no longer runs until
`make tune` has been run again. Stopping `smartamp-audio-manager` on a Pi
also stops Sendspin and the voice assistant, and they do not come back on their
own.

**Commands that never return.** `make playground` and `make dev` start the fake
amp and run until interrupted. They are not checks; never run them to validate
a change.

**Finishing a change.** Run `make test`; after changing a controller module's
shape also run `make playground-check`. Update the relevant doc in the same
change. Do not commit unless asked; when asked, validate first and describe the
completed outcome concisely.

## Runtime architecture

Keep these boundaries clear:

- `smartamp-controller` is the long-running Node app. It owns Stream Deck input
  and rendering, ReSpeaker LED USB commands, the Linux Voice Assistant peripheral
  WebSocket, and shared control-surface state.
- `smartamp-audio-manager` is a separate long-running Python daemon: the
  mixer. It continuously reconciles the PipeWire graph, default devices, the
  duckable music bus every music source plays into, each source's trim and
  toggle on that bus, and the XVF3800 acoustic-echo-cancellation reference. It
  knows its sources only by name.
- `smartamp-audio-inputs` is a third Python daemon, deployed only on a unit
  with a local input. It brings the aux line-in and the USB gadget's capture
  onto the music bus as tagged client streams, and holds no level of its own.
  Its one word to the manager is a hold on the output while the aux capture
  is opening (see Hardware constraints).
- `smartamp-epaper` is a fourth Python daemon, deployed only on a unit with an
  `epaper_board`. It is the webhook Home Assistant's TRMNL HA add-on posts a
  finished PNG to, and it refreshes the panel with it over SPI. It shares
  nothing with the audio path and renders nothing itself.
- Linux Voice Assistant and Sendspin are external upstream applications
  installed and configured by Ansible; do not duplicate their logic locally.

The Node controller is the single owner of physical control-surface behavior.
Do not reintroduce separate Stream Deck and ReSpeaker controller services.

## Repository layout

Each deployable app owns its source and tests:

```text
apps/
  controller/
    assets/fonts/        The bundled text face, deployed beside the modules
    src/                 TypeScript controller modules (.mts)
      actions/           Action catalog: specs, validation, voice/HA behaviour
      audio/             Audio manager socket, volume, ducking
      home-assistant/    HA WebSocket client, entity cache, entity reading,
                         and the notification queue automations push to
      remote/            The authenticated LAN WebSocket server other
                         computers push REMOTE-page tile faces to
      streamdeck/        The optional deck addon, entered at control-surface.mts:
                         lifecycle, bindings, drawing, and icons; the Tile and
                         Dial interfaces are tile.mts and dial.mts here
        dials/           One Dial class per file (a knob's behaviour + readout)
        features/        One module per HOME feature (its key, folder pages,
                         and status), composed by layout.mts
        screens/         One Screen class per file (a full touch-strip face),
                         and the Screen interface in screen.mts
        tiles/           One Tile class per file (key behaviour + face)
      voice/             LVA WebSocket, ReSpeaker LEDs and DSP readouts
        leds/            One LedAnimation class per file (a ring face)
    test/                A few high-level behaviour tests (.mts); see Validation
    dist/                Build artifact, not tracked: src/ is tsc's module per
                         source, bundle/ is the three modules the Pi is sent
    package.json
    tsconfig.json
  audio-manager/
    src/audio_manager/   The mixer: PipeWire reconciliation daemon, run as a package
      buses/             The named sinks the players play into: the generic
                         PlaybackBus, the duckable music bus, the voice
                         bus, and the meter the ring pulses to
      control/           The Unix socket the controller drives it through:
                         the transport, and the command vocabulary
      echo_reference.py  The far-end reference the microphone array is sent:
                         the output's monitor looped into the array's own
                         playback sink; one of the daemon's two
                         microphone-side jobs
      room_noise.py      The other: how loud the room is, metered from a
                         source it is given by name while the amp is silent,
                         and the boost that earns the voice level
      sources.py         The mixer's channels: the configured source names,
                         and the trim and toggle held on each one's streams
      system/            The command-line boundary: amixer, parec, pw-cli
    test/                Python unit tests
  audio-inputs/
    src/audio_inputs/    The local inputs' daemon: one Input class per kind
      inputs/            under inputs/ (the aux capture, the USB gadget with
                         its host gate and volume agreement), each running a
                         pw-loopback into the music bus tagged with its name
    test/                Python unit tests
  epaper/
    src/epaper/          The e-paper panel's webhook: server.py (POST
                         /display), refresher.py (newest picture wins, a
                         minimum gap), panel.py (the only module that
                         imports Pimoroni's inky or Pillow)
    test/                Python unit tests
libs/                    Code more than one app needs, owned by none of them
  audio-common/
    src/smartamp_audio/  Graph queries, pactl, process and event monitors, the
                         JSON control server, status publication, volume
                         arithmetic; primitives only, never policy
tools/                   Development-only; nothing here runs as a service on
                         a Pi (e2e/selftest is copied there, but only make
                         e2e ever runs it)
  bundle-controller.mjs  The generators make build, make icons, and
  generate-icons.mjs     make update-versions run
  update-versions.mjs
  cad/                   make cad: render.py draws a printed case's pictures
                         from its case.py, plate.py builds and slice-checks
                         its Bambu Studio project
  playground/            Development-only debug environment; never deployed
    src/                 Fake deck, LVA, audio manager, wpctl, LEDs, web server
    ui/                  The browser page the fake deck is drawn on
  remote-demo/           Development-only example client for the controller's
                         remote-tile socket; runs on the control computer
  toolbox/               The control computer's pinned Linux image: Ansible,
                         the Python daemons' tests, shellcheck. run.mjs builds
                         it on demand and is the only way the Makefile and
                         the e2e tools reach Ansible, on macOS and Windows
  e2e/                   make e2e, in two halves: src/e2e.mjs runs here and
                         makes the checks only this computer can (USB audio,
                         a Home Assistant event, the satellite, Sendspin);
                         src/tune.mjs is make tune and src/listen.mjs make
                         listen; all three share src/fleet.mjs
    selftest/            the Pi half, smartamp-selftest, deployed by Ansible
      tiers/             and run over SSH: one module per tier, in order;
                         observe.py is what the dev half asks the amp to
                         watch for; tune.py is the echo-canceller
                         measurement and listen.py the speech-over-music
                         one, both on analysis.py. test/ holds its hardware-
                         free unit tests, run on .venv (requirements.txt)
ansible/
  inventory/
    hosts.yml            The units, one entry per amp
    group_vars/all.yml   Settings shared by every amp
    host_vars/           One file per unit: only what makes it that unit
  playbooks/             Provisioning and verification entry points
  roles/smartamp/        Tasks, handlers, and generated templates
docs/                    Architecture, configuration, controls, hardware,
                         xvf3800, respeaker-lite, epaper, playground, setup,
                         troubleshooting
```

Do not create a generic top-level `src/` or `tests/` directory. Put code and
tests inside the app that owns them.

## Sources of truth

- User configuration lives in `ansible/inventory/group_vars/all.yml`, which
  holds the conservative shared answer, and `ansible/inventory/host_vars/`,
  where each unit declares what makes it that unit — its HiFiBerry board, its
  microphone array, whether a deck is attached, its names, its power flags,
  the Home Assistant entities in its room (`room`). No amp is the base build,
  so `hifiberry_board`, `respeaker_board`, and `streamdeck_enabled` have no
  value in `all.yml`: every unit names all three and preflight refuses one
  that does not. Do not give any of them a default, and do not add a default
  that assumes one board, array, or deck; a setting that follows from the
  choice reads the unit's `boards.yml` row, as `respeaker_led_enabled` does,
  or is keyed by it, as `respeaker_firmware_versions` is. Do
  not copy a whole settings
  file per unit, and do not push a room's specifics into `all.yml`. A setting
  every amp shares gets a default and a comment in `all.yml`; a unit that
  cannot honour it fails preflight by name.
- Runtime JSON and systemd units are generated from
  `ansible/roles/smartamp/templates/`; do not rely on hand-edited target files.
- Every upstream is pinned: release versions in the inventory
  (`voice_assistant_version`, `sendspin_version`, `epaper_inky_version`,
  `epaper_gpiodevice_version`), and a commit plus per-file
  checksums for `xvf_host` (no upstream releases exist), generated into
  `ansible/roles/smartamp/vars/main.yml`. `make update-versions` refreshes
  them all and is the only way the generated vars file is written; never
  hand-edit it, and never point a download at a moving branch.
- Device firmware is pinned too, and provisioning never changes it. The
  microphone array's is `respeaker_firmware_version`, whose images
  `make update-versions` checksums into the generated vars file, by array,
  without ever moving the version: the echo canceller's measured set belongs
  to the firmware it was measured on, so the pin moves by hand, one unit's
  `host_vars` first, with `make firmware LIMIT=<unit>` and then, on an
  XVF3800, `make tune LIMIT=<unit>`. The two arrays share no versions, so
  `all.yml` pins one per array in `respeaker_firmware_versions` and a unit's
  `respeaker_firmware_version` is its own array's entry unless its `host_vars`
  goes first; preflight refuses a pin with no checksummed image. Both arrays' versions are read from the USB descriptor
  (`files/scripts/usb-firmware-version.sh`), never through `xvf_host`, so one
  reader serves both. The Stream Deck's is `streamdeck_firmware_version`,
  a record only, since nothing but Elgato's app can flash a deck. The end of a
  provision (`tasks/firmware.yml`) and `smartamp-doctor` warn when a device
  reports something else; neither fails, and neither flashes. Do not fold the
  flash (`tasks/flash_respeaker.yml`) into provisioning.
- Node apps are a pnpm workspace (`pnpm-workspace.yaml`, root `pnpm-lock.yaml`)
  on the control computer only. Every controller dependency is pinned to an
  exact version in `apps/controller/package.json`, because that file is the only
  manifest the Pi receives and it installs with plain `npm install`.
  `tools/playground` must pin the identical versions; `make test` enforces it.
- Service relationships are documented in `docs/architecture.md`.
- A unit's hostname is its inventory name, set on the Pi by Ansible from
  `smartamp_hostname`; adding a host to `hosts.yml` is what names it.
- Secrets are never in this repository: the Home Assistant, remote-tile, and
  e-paper tokens live only in `/etc/smartamp/secrets.env` on each Pi.

When adding a setting, update the inventory defaults, generated template,
runtime validation, and relevant documentation together.

## Implementation conventions

### Pimus Remote plugin boundary

The Remote companion is a plugin host. Keep plugin behavior in `plugins/<name>/`
and reusable host capabilities in `libs/remote-plugin` and the companion.

- The companion owns plugin loading and disposal, profiles, USB transport,
  rendering, native tray menus, and generic desktop capabilities. Its app code
  must be independent of which plugins are installed.
- Do not add plugin names, routes, service URLs, protocol clients, credentials,
  settings keys, tray labels, pairing flows, or data models to the companion
  or the SDK. Put them in the plugin. Keep any native helper beside its plugin
  and use the generic plugin-tool interface to invoke it. Migrate existing
  service-specific bridges before extending their behavior.
- Plugins declare their own settings submenu and callbacks through
  `pluginSettings()`. The tray renders those declarations and routes menu
  selections to the active plugin. Namespaced settings and credentials use
  the same generic API. Related tiles can explicitly share a settings scope
  and client. The host must clean up menus and resources on profile reload.
- Plugin bundles are data discovered by the loader. Choose which defaults
  ship in the plugins workspace. Never import a tile into the companion entry
  point or register one by name in Rust or TypeScript host code.

### Node controller

**Style and language**

- Controller code is essentially comment-free: a comment is treated as a sign
  the code should be refactored to read on its own. The only comments that stay
  are short notes on genuine quirks — hardware behaviour (the strip only
  reports a tap on finger-lift, the deck retains its last image), external
  systems (Home Assistant and Music Assistant reporting habits, LVA and XMOS
  firmware protocol details), and non-obvious correctness constraints
  (`snapshot()` must copy, effect written last). Do not add narration, module
  header essays, or JSDoc that restates a name or type; when tempted to
  explain code with a comment, rename or extract instead. The Python audio
  manager and Ansible keep their explanatory comments — that side is
  magic-heavy and harder to make self-describing.
- Write ESM `.mts` modules compiled to `.mjs` output that runs on Node
  `>=26`. Do not use language or library features newer than the `ES2022`
  target; the Pi runs NodeSource's Node 26 LTS `nodejs` package, installed by
  Ansible (Debian's own package is too old for the native JPEG encoder), and
  `@types/node` follows that same major so the type check knows the Pi's API.
- Type checking is strict, including `noUncheckedIndexedAccess`. Prefer
  narrowing and explicit guards over `any` or non-null assertions.
- Declare shared configuration, voice-event, and device shapes in `types.mts`.
  Its configuration types mirror `controller.json.j2`; change both together.
- Depend on the narrow interfaces in `types.mts` (`LvaSender`, `LedDevice`,
  `UsbControlDevice`) rather than concrete classes, so modules stay free of
  circular imports and tests can inject plain objects.
- Keep `index.mts` as composition/root wiring; put device or domain logic in a
  focused module. Group modules by the boundary they own: `actions/`,
  `audio/`, `home-assistant/`, `remote/`, `streamdeck/`, and `voice/`, with
  `index.mts`, `config.mts`, `state.mts`, and `types.mts` at the root.
- Keep shared display/voice state in `state.mts`; the `ControlModel` there is
  the change-notification surface — mutate state, then `notify()`.
- Treat USB and WebSocket disconnects as normal. Log, retain useful state, and
  reconnect without terminating the daemon.
- Keep hardware access injectable so tests run without a Stream Deck or
  ReSpeaker attached.
- A class that logs takes one `logger?: Logger` option (`log.mts`) defaulting
  to `logger('<component>')`, so every line carries its component and obeys
  `SMARTAMP_LOG_LEVEL`; do not default to `console` or keep a second
  module-level logger beside the injected one.

**The deck is an addon, and the bundle enforces it**

- `streamdeck/control-surface.mts` is the subsystem's one entry point —
  layout, renderer, deck loop, panel sleep, power button, sleeping USB power,
  and the remote-tile listener — and `index.mts` reaches it through a dynamic
  import taken only when `streamdeck.enabled` is on. Nothing else may import
  `streamdeck/` or `remote/`, because those two directories are the only ones
  allowed to touch the manifest's `optionalDependencies` (`@napi-rs/canvas`,
  `@elgato-stream-deck/node`, `@julusian/jpeg-turbo`): a deck-less Pi is sent
  neither those modules nor those packages, so a static import anywhere else
  would crash a working deployment at startup. That dynamic import is also the
  bundler's split point, and `tools/bundle-controller.mjs` fails the build if a
  module from either directory — or one of those three packages — reaches the
  core bundle, so breaking the rule stops `make build` rather than a Pi.
  Anything the surface needs from the rest of the controller arrives through
  `ControlSurfaceServices`; do not reach back the other way.

**Home Assistant**

- Home Assistant is reached over its WebSocket API with a long-lived token
  (`home-assistant/client.mts`). Tiles depend on the `HomeAssistantService`
  interface, never the client, and a deployment with no URL configured gets
  `createOfflineHomeAssistant()` so the layout never branches on whether the
  integration exists. A key that reads Home Assistant must draw three states —
  on, off, and unknown — so an unreachable instance never looks like a device
  that is simply switched off. Entity ids are inventory, not code: a unit's
  `room` block in its host_vars lists what its room has, and `house` in
  `all.yml` the entities every deck shares (the speaker group, the weather, the
  playlists). Both reach the controller through `controller.json`, are checked
  by preflight and narrowed by `config.mts`, and mirror `RoomConfig` and
  `HouseConfig` in `types.mts`. The layout builds a feature only when the room
  lists it; one it does not is a blank key on `HOME` in its usual position, and
  its folder does not exist. Never name a room's entity in `layout.mts` or a
  feature module, and
  never branch on which unit is running: what differs is the room block.
- Secrets are never stored in this repository and never templated. The Home
  Assistant and remote-tile tokens (and the e-paper webhook's, which
  `smartamp-epaper` loads the same way) are hand-written on the Pi in
  `/etc/smartamp/secrets.env`, which the controller's systemd unit loads into
  its environment and `config.mts` folds into the parsed configuration; a
  feature that is switched on but has no token fails preflight with the key
  named. Do not add a token to inventory, `controller.json.j2`, or an Ansible
  Vault file.
- Home Assistant automations push a message to the strip by firing the
  `smartamp_notify` event (`home-assistant/notifications.mts`), read over the
  existing WebSocket. Notifications are moments, not states: do not give one a
  helper entity, and do not add an inbound HTTP listener to the Pi for them.
  The e-paper webhook (`apps/epaper`) is the Pi's one inbound HTTP listener,
  and it takes pictures only; do not route notifications or commands through
  it.

**Actions, tiles, dials, screens**

- `actions/catalog.mts` is the single source of truth for the control surface.
  Declare a new action there (a voice action's `run` behaviour lives in its
  catalog entry; a Home Assistant or panel action is the function that runs
  it), add it to `docs/controls.md`, then bind it in the feature module under
  `streamdeck/features/` that owns its key. A default `ActionTile`'s colour and
  label feedback belongs in the catalog's `indicator` (a voice action's, or
  `routeIndicator`), which the binding carries to the key, not in the renderer.
- Each Stream Deck key is a `Tile` — an interface in `streamdeck/tile.mts`,
  with one implementing class per file in `streamdeck/tiles/`. A tile owns what
  pressing it does and how it renders its own face; the layout factory
  (`ControllerServices`, `streamdeck/layout.mts`) injects each tile only the
  domain services it uses — the `ControlModel`, the `HomeAssistantService`, the
  `LvaSender`, the `AudioControls`, or the `clock` — not one bag of every
  service, and there is no central action dispatcher. A key that runs a command
  builds it from the matching binding builder in `streamdeck/bindings.mts`
  (`haBinding`, `playerBinding`, `voiceBinding`, `volumeBinding`,
  `routeBinding`, `panelBinding`), each closed over just that one service: a
  `Binding` is what a press runs, plus the indicator its key lights up with.
  Use `ActionTile` with a `Binding` for a fixed
  key; write a new `Tile` class (as `VoiceTile` does for the assistant) when a key
  needs behaviour or stateful rendering — icons, styling, animation — the
  catalog indicator cannot express. Never push per-key rendering back into the
  renderer.
- A tile that reacts to changes or animates uses the lifecycle: `mount(host)`
  when it becomes visible on an attached deck, `unmount()` when hidden. While
  mounted it may hold state, subscribe to the `ControlModel` (`state.mts`), and
  repaint just its key via `host.invalidate()`. `draw` takes only the surface
  and a `deltaTime` to accumulate into its own phase: a tile reads the live
  state it paints from directly (its injected services, or the `ControlModel` it
  holds), never a passed-in context. A tile that needs true wall-clock time (the
  time of day, a countdown to an instant) reads the injected `clock` service so a
  test can pin it. Drop every subscription in `unmount`.
- No face runs a timer. The renderer keeps the one frame clock
  (`streamdeck/frames.mts`) and asks each tile, and the strip, after every draw
  what it needs next: `animationMilliseconds()` while it is moving — one of the
  two shared rates in `FRAMES`, `motion` for what travels and `pulse` for what
  fades in place — and `tickMilliseconds()` for when what it says goes out of
  date (the minute, a countdown's next second). Animation is asked for only on
  a lit panel; ticks survive dimming; a dark panel has neither. Do not add a
  `setInterval` to a tile, dial, or screen, and do not invent a third rate:
  frames on the shared grid are painted in one pass, which is what keeps a
  spinner on a key and a scroll on the strip in step.
- Each dial is a `Dial` — an interface in `streamdeck/dial.mts`, with one
  implementing class per file in `streamdeck/dials/`, exactly as tiles are
  arranged. A dial owns what turning and pressing it does — `left`, `right`, and
  `press` are plain functions, a catalogued command's being its binding's
  `run` — and what it reads out; `detail()` is required, so no code outside a dial ever infers a readout
  from what the dial happens to be bound to. Dials do not paint: the stage's
  three are drawn by `screens/controls-screen.mts` (or the resting face that
  supplies them), and the volume dial by the clock panel.
- The first three dials are `StageDial`s (`dials/stage-dial.mts`) and are
  exactly what the stage shows above them: each asks
  `TouchStrip.controlAt(index)`, which answers from the open folder's
  `controls` (`grid.mts`) when the stage shows them, or otherwise the resting
  face's `controls()` (the now-playing face gives `MediaDial`). The fourth is the
  fixed `VolumeDial`. There is no arming: a key never borrows a dial, and a
  control a key used to arm is a dial in a folder or a key of its own. A
  control is any `Dial` — a `LevelDial`, a
  `DurationDial`, or for a Home Assistant entity the one `entityDial`
  (`dials/entity-dial.mts`) builds from the entity's own domain, exactly as
  `EntityToggleTile` derives its toggle service. Add a domain by adding a row
  to `DIAL_DOMAINS` — do not give a device its own dial. A folder's controls
  keep their entities subscribed through `attach(changed)`, since nothing else
  on the page may be watching them, and `changed` repaints the strip; one
  that follows the clock instead answers `tickMilliseconds()`, as `TimerDial`
  does.
- The touch strip is a 600x100 stage and a fixed 200x100 panel, not four dial
  labels. The panel (`screens/clock-panel.mts`) always shows the time, the
  status column, and the volume bar, belongs to the volume dial, and ignores
  taps. `TouchStrip` (`streamdeck/strip.mts`) owns which `Screen`
  (`streamdeck/screens/`, one class per file, interface in `screens/screen.mts`)
  the stage shows: a live notification, then an alert (a ringing timer, then
  an announcement, then a camera's still), then the resting face (the track or the weather) — inside a
  folder replaced by `ControlsScreen`, which draws each of the folder's
  controls over its dial, unless the resting face already puts every one of
  them over the same dial (a folder with none, or `MUSIC` while a track shows).
  While a timer exists the panel shows its countdown in place of the date. A screen paints its whole surface (the
  stage, or the full strip in provisioning mode) and may use the same
  `mount`/`unmount` lifecycle a tile does, and answers the same
  `animationMilliseconds()` and `tickMilliseconds()`; keep strip rendering
  there rather than in the renderer, exactly as for keys.
- The Stream Deck layout is compiled in at `streamdeck/layout.mts` as
  `createLayout(services)`, not in inventory; only the entities it binds come
  from the room. Each `HOME` feature is a function in its own module under
  `streamdeck/features/`, taking only the services it uses and returning its
  key and its folder pages, or `null` when the room lacks it; the helpers they
  share (`key`, `folder`, `back`, `row`, `PageName`) are `features/feature.mts`,
  and `layout.mts` only composes them. The panel's sleep timings and brightness
  curve are `streamdeck/panel-policy.mts`, the defaults of the classes that use
  them. Each page is a fixed named
  `PageGrid` (`streamdeck/grid.mts`) of tiles, and pages are folders: `HOME`
  holds `StatusTile`s given a `page`, which open it by name through `TileHost.openPage`,
  and each folder's first key is a `BackTile`. There is no page scrolling and
  no history stack. The grid geometry,
  physical-key mapping, and dial shape live in `grid.mts`. Only the
  `streamdeck_enabled` deployment flag lives in Ansible.

**Drawing**

- Tiles and screens paint onto a `Surface` (`streamdeck/surface.mts`), a
  lightweight holder for a Skia canvas (`@napi-rs/canvas`) and its 2D context.
  The helpers for the things every face repeats — `drawText`, `drawIcon`,
  `drawBar`, `verticalGradient`, `drawClipped` — are free functions in that
  module taking the surface first (`drawText(surface, …)`), so the class stays
  minimal; only `reset`,
  `fill`, and `snapshot` live on it. `surface.ctx` is the real 2D context: reach
  for it directly rather than adding a helper for a one-off path, gradient, or
  clip. A face is RGBA and `snapshot()` must copy, because the canvas is reused
  for the next key. Colour arithmetic (`lighten`, `shade`, `withAlpha`,
  `kelvinColor`) is `streamdeck/color.mts`; a face that shows an icon, a reading,
  and a caption draws it with `drawReadingFace` in `tile.mts`.
- Icons are Hugeicons SVGs generated into `streamdeck/icon-set.mts` by
  `make icons` and committed. The artwork comes from `@hugeicons/core-free-icons`,
  a devDependency of the workspace root only: never add an icon package as a
  controller dependency, so the Pi keeps receiving none. Never hand-edit the
  generated module; add a line to `tools/generate-icons.mjs` and regenerate.
  Icon artwork strokes in `currentColor`, so a tile tints per state rather than
  getting its own glyph. The few the free set lacks (the open and closed
  blinds) are drawn in its 24-unit, 1.5-stroke style in that script's `DRAWN`
  map, never in the generated module.
- Text is drawn in the font bundled at `apps/controller/assets/`, registered
  explicitly at startup. Pi OS Lite has almost no fonts, so never rely on a
  system face; `make build` copies `assets/` into `dist/` and Ansible deploys it
  beside the modules, which is what keeps the relative path valid on the Pi.
  `surface.mts` resolves that path two directories up from its own module, so the
  depth it is deployed at is load-bearing: registering a font that is not there
  raises nothing and the deck simply draws blank labels. The bundler asserts the
  module lands in the deck bundle, and `make test` asserts the family registered.

**ReSpeaker ring and DSP**

- Keep `voice/xvf3800-device.mts` and `voice/lite-device.mts` limited to
  their array's vendor protocol, and `voice/usb-control.mts` to the USB
  transport the two share; `voice/array-device.mts` chooses between them
  from `respeaker.array` in `controller.json`, and nothing else branches on
  the array. Which face a voice state should show belongs in
  `voice/respeaker.mts`. The state-to-face map itself is compiled in at
  `voice/led-states.mts`, exactly as the deck layout is; only the
  `respeaker_led_enabled` flag and `respeaker_led_brightness` live in
  inventory. Do not reintroduce LED styling as deployed configuration.
- Each ring face is an `LedAnimation` — an interface in
  `voice/leds/animation.mts`, with one implementing class per file in
  `voice/leds/`, exactly as tiles and dials are arranged. A face draws itself:
  `ring(nowMs, signals)` answers with the colour of every LED, derived from the
  clock and the live levels rather than retained state, so a missed tick cannot
  drift an animation and a test can pin the clock. It declares `framePeriodMs`
  when it needs redrawing and `demand` when it paints from live audio, which is
  what keeps the microphone array unread and the voice bus unmetered for a face
  that is not showing. Do not add a description-of-a-face layer between the
  class and the frame; a new effect is a new class and a line in the state map.
  A face shown for a moment rather than for a state — the green blip that signs
  off a finished conversation — is still a class in `voice/leds/`, but is built
  with the instant it began by a factory beside the map (`conversationEndedFace`)
  and shown by `respeaker.mts` over whatever state is current. Keep its colour
  there with the rest; a moment is not an occasion to style a face elsewhere.
- The controller draws every face itself and asks the firmware only for `Ring`
  and `Off`. Do not reintroduce the firmware's breath, rainbow, solid, or
  direction-of-arrival effects: they cannot be driven from live audio, and they
  would put a second way of saying what the ring looks like beside the frames.
- Preserve the XVF3800 vendor-control protocol and the `2886:001a` device match
  when changing LED behavior. `types.mts` and `xvf3800-device.mts` record the
  device's full effect and command set even though only part of it is driven.
  Every transfer to the device goes through one queue: a read answers over two
  exchanges and a frame written between them comes back as the read's payload.

### Python apps

- The audio manager is a mixer and nothing more. It is configured with a list
  of source names (`sources` in `audio.json`, rendered from inventory) and
  holds each one's trim and, for a switchable source, its on/off on whatever
  streams play into the music bus under that name: a stream belongs to the
  source its `smartamp.source` property names, and an untagged one to
  `default_source` (Sendspin). It knows no card, gadget, or capture node, and
  must not learn one: a source that needs a device is an `Input` class in
  `apps/audio-inputs`, which runs a `pw-loopback` into the bus born at volume
  zero and tagged with the source's name, and owns no trim and no toggle. A
  player that is a program of its own is an Ansible unit pointed at the bus
  and a name in `audio.json`; Sendspin is the untagged `default_source`, and
  a second such player tags its streams from its unit's environment. It needs
  no Python at all. Adding a source must never mean teaching the manager where
  the stream comes from. Voice-event policy stays in the Node controller.
- Prefer the Python standard library unless a dependency has a clear runtime
  benefit and is provisioned explicitly by Ansible.
- The audio manager is the `audio_manager` package, run as `python3 -m
  audio_manager` with its parent directory on `PYTHONPATH`; the inputs app is
  the `audio_inputs` package beside it, run the same way, and both import the
  shared `smartamp_audio` primitives from `libs/audio-common`. The e-paper
  webhook is the `epaper` package, run the same way from its own virtual
  environment (`epaper-venv`, which sees apt's packages); it imports only
  `smartamp_audio.status`. `panel.py` is the only module that touches
  Pimoroni's `inky` or Pillow, both imported by name at run time behind the
  `Panel` protocol, so the type check and the tests need neither. The request
  path reads a PNG's size from its header (`png.py`) and never decodes one. The self-test
  (`tools/e2e/selftest`) is the `selftest` package deployed the same way but
  kept under `tools/`, because it is a test the control computer runs on
  demand as `smartamp-selftest`, not an app of the Pi's; it runs as root and
  re-runs everything that touches PipeWire as the service account through one
  seam, `runtime.py`. A new tier is a module in `tiers/` and a line in its
  list; it must snapshot and restore any level it moves, and skip itself by
  name on a unit without the feature. `tune` is a subcommand, not a tier: it
  writes the array's registers and recommends inventory values rather than
  passing or failing. `listen` is another: it measures speech from a second
  loudspeaker over the amp's music, to a plan the control computer writes,
  and touches only the array's unused left mux channel, and, when the plan
  asks, the reference sink's node mute, which it gives back and checks. It
  warms a cold echo path up before a scene over music and marks a scene it
  was told to record cold; keep both, because a scene taken in the first
  minute of playing measures the start-up and not the amp. It follows the
  assistant's own log (`voice_log.py`) to start scenes idle, to say the words
  after a wake only once the microphone is open, and to count a phrase said
  into a running conversation as busy; do not go back to timing the
  follow-up into the track, which was wrong at each of two fixed gaps. The two are the only
  parts that need numpy (`analysis.py`, pure functions of recordings, the
  tuning half translated from the October 2026 campaign). Import them only
  on their own paths, so the tiers never need numpy. `daemon.py`
  owns the reconcile order and nothing else; each concern it drives (a bus,
  the source mixer, the AEC reference, the control socket) lives in its own
  module and holds its own state. Reach the outside world through the shared
  `process.run`, `pactl`, and `monitors` line readers and the manager's own
  `system/` subpackage (`amixer`, `parec`, `pw_cli`), and read the graph through the
  cached `Graph`, so tests patch one seam. Every external binary the
  daemon runs is spawned from there and nothing in it imports the package above
  it; a module that decides policy does not belong in it. A caller passes what
  the command should say (the capture's rate, the device to meter) and keeps the
  argv itself out of its own file. Anything that mutates the graph goes through
  `ModuleRegistry`, which invalidates that cache. Adding a module or a
  subpackage means adding it to the deployed list in
  `roles/smartamp/tasks/audio.yml` automatically — it globs `*.py` beneath the
  package root and deploys each one at its relative path — but a new top-level
  package would need its own task.
- The daemon names no product. A player is whichever client its systemd unit
  points at a bus in `buses/` (Sendspin by `PULSE_SINK`, the voice assistant by
  mpv's output device), so swapping one is an Ansible change and nothing here;
  the source names it mixes under come from inventory through `audio.json`.
  The daemon knows no microphone either. What the assistant records is
  PipeWire's own configuration, templated by Ansible: a WirePlumber rule
  (`templates/wireplumber/60-smartamp-voice-input.conf.j2`) renames the
  array's capture node to `smartamp_voice_input` and starts its card on its
  full-duplex profile, and a loopback drop-in
  (`templates/pipewire/60-smartamp-voice-capture.conf.j2`) lifts the ASR
  channel out of that node into the mono `smartamp_voice_capture` source,
  which outranks every other source for the default the assistant resolves.
  The daemon has two microphone-side jobs and no more. One is
  `echo_reference.py`: the output's monitor looped into whichever sink the
  `echo_reference` section of `audio.json` matches, pinned at unity, released
  with the other idle bridges. The other is `room_noise.py`, on a unit with
  `smartamp_voice_noise_boost_enabled`: a meter on the source the
  `room_noise` section names, reduced to one level, which adds a share of the
  voice level to the voice bridge and touches nothing else. It is a reader of
  a name, as the voice meter is of the voice bus's monitor: it builds no
  capture path, picks no channel, and learns no device. Keep its two guards,
  because each is what stops the amp hearing itself and turning itself up:
  blocks count only while nothing plays and no lease is held (and the newest
  are held back, since a stream is on the graph before a pass lists it), and
  the boost does not move while anything plays. Keep the boost off the voice
  level too: `voice_bus.volume` is what is saved and what every surface
  shows, and the boost is a gain on the bridge beside it, as the duck is. It
  is only a level on a capture with a fixed gain, which is the array's
  `fixed_gain_capture` in `boards.yml`; do not turn it on for an array that
  levels its own output. Do not put capture back in the daemon: a channel, a
  default source, or a card profile is a line in those templates, and both
  arrays differ only in the `boards.yml` row inventory fills them from. The status file's
  `aec_reference` key is read by the doctor and keeps its name; the capture
  side is read from PipeWire's source list by `wait-audio-ready.sh` and the
  doctor, never from the status file.
- A bus bridge's level is two PipeWire properties multiplied together: the
  per-channel volume `pactl` reads and writes, which is the level the manager
  holds, and a master volume only `pw-cli` can reach, which rests at 1. A
  level move while the bridge may be playing goes through `glide.py`, which
  swaps the pair and ramps the master back to 1 so the move is not a step.
  Its docstring is the measured behaviour of PipeWire 1.4.2 and each rule in
  it is a failure that was recorded: a write to the master during a ramp is
  lost and misreported, a ramp given as a time does nothing, the master is
  clamped at 10. Do not leave a ramp running that ends anywhere but 1, do not
  write the master from anywhere else, and re-measure before changing the
  ramp on another PipeWire version (a tone through two null sinks, recorded
  from the second's monitor, never reaches the speakers).

### Ansible

- Tasks must be idempotent and feature flags must be reversible. Disabling a
  feature should stop stale services and remove configuration that would remain
  active or misleading.
- Use handlers to coalesce service restarts and daemon reloads.
- A shell script that only substitutes scalar values is a plain file in
  `roles/smartamp/files/scripts/`, deployed with `copy`, and its values are
  injected through its systemd unit's `Environment=` lines (quote any value
  with spaces). This keeps the script lintable: `make test` runs `shellcheck`
  over that folder. Reserve `.sh.j2` templates for scripts whose structure is
  genuinely conditional (loops, `{% if %}`), such as `smartamp-doctor.sh.j2`.
  When a value moves into a unit's `Environment=`, make sure that unit's task
  notifies whatever a change to the value requires (a reboot for the USB
  gadget, a service restart for HiFiBerry).
- `smartamp-doctor` fails only for what is absent or broken now. What it reads
  from history — the WiFi link and the access point's drops
  (`files/scripts/doctor-network.sh`), and the journal since boot
  (`files/scripts/doctor-logs.sh`) — is a warning at worst, each with when it
  last happened. A fault found on a live amp becomes a signature in
  `doctor-logs.sh` with its section in `docs/troubleshooting.md`; a line every
  healthy amp logs goes in that script's benign list with the reason beside
  it. The template passes those scripts what differs by unit as environment,
  and they branch on nothing else.
- Run long-lived processes as the restricted `smartamp` service account, not
  root. Grant hardware access through narrow group/udev permissions.
- Every package entry and non-obvious task needs a nearby comment explaining
  what it provides and why this project needs it.
- The Pi has npm and no pnpm; do not add one. Deploy the controller under
  `/opt/smartamp/controller` and install its exact pins with
  `npm install --omit=dev --omit=peer`, plus `--omit=optional` when
  `streamdeck_enabled` is off. That choice is recorded beside the manifest,
  because `npm ls` cannot see packages it was told to ignore and turning the
  deck off would otherwise never prune them.
- Deploy the bundled `controller/dist/bundle/` output, never the `.mts` sources
  and never the per-file `dist/src/` tree. `make build` compiles with `tsc` on
  the control computer and then rolls that output up with
  `tools/bundle-controller.mjs` into one module per deployment boundary —
  `index.mjs`, the `streamdeck/control-surface.mjs` addon, and the hashed
  `shared-*.mjs` chunk both import — each with a source map beside it. Copying
  75 modules one at a time was most of what a controller deploy spent its time
  on. Preserve the two-level layout on the Pi: the import specifiers between the
  bundles and the addon's font path both depend on it. The Pi gets no TypeScript
  toolchain, and provisioning fails with an instruction if the output is missing.
  A unit with no deck is sent neither the addon nor the bundled font, and the
  obsolete-module pass takes both off a Pi whose flag has just been turned off,
  along with the empty directories they leave behind. `dist/src/` stays the
  unbundled reference — the tests run against it, and it is what a bundled stack
  trace maps back to.

## Validation

Run the complete local check before considering a code or provisioning change
finished:

```sh
make test
```

This runs natively except for the Python tests, shellcheck, and the Ansible
syntax check, which run in the toolbox image. It compiles Python and type-checks the audio manager, the inputs app, and
the self-test with pyright in strict mode, type-checks and compiles the
TypeScript controller, bundles it, runs Python and Node tests, checks the
bundles, and performs an Ansible syntax check without contacting the Pi. A type error in either language fails the run
before any test does, and so does a bundle that crossed a deployment boundary.
The audio manager's source and tests are both held to strict pyright
(`apps/audio-manager/pyrightconfig.json`, checked against Bookworm's Python
3.11): a JSON value is narrowed at the boundary that parses it (`pactl.py`,
`config.py`, the helpers in `graph.py`), so a reader never walks an untyped
dict; the `Node` alias stays `dict[str, Any]` deliberately, because pactl's
listings have no fixed shape. Pyright is a pinned devDependency of the
workspace root, so `pnpm install` is what provides it. The self-test is
checked against its own interpreter, `tools/e2e/.venv`, which `make install`
or `make test` builds from `tools/e2e/requirements.txt` (numpy, pinned), and
against the Pi's Python 3.13, which numpy 2's stubs need; its numpy tests
skip themselves on an interpreter without it.

The tests import the `dist/src` modules; the Pi runs the bundles, so those are
checked as their own artifact. The entry is only parsed — importing it would
read `/etc/smartamp/controller.json` and start the daemon — while the deck
bundle is imported outright and its font family asserted. That check is the one
part of `make test` needing the deck's optional packages installed here.

For controller dependency changes, pin the exact version in both
`apps/controller/package.json` and `tools/playground/package.json`, then run the
commands below. A package only `streamdeck/` or `remote/` imports belongs in the
controller's `optionalDependencies`; the playground always draws, so it pins
every one of them as a plain dependency and `make test` compares both maps
against it.

```sh
pnpm install                   # refresh the workspace lockfile
make test
pnpm --filter pimus-controller audit --prod
```

The Pi resolves those pins itself with `npm install --omit=dev --omit=peer`, so
transitive versions there are not fixed by the workspace lockfile. Keep the
direct pins exact, and prefer dependencies with shallow trees.

`usb` stays on its 2.x line, which is still maintained, although `pnpm
outdated` offers 3.x: 3.0 is a rewrite (`node-usb-rs`) that keeps only the
WebUSB API, and `voice/xvf3800-device.mts` uses the legacy one
(`findByIds`, vendor control transfers). Moving is a port of that transport,
checked on a unit with an XVF3800 attached, not a version bump.

Keep tests deterministic and hardware-free. Use injected fake USB, HID,
WebSocket, process, and filesystem boundaries where needed.

The controller test suite is deliberately small (a stance the user may revisit
later): a few high-level behaviour tests covering how the amp, voice pipeline,
and speaker work — ducking, the audio-manager socket, volume, shared voice/media
state, the LVA connection, and voice-state LED behaviour. This is not a
production app, so do not add fine-grained unit tests around Stream Deck display
logic (tiles, dials, screens, rendering, layout) or other presentation code;
the strict type check is the guard there. When touching core audio or voice
behaviour, extend the existing high-level tests rather than adding new
narrowly-scoped ones.

`tools/playground` is deliberately outside `make test`, which never installs it.
It compiles `apps/controller/src` with the controller's own strict settings, so
after changing a controller module's shape also run:

```sh
make playground-check
```

Add fakes there rather than changing controller code to accommodate the
playground; it may only replace boundaries the controller already injects.

`make playground` and `make dev` are not checks: they start the fake amp and
run until interrupted. Never run either to validate a change — they never
return.

Commands such as `make provision`, `make check`, `make verify`, `make doctor`,
`make e2e`, and `make tune` contact or change the real Pis, and run against every unit in
the inventory unless `LIMIT` names one (`make provision LIMIT=kitchen-amp`). Do
not run them unless the user asks for remote deployment/verification and the
targets are expected to be reachable. Provisioning can reboot a Pi when boot
overlays change. `make e2e` is the hardware check (`docs/e2e.md`): it moves
levels and plays sound on the amp, so it is run when the user asks for it,
never to validate a local change. `make tune LIMIT=<unit>` is the same for the
echo canceller's measurement, and louder; `make listen LIMIT=<unit>` is the
same for speech over music, and needs a second loudspeaker on this computer
and someone in the room to have placed it.

## Hardware constraints

### Boards and power

- What each supported board can do lives in `roles/smartamp/vars/boards.yml`,
  on three axes: the Raspberry Pi (matched from the device-tree model, published
  as `smartamp_board_caps`), the HiFiBerry board (named by `hifiberry_board`
  in inventory, published as `smartamp_hifiberry_caps`), and the ReSpeaker
  array (named by `respeaker_board`, published as `smartamp_respeaker_caps`).
  An optional fourth, the e-paper panel (`epaper_board`, empty for none,
  published as `smartamp_epaper_caps`), is the one hardware name with a
  default.
  Anything board-conditional reads those facts; do not parse the model string
  again, do not give a board its own task file, and do not hard-code a USB id
  or a device match where the row already answers. A setting the board cannot
  honour fails preflight by name rather than being silently dropped.
- The HiFiBerry board cannot be detected, because `force_eeprom_read=0` tells
  the firmware to ignore the HAT's EEPROM so the chosen overlay wins. Both
  supported boards enumerate as the same ALSA card id (`sndrpihifiberry`), so
  the card name proves nothing about which one is fitted.
- Only a board with an ADC has an analogue aux input. The Amp100 has none, so
  it gets no aux source in `audio.json` at all rather than a permanently
  unavailable one, and its ADC mixer controls are never written. The same holds
  for `usb` without the audio gadget: `audio.json` lists only the sources the
  hardware has, `audio-inputs.json` only the inputs, and both may be absent —
  a unit with neither is sent no inputs app at all.
- That list is the one answer to which routes exist. The audio manager
  publishes the names it knows, the controller mirrors them as
  `AudioState.sources`, and a route key whose name is missing from a known list
  draws unavailable and does not run (`routeIndicator.isAvailable` in
  `actions/catalog.mts`). Do not add a second answer in `controller.json`, and
  do not make the compiled layout board-conditional. `routesKnown` is what keeps
  "the manager has not answered yet" from reading as "this unit has no routes".
- The DAC2 ADC Pro has no headphone output; its RCA jacks and the AAmp60 feed
  are one line stage, so anything plugged into the RCAs loads the speakers.
  There is no jack detect and nothing for software to switch.
- USB audio gadget mode turns the USB-C port into a peripheral connection; it
  can no longer be the normal PSU input. The HiFiBerry/AAmp60 stack must then
  power the Pi through GPIO. On a Pi 4B the host cable must have its power line
  cut as well: that board wires USB-C VBUS onto the same 5V rail as the GPIO
  header, with no PMIC to arbitrate. A Pi Zero 2 W has one USB data port for
  both roles, so it cannot be a sound card and still host the deck and the
  ReSpeaker: preflight refuses the flag, and the deck's USB key greys itself out
  on the route list that follows.
- The Pi, AAmp60, ReSpeaker, and Stream Deck+ need power-budget validation.
  Preserve under-voltage checks and recommend a powered USB hub if USB devices
  reset or the throttle flags are non-zero. A Pi 5 declares its GPIO supply with
  `PSU_MAX_CURRENT`; a Pi 4B has no such setting and a fixed ~1.2A USB-A budget;
  a Pi Zero 2 W requires a self-powered hub, so the budget is the hub's.
- A Pi 5 and a Pi 4B switch USB VBUS, ganged across every USB-A socket, but only
  the Pi 5 has a dedicated power button, so the button sleep/wake toggle is a Pi
  5 behaviour. On a Pi 4B the switch needs VL805 firmware 000137ad or newer, its
  ports are the internal hub's, listed for both the USB2 and USB3 halves because
  power only drops when both are switched, and a slept board with dark USB can
  only be woken by presence. A Pi Zero 2 W has no switchable port and its
  devices are hub-powered, so it sleeps the panel and nothing else.
- Only a board with a bootloader EEPROM has the halt/wake power flags. A Pi Zero
  2 W is a BCM2710 and boots from the card, so its key list is empty, `eeprom.yml`
  is skipped whole, and preflight names any power flag left on.
- The UAC2 gadget runs a patched build of the kernel's `usb_f_uac2`
  (`roles/smartamp/files/uac2-names/`), so that macOS names the device after
  the product rather than "Playback Inactive". Its `upstream/` copy shares
  structures with the in-tree `u_audio` through its headers, so `build.py`
  installs it only when those sources hash to the stock module's
  `srcversion`, and otherwise leaves the stock module to load. Do not relax
  that check, pin a kernel to keep the module, or move the build into DKMS (a
  failed build in a kernel upgrade's hook can fail the upgrade); refresh
  `upstream/` as `docs/troubleshooting.md` describes.
- Device discovery must use stable properties or USB IDs, not ALSA card numbers
  that change with enumeration order.
- On the DAC2 ADC Pro, opening the capture side makes the kernel reconfigure
  the DAC's clocks while it plays: `hifiberry_dacplusadcpro` runs the DAC's
  `hw_params` for a capture stream too, which rewrites its clock dividers and
  halts and resumes its synchronisation. Into a muted output that is silent;
  into music it is a pop (traced and recorded on office-amp, November 2026).
  So that card's capture is only ever opened behind the output's guard. The
  inputs app holds the output shut over the manager's socket
  (`set-output-hold`) from the moment the graph goes idle until its capture
  node is running, and the manager publishes a wake before it rebuilds so the
  two come up side by side. An output the manager has not found yet counts
  as idle: at boot the buses are published a pass before the card's nodes
  exist, so the app captures nothing and holds until the manager says the
  output has appeared, which it says before building on it. Do not start a
  capture on that card from anywhere the guard cannot see, do not let the
  hold take a guard (that would cut music that is playing) or outlast its
  limit (a dead inputs app must not silence the amp), and do not release it
  on the loopback's stream appearing: the stream is listed before the device
  is opened.
- The DAC's own mute, the switch on its `Digital` control, is off whenever
  the audio manager has no output sink: `hifiberry-init.sh` leaves it off at
  boot and `OutputCeiling.gate` opens it behind the guard. WirePlumber probes
  a card before it makes its nodes, opening the playback side with no stream
  behind it, and on the DAC2 ADC Pro that is a loud pop from an amplifier
  nothing can mute (recorded and traced on office-amp, November 2026). Do
  not switch it on from the boot script or anywhere else that runs before
  the sink exists, and remember that anything opening that card's playback
  device without then starting a stream (`aplay -l` does not; a probe, or a
  tool that prepares and waits, does) pops the same way if the switch is on.
- The HiFiBerry output is the clock driver of every graph it plays in: a
  WirePlumber rule (`files/wireplumber/53-smartamp-output-clock.conf`) ranks
  its `priority.driver` above every default, so a device that joins later
  follows the output instead of re-clocking it. It was written for the pop
  above and did not cure it; it stays because the echo reference's measured
  set was taken with the array's playback endpoint following this clock. Do
  not add a node that outranks it.

### E-paper panel

- A panel shares the GPIO header with the HiFiBerry board, and each HiFiBerry
  row lists the lines it holds in `gpio_claims`. Preflight refuses a panel
  whose pins or buttons meet them. On an Amp100, the Inky Impression's BUSY
  (GPIO17) is the amplifier's power-stage reset. The kernel claims it as an
  output at boot, and the panel pulls it low for each half-minute refresh. The
  fix is a cut pin and a jumper (to GPIO26 on bedroom-amp), recorded in the
  unit's `epaper_pins`. Do not "fix" it in software by dropping the overlay's
  reset line or reading BUSY on a shared pin, and do not use GPIO19, which a
  forum fix suggests but which is the Amp100's I2S word clock.
- The panel is named, not detected. `inky.auto()` reads its EEPROM but takes no
  pin overrides, so the daemon builds the row's driver class with the merged
  pins. A new panel is a row in `smartamp_epaper_boards`. Its driver must
  accept `cs_pin`, `dc_pin`, `reset_pin`, and `busy_pin`.
- The driver claims its lines when the daemon starts (`setup()` in
  `panel.py`), so a held pin fails the unit at boot, where the doctor and the
  journal show it. Keep that, and keep CS free of SPI0 (`spi0-0cs`): Pimoroni's
  driver toggles it as a GPIO.
- Pimoroni's `inky` and `gpiodevice` install with `--no-deps` into the panel's
  virtual environment; Pillow, numpy, spidev, smbus2, and libgpiod's v2
  bindings come from apt. Do not let pip resolve them on a Zero, where the
  PyPI `gpiod` builds its C library from source.
- Pictures arrive already dithered to the panel's inks by TRMNL HA on the Home
  Assistant host (`color-6a` for Spectra 6), and `epaper_saturation: 0` makes
  the driver's quantise a one-to-one map. Keep heavy image work off the Pi.

### ReSpeaker arrays

Two arrays are supported, and both are USB audio devices with an XMOS voice
DSP inside rather than microphones. The array's row in `boards.yml` supplies
the device match, the ASR capture channel, the USB ids, whether the Pi can
drive its LEDs, and whether `xvf_host` applies; inventory's
`smartamp_voice_input_match`, `smartamp_aec_reference_match`, and
`smartamp_voice_capture_channel` default to that row. Neither daemon branches
on the array: the voice capture drop-in lifts whichever channel it is told,
the audio manager sends the reference to whichever sink matches, and the
controller opens whichever USB ids it is given.

- **ReSpeaker Lite** (`respeaker_board: lite`, `docs/respeaker-lite.md`): two
  microphones, the same processed output on both capture channels, a stereo
  playback endpoint that is the echo reference, and 16 kHz. Its canceller
  reads both reference channels, so its row sets `reference_channels: 2` and
  the audio manager sends it stereo; do not put it back on the mono mix,
  which held it to 4 to 9 dB on stereo music (office-amp, December 2026).
  What else it offers depends on its firmware. Seeed's has no host control
  over USB and releases the WS2812 at boot, so there is nothing to drive or
  read. The custom firmware (3.0.0 and later, office-amp's board) answers
  vendor requests in the XVF3800's framing: the controller lights the one
  LED through `voice/lite-device.mts` when the unit's `host_vars` turns
  `respeaker_led_enabled` on, and `smartamp-doctor` reads the canceller with
  `files/smartamp_lite_control.py`. Code against that firmware's README
  table and nothing else; detect it by its `VERSION` answering, treat a
  board that stalls as Seeed's, read back what is written (a refused write is
  still acknowledged), and write nothing that has to survive a power cycle
  without writing it again. The flag's default stays off, following the row,
  and a Lite gets no `xvf_host`, no ring, and no direction of arrival on any
  firmware. Its pin is still Seeed's v2.0.7, checked and flashed like the
  XVF3800's, because the custom firmware has no released image: do not move
  the `lite` entry of `respeaker_firmware_versions` until it has one.
  office-amp turns the comparison off meanwhile with
  `respeaker_firmware_check: false`, which is a unit's flag, not the array's.
  `make tune` on a Lite is only the reference check, the processed output
  with the reference and with it withheld, and its level comparison is not
  to be trusted there; `make listen`, and on the custom firmware the
  doctor's echo-reduction readout while music plays, are.
- **ReSpeaker XVF3800** (`respeaker_board: xvf3800`):
  `docs/xvf3800.md` is the guide — the pipeline, what the Pi sees, which module
  owns each part, the AEC health check, the measurement traps, the wake-word
  findings, and the `xvf_host` commands that matter. The rules that follow
  from it:

- The XVF3800 USB capture is two DSP outputs, not stereo: channel 0 is the
  Conference stream (tuned for human listeners), channel 1 the ASR stream the
  voice assistant must hear. Keep the mono ASR source the voice capture
  drop-in publishes and the voice unit's hardcoded single-channel capture: recording the device
  directly downmixes the two streams, and a second LVA channel would be
  forwarded to Home Assistant as a far-end echo reference, which on this
  device it is not.
- The XVF3800 playback endpoint carries the far-end AEC reference even though
  its physical speaker jack is unused. Do not remove that route as "unused."
  The DSP uses only the left channel, so the audio manager mixes the reference
  to mono (`reference_channels: 1` in the array's row); the reference must precede the acoustic echo, which two buffer
  sizes (`smartamp_output_headroom_frames`, `smartamp_aec_reference_period_frames`)
  and the delay register (`respeaker_sys_delay_samples`) hold together as one
  measured set. The audio manager pins the whole host path at 100% when active.
- `AEC_AECCONVERGED` is latched, not proof of present cancellation quality.
  Do not tune `AUDIO_MGR_SYS_DELAY`, the buffers, or the gains from
  independently recorded PipeWire streams: those include capture latency the
  DSP never sees. Measure inside the DSP with `make tune` (`docs/e2e.md`),
  which runs the mux procedure in `docs/xvf3800.md` and prints the unit's
  `host_vars` values, and re-measure whenever one of the set changes.
- Values written with `xvf_host` are volatile, and the array loses them with
  its power (the controller cuts USB power in sleep). Never run
  `save_configuration` on this firmware; the tuned registers live in inventory
  and `smartamp-xvf3800-tuning.service` writes them on every enumeration.
- The controller and `xvf_host` share the device's control endpoint from
  different processes, so an implausible reading during tuning may be the
  other's answer; repeat it.

Reference documentation (XMOS firmware v3.2.1; the Seeed units are pinned to
2.1.1 by `respeaker_firmware_version`, so read a default back before relying
on it):

- Datasheet overview: <https://www.xmos.com/documentation/XM-014888-PC/html/modules/fwk_xvf/doc/datasheet/02_overview.html>
- Voice processing pipeline: <https://www.xmos.com/documentation/XM-014888-PC/html/modules/fwk_xvf/doc/datasheet/03_audio_pipeline.html>
- Host application and the output-selection mux: <https://www.xmos.com/documentation/XM-014888-PC/html/modules/fwk_xvf/doc/user_guide/03_using_the_host_application.html>
- Tuning the application: <https://www.xmos.com/documentation/XM-014888-PC/html/modules/fwk_xvf/doc/user_guide/04_tuning_the_application.html>
- ASR output: <https://www.xmos.com/documentation/XM-014888-PC/html/modules/fwk_xvf/doc/user_guide/08_automatic_speech_recognition.html>
- Control-command appendix: <https://www.xmos.com/documentation/XM-014888-PC/html/modules/fwk_xvf/doc/user_guide/AA_control_command_appendix.html>
- Seeed firmware, `xvf_host` binaries, and the LED commands: <https://github.com/respeaker/reSpeaker_XVF3800_USB_4MIC_ARRAY> and <https://wiki.seeedstudio.com/respeaker_xvf3800_introduction/>

## Working practices

- Preserve unrelated user changes in a dirty worktree.
- Update README/docs when architecture, setup, controls, or troubleshooting
  behavior changes. A finding measured on a live amp belongs in the doc that
  owns the subject (`docs/xvf3800.md`, `docs/troubleshooting.md`,
  `docs/hardware.md`), not in a dated notes file.
- Do not commit unless the user asks. When asked, run the relevant validation
  first and use a concise commit message describing the completed outcome.
