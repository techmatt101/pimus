# Stream Deck controls

Every action a Stream Deck key or dial can perform, and where to change the
layout.

- **The layout** — which key and dial does what — lives in
  `apps/controller/src/streamdeck/layout.mts`. This is the file you edit. It is
  a TypeScript file, so it is type-checked and you can use the `voice`, `route`,
  and `volume` builders and ordinary variables to keep it readable.
- **Behaviour** lives in `apps/controller/src/actions/catalog.mts`, the single
  source of truth for what an action does, how it is validated, and how a key
  lights up while its target is active.
- Whether a unit drives a deck at all is the `streamdeck_enabled` flag in that
  unit's `ansible/inventory/host_vars/<hostname>.yml`; it is off by default, and
  `office-amp` is the one amp that turns it on. Everything on this page is an
  addon: with the flag off none of it is deployed, installed, or loaded, and the
  controller runs on for the LED ring, ducking, and voice —
  see [configuration](configuration.md#stream-deck).

After editing the layout, run `make deploy-controller` (or `make provision`) to
compile and push it — the layout is compiled in, so it reaches every unit that
has a deck. A mistyped `route`/`volume` command is a compile error, and
`make test` rejects any key or dial the catalog does not understand before it
can ship.

To see a change before it reaches the Pi, run `make playground`: it runs the
real controller on this computer against fake hardware and draws the deck,
pressable, in a browser. See [playground](playground.md).

## Hardware

The Stream Deck+ has an **8-key grid** (4 columns × 2 rows), **4 dials**, and an
800×100 **touch strip** above the dials. Each dial binds three separate actions:
`left` (counter-clockwise), `right` (clockwise), and `press`. Pressing the strip
above one of the first three dials triggers that dial's `press` action — unless
a notification is showing, in which case the tap acknowledges it; the panel
above the fourth, the volume, ignores taps (see [The touch
strip](#the-touch-strip)).

## Pages

The keys are paged; the dials are not. The **third dial pages the grid** — turn
it to move between pages, press it to return to `HOME` — so every one of the eight keys is free to carry a
page's tiles:

```text
[ 0 ][ 1 ][ 2 ][ 3 ]
[ 4 ][ 5 ][ 6 ][ 7 ]
```

Three pages ship, plus `REMOTE` on a unit with remote tiles enabled:

```text
HOME      [ VOICE      ][ PLAYLIST ][ PC     ][ TIMER       ]
          [ SCENE      ][ FAN      ][ BLINDS ][ LIGHTS      ]

ROOM      [ HEAT       ][ DESK     ][        ][             ]
          [            ][          ][        ][             ]

SETTINGS  [ BRIGHTNESS ][ MIC      ][ ROUTE  ][ POWER       ]
          [ SOURCE TRIM][ MUSIC    ][ VOICE  ][ AMP CEILING ]
```

A page is a 2×4 array laid out like the panel — the top row of four keys, then
the bottom — so you read where each tile sits directly. The page dial reads out
the name of the page you land on under its place among them (`PAGE 2 OF 3`),
and paging wraps around at either end. A panel that switches off for an empty
room comes back on `HOME`, so nobody walks in to a page of level keys. Because
the dials keep their bindings on every page, volume and transport are always one
turn away whichever page is showing. Tiles keep the same
grid positions across pages — adding a page never reshuffles the keys already
placed. Any cell may be `null`; it renders blank.

### The SETTINGS page

The top row is the amp itself: the panel's brightness, the microphone mute,
the input routes, and power. The bottom row is every gain between a player and
the speakers, in the order sound crosses them. It exists to answer "why is this
input louder than that one" without reading the status file over SSH:

```text
[ BRIGHTNESS  ][ MIC   ][ ROUTE ][ POWER       ]
[ SOURCE TRIM ][ MUSIC ][ VOICE ][ AMP CEILING ]
```

`AMP CEILING` is the HiFiBerry's `Digital` control — the hardware ceiling
under every gain the manager holds, and the speaker protection: whatever
escapes the software gains cannot reach the amplifier above it. It boots at
`hifiberry_output_volume_percent` and this key moves it from there, between
70% and 100%, for a room whose amp is too quiet at music 100% or too loud a
backstop. It is not a day-to-day volume: its scale is about a decibel a point,
a reboot puts the inventory value back, and each move shifts the echo path the
microphone array cancels against, so the AEC re-converges on the next thing it
hears. Set it and leave it; make a change that should stick in `host_vars`.

`MUSIC` and `VOICE` are the two levels the audio manager holds, the same
numbers the volume dial moves. `MUSIC` captions itself
`MUSIC MUTED` while the volume mute is on, because the mute is a gain beside
the level and the level itself still reads where the dial left it.

`SOURCE TRIM` is every source's trim — the share of the music level that
source plays at, for balancing them so switching source does not change how loud
the room is. It is one `SourceTrimTile` that walks the source list the audio
manager publishes (`SENDSPIN`, `AUX`, `USB` on the office amp) — the manager
is a mixer and those are its channels — so the layout never names a source and
a unit offers exactly the sources it has: an Amp100 has no aux, so `AUX` never
comes up, and a unit with neither aux nor USB shows only `SENDSPIN`. Press to arm the dynamic dial to the source
showing; while armed, press the key again to step to the next source (dots
along the top say which of how many), and press the knob to finish. The name
on the key is the source's name upper-cased; `SOURCE_FACES` in `layout.mts`
gives the ones it knows an icon and a colour, and any other gets a plain face.
Before the audio manager has answered it reads `TRIM` and `?`, and while the
manager is unreachable it reads `WAITING` and cannot be armed. Trims sit at
100% unless inventory says otherwise. A trim moved here is saved on the audio
manager's clean exit and restored before playback on a service restart, unless
inventory has moved that trim's default since. Reboot returns to
`smartamp_sendspin_volume_percent`, `smartamp_aux_volume_percent`, and
`smartamp_usb_volume_percent`, so settle on a number by ear and then bring it
back to inventory, exactly as the `BRIGHTNESS` key's `brightLux` works.

## Tiles

Each key is a **tile** — a class implementing the `Tile` interface, one class
per file in `apps/controller/src/streamdeck/tiles/`. A tile owns what pressing
it does and how it draws its 120×120 face. Tiles are created by the layout
factory (`createLayout(services)`) with the controller's services injected, so
a tile carries its behaviour with it instead of handing a description to a
central dispatcher:

- `ActionTile` (`tiles/action-tile.mts`) is the default: a fixed label and
  colour that runs one binding (a declarative action paired with its
  behaviour, built by the `voice`, `volume`, `route`, and `ha` builders in
  `streamdeck/bindings.mts`). Its active-state feedback comes from the bound
  action's catalog indicator (see below), so most keys need nothing more than
  `key('LABEL', '#colour', binding)` in the layout. A fourth argument gives it
  an icon above the caption — one name, or an `{on, off}` pair it swaps as the
  indicator reads active, which is how MIC strikes its microphone through:
  `key('MIC', '#263238', voice('mic_mute'), {on: 'micOff', off: 'mic'})`.
  The glyph is tinted white while active, slate while not, and the unavailable
  grey when the unit has no such route.
- A key that needs richer behaviour or stateful rendering is its own `Tile`
  class built on the injected services, one class per file. New dynamic keys
  (icons, per-state styling, animation) belong in their own class rather than
  in the shared renderer. The set today:

| Tile               | What it is                                                                                                                                                                                                                                                                                                                                                     |
|--------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `VoiceTile`        | Start Assist, or cancel the pipeline already running. The face follows the pipeline state with the same colours as the ReSpeaker ring: cyan expanding rings while listening, a cyan orbiting spinner reading HEARD YOU while the request is being transcribed, a purple orbiting spinner while thinking, a white pulse while speaking, a red pulse on a pipeline error, and a dimmed OFFLINE face while LVA is unreachable. A ringing timer belongs to `TimerTile`, not this key.                                                                                                                                                                                                                                                                       |
| `BrightnessTile`   | The panel's own level, and what decides it (see [auto brightness](#auto-brightness)). It reads out the percent the panel is at, captioned `AUTO` while the room's light level is driving it. Press to arm the dynamic dial: turning it tunes `brightLux` — the lux this room counts as fully lit — and the panel answers each notch at once. A second press, key or knob, switches the following off; the caption reads `MANUAL`, the face dims, and the same dial now steps the panel itself in 5% notches, no lower than 5% so the deck never goes dark with no way back. Press again to hand it back to the sensor. A unit with no illuminance sensor configured is manual only. |
| `LevelTile`        | One gain on the amp's path, as a percentage over a bar. Press to arm, turn the dynamic dial to step it live in 5% notches — clamped at 0 and 100, never wrapping — press again to finish. Shows the audio manager's reported level. While the manager is unreachable it captions itself `WAITING`, reads `?`, and the dial reads `WAITING FOR AUDIO` and refuses to move. Given no way to apply a change it is a readout instead: the same face in slate, and a press that does nothing, so a level the amp only reports never looks like one that failed to move. It is the `MUSIC`, `VOICE` and `AMP CEILING` keys on [SETTINGS](#the-settings-page). |
| `SourceTrimTile`   | The same face and dial for every input's trim, walking the list of sources the audio services publish: press to arm, press again to step to the next source, press the knob to finish. Dots along the top say which of how many. The `SOURCE TRIM` key on [SETTINGS](#the-settings-page). |
| `SourceRouteTile`  | Every switchable input on one key, walking the routes in that same list: press to arm, turn the dial to choose, press the key to switch the route showing, press the knob to finish. Green with ` ON` while on; dark and inert on a unit with nothing to switch. The `ROUTE` key on SETTINGS (see [audio routes](#audio-routes--type-audio-with-a-source)). |
| `PlaylistTile`     | Picks and plays one of a short list of playlists. Press to arm (the key glows and claims the dynamic dial), turn the dynamic dial to choose, press again — the key or the knob — to confirm. A single playlist is just press-then-confirm. The armed state releases itself after 15s, or when any other dial or key is touched — that first touch only cancels the arm and does nothing else.        |
| `SceneTile`        | Picks one of a short list of scenes. Press to arm, turn to choose, press again — key or knob — to apply. Scenes have no state to read back, so it stays dim until the first apply, then shows the one last applied.                                                                                                                                              |
| `EntityToggleTile` | The general Home Assistant on/off key — lights, fan, blinds, PC. Its service comes from the entity's own domain, plus an icon and an optional `spin` (the fan turns while it runs) and `level` (how far the blinds are down), so the four are one class configured four ways. Its caption reads its own state rather than repeating the key's name: the icon says which device it is, so the room keys drop the label and show just `ON`/`OFF`, `OPEN`/`CLOSED`, or a percentage when part-way (fan speed, light brightness, blind position); `?` when unreachable. Given the dynamic dial, the first press arms it — glow, strip readout, 15s timeout — turning adjusts the level live and a second press toggles, so a double-press turns it on; a plain switch has nothing to adjust and just toggles at once. A key for something that reports a state but cannot be switched takes a `press` binding to run instead of the toggle: `PC` reads a device tracker and presses the wake-on-LAN button. |
| `ClimateTile`      | A thermostat: the room temperature large, the mode and target in the caption (`HEAT 19.0°`, `AUTO 18.5°`, `OFF`), and a flame on a warmer face while the radiator is actually calling for heat. The first press arms the dynamic dial, which moves the target a step at a time (the thermostat's own, half a degree here) between its limits; the second press — key or knob — steps to the next mode the thermostat offers (off, auto, heat). An unreachable thermostat reads `--` over `HEAT ?`. The `HEAT` key on ROOM. |
| `DeskTile`         | The standing desk: its height in centimetres, captioned with the preset it is resting at. Press to arm — it starts on the preset the desk is furthest from, so press-press swaps sitting and standing without a turn — turn to choose, press again to move. A desk in motion turns the face amber and captions it `STOP`, and a press then stops it at once, even while another key holds the dial. The `DESK` key on ROOM. |
| `TimerTile`        | The amp's assistant timer, whichever way it was set: a draining ring and a countdown, named if the timer is. Idle, press to arm the dynamic dial and set the length — it starts fresh at five minutes and the detent scales (a second under ten, five under a minute, then fifteen, thirty, a minute past ten minutes) — press again to start. While it runs the key cancels it, resumes it if a voice command paused it, and silences it while it rings. |
| `PowerTile`        | The one key that puts the amp down: sleep, shutdown, or reboot, in two presses. The first arms the key — a ring drains over five seconds beside the remaining count — and turning the dynamic dial picks between the three, each with its own colour and icon and each earning the whole window again. The second press within that window acts: sleep returns the key to idle, while `SHUTDOWN` and `REBOOT` leave the face on `HALTING` or `REBOOTING`. Letting the ring empty, leaving the page, or touching another dial disarms it and returns the choice to `SLEEP`, which leads so that a stray double-press only sleeps a room the amp wakes from by itself. |

The arm-then-confirm behaviour those keys share — playlist, scene, the levels,
power, heating, the desk, and the room keys — is one helper,
`streamdeck/armed-control.mts`:
the key composes an `ArmedControl` over the dynamic dial and the `Dial` it lends
(a `SelectionDial` picker, a `LevelDial` clamped 5% stepper for the voice
volume, a `DurationDial` for the timer, a `BrightnessDial` for the panel, or the
one `entityDial` builds from the entity's domain),
which owns the transient claim, the confirm-on-second-press, and the release. The
key keeps only its own drawing — the glow and what it shows while armed.

While a claim is armed it behaves like a light modal: touching any other dial or
key first cancels the claim, and that touch does nothing else — the dispatcher
swallows it rather than turning the volume or toggling a different room. Only the
owning key (`holdsDial()`) and the dynamic dial itself pass through, so the second
press confirms and the knob keeps switching. The renderer and touch strip enforce
this at the point a press is dispatched.

A tile paints onto a `Surface` (`streamdeck/surface.mts`) the renderer owns: a
Skia canvas (`@napi-rs/canvas`) wrapped in the operations the control surface
repeats — a background wash, a line of text, an icon, a level bar. `surface.ctx`
is the real 2D context, so paths, clipping, transforms, gradients, and
compositing are available to any tile that wants them without a new helper.

Icons are Hugeicons SVGs. `tools/generate-icons.mjs` (run with `make icons`)
imports only the icons the layout names from the `@hugeicons/core-free-icons`
devDependency — a root development dependency, never the controller's — and
writes `streamdeck/icon-set.mts`, which is committed. So building, testing, and
deploying need no icon package, and the Pi never receives one; the full set is
5,448 icons and roughly thirty are drawn. `streamdeck/icons.mts` rasterizes one
at the size and tint a tile asks for and caches the result; the artwork strokes
in `currentColor`, so a key recolours its icon per state without touching the
path data. Add an icon by adding a line to the tool's `ICONS` map and running
`make icons`.

Text is drawn in Barlow Condensed, bundled at `apps/controller/assets/fonts/`
and registered explicitly at startup. Raspberry Pi OS Lite ships almost no
fonts, so falling back to a system face would draw blank labels on the Pi while
looking correct in the playground; bundling it also keeps the two identical.

The touch strip has the same arrangement one size up:
its faces are **screens** in `streamdeck/screens/`, described under [The touch
strip](#the-touch-strip).

A key that reads Home Assistant draws three states, not two: on, off, and *not
knowing*. An unreachable instance must never look like a fan that is simply
switched off, so unknown gets its own dim face.

A key does not wait for Home Assistant before it moves. Toggling a light, fan,
blind or switch, turning the dynamic dial, changing the radiator's mode, and
the strip's play/pause, shuffle and repeat all draw the result at once — a
prediction. A key marks its prediction with a small turning arc in its top-right
corner; the strip stays plain and simply shows the predicted value. The arc
stays until Home Assistant reports that entity back,
whatever it reports, and that report is what the key then shows. One that never
comes within ten seconds puts the key back on the last state Home Assistant did
report, so a dropped command never leaves a key claiming something the house
did not do. Predictions live in `home-assistant/predictions.mts`; what each
command predicts is beside it in the catalog. A key that only sends something
with no state to read back — a scene, the desk presets, wake-on-LAN — predicts
nothing and shows no arc.

Tiles have a lifecycle. `mount(host)` is called when a tile becomes visible on
an attached deck and `unmount()` when its page navigates away or the deck
disconnects. While mounted a tile may keep its own state, subscribe to the
`ControlModel` (`state.mts`) or watch Home Assistant entities to react to
changes, and call `host.invalidate()` to repaint just its own key. Ordinary
repaints are event-driven — a model change repaints at once, and any further
changes within the next 50 ms are gathered into one pass behind it — so an
**animated** tile
runs its own timer between state changes: `VoiceTile` subscribes to the model,
starts an animation timer while a voice pipeline is live, and accumulates the
`deltaTime` its `draw(surface, deltaTime)` is handed into its animation phase.
`draw` takes only the surface and that delta — a tile reads the live state it
paints from directly (the services it holds), never a passed-in context. Every
timer and subscription must be dropped in `unmount`.

## Voice actions — `type: lva`

Sent to the Linux Voice Assistant peripheral socket.

| Command              | Effect                                                                                        |
|----------------------|-----------------------------------------------------------------------------------------------|
| `start_listening`    | Start a voice pipeline, the same as speaking the wake word.                                   |
| `mic_mute`           | Toggle the microphone mute. Tracks the mute state reported by LVA.                            |
| `listen_toggle`      | Start a voice pipeline, or cancel the one already running.                                    |
| `stop_timer_ringing` | Silence a ringing timer, leaving media playback alone.                                        |

```ts
key('VOICE', '#006064', voice('start_listening'))
```

Any other command is forwarded to LVA unchanged, so upstream features work
without a controller change. Forwarded commands get no local state tracking and
no key feedback; add them to the catalog when they need either.

Cancelling is `stop_pipeline`, which the pinned upstream only honours once a
response is speaking; the launcher adapter described in
[architecture](architecture.md) is what makes it abort while the satellite is
still listening or thinking.

Saying "stop" reaches the same cancel without touching the deck, recognised on
the Pi rather than in the pipeline. It works over a reply, over the wait on Home
Assistant, and over a ringing timer — but not while the assistant is listening
to you, where it would take "stop the music" for a cancel rather than a request.

### Timers

There is one kind of timer here. "Set a timer for five minutes" and the TIMER key
produce the same assistant timer on the same device: say it and the key picks the
countdown up mid-air, press the key and it announces and rings on the amp exactly
as a spoken one does.

The reading comes from the voice socket, which reports a timer when it starts,
changes, or rings rather than ticking — so the key derives the rest against the
clock and repaints itself twice a second. Starting, cancelling, and resuming go
the other way, through Home Assistant's timer intents, because Home Assistant
owns the timer and the satellite only mirrors it. Silencing a ring is the
exception: that goes straight down the voice socket as `stop_timer_ringing`, so
the room falls quiet on the press rather than a round trip later.

Three details come from the launcher adapter rather than the pinned upstream:
whether the timer is running or paused, the instant a reading was taken (so a
countdown stays honest when the socket replays state to a reconnecting
controller), and a distinct `timer_cancelled` event — upstream reports a
cancelled timer as the same plain `idle` that ends any voice pipeline, which
would wipe a perfectly good countdown off the key every time you asked the
assistant something.

## Music volume — `type: audio` with no `source`

Drives the audio manager's music level — the gain every non-voice path (music,
USB computer audio, aux) plays at; the output sink itself stays pinned at 100%
and voice keeps its own level. `vol_mute` is no exception: it silences every
path that follows the music level (Sendspin, the USB computer, aux) and leaves
the voice bus alone, so the assistant still answers, rings, and announces out
loud while the music is muted; the level itself is kept, so unmuting lands
where the dial was. The microphone has its own mute, `mic_mute`, on the voice
side. While a computer is on the USB-C gadget port, the audio inputs app keeps
the music bus volume/mute and the computer's controls for the device converged
in both directions: the computer's volume keys move the amp, its mute key is the
amp's `vol_mute`, and the dial moves the computer's slider.

| Command | Effect                                                     |
|---------|------------------------------------------------------------|
| `up`    | Raise the music level by 5%, capped at 100%.               |
| `down`  | Lower the music level by 5%.                               |
| `vol_mute` | Toggle the volume mute: every music path silent, voice still playing. |

```ts
{
    label: 'VOLUME', left
:
    volume('down'), right
:
    volume('up'), press
:
    volume('vol_mute')
}
```

## Audio routes — `type: audio` with a `source`

Toggles a named route through the audio manager's control socket. `source` must
be a switchable source of the manager's mixer, currently `aux` or `usb`; it
rejects names it does not know. A toggle is a short fade of the source's streams
between silent and its trim, never a stream connect, so it is pop-free; the USB
stream itself exists only while the computer is actively streaming audio to the
gadget port, which the audio inputs app decides.

| Command  | Effect                                |
|----------|---------------------------------------|
| `on`     | Enable the named audio route.         |
| `off`    | Disable the named audio route.        |
| `toggle` | Flip the named audio route on or off. |

The routes that exist come from the deployed audio configuration, not from this
layout. A HiFiBerry Amp100 has no ADC and so no `aux` source; a unit with
`usb_audio_gadget_enabled: false` has no `usb` source. The audio manager
publishes the sources it mixes, and a route is a source with an `enabled`
toggle, so the deck reads that one list rather than pretending to switch
something.

The SETTINGS page's `ROUTE` key is a `SourceRouteTile`, which walks that list:
press to arm the dynamic dial, turn it to choose a route (dots along the top
say which of how many), press the key to switch the one showing, and press
the knob to finish. The key wears the route's face — `AUX` on cable purple,
`USB` on blue — turning green with the caption gaining ` ON` while the route
is on. A unit with nothing to switch draws it dark and inert. While the audio
manager is unreachable it is dark and inert too, captioned `WAITING`, so a
manager that is merely restarting never looks like a route that failed.

A fixed key still works for a route you want on its own:

```ts
key('AUX', '#4a148c', route('aux', 'toggle'), 'cable')
```

Such a key **draws greyed and does nothing when pressed** on a unit whose list
has no such route — no per-unit layout edit needed. Until the manager has
answered for the first time nothing is greyed, so an unreachable manager never
makes a key look unsupported.

## Panel power — `type: panel`

Drives the sleep policy itself (see
[Standby and sleep](#standby-and-sleep) below), and the two actions that end the
session rather than pausing it. All three are choices on the one POWER key.

| Command    | Effect                                                                                                        |
|------------|---------------------------------------------------------------------------------------------------------------|
| `sleep`    | Force sleep at once: panel off, amp suspended, USB power cut where the board can. Presence returning, a deck touch, or the Pi power button wakes it. |
| `shutdown` | Halt the Pi. It draws nothing once down and answers nothing: only its power button, a GPIO3 wake, or a plug power-cycle starts it again. |
| `reboot`   | Restart the Pi. It comes back on its own, which a halt does not. |

```ts
new PowerTile(power, dynamic, clock)
```

`shutdown` runs `systemctl poweroff` and `reboot` runs `systemctl reboot`, both
of which ask logind over D-Bus — the controller unit sets `NoNewPrivileges`, so
it cannot escalate through sudo. A polkit rule installed alongside the controller
(`/etc/polkit-1/rules.d/50-smartamp-poweroff.rules`) grants the service account
those two actions and nothing else. Sleep and shutdown are not the same state:
sleep keeps the Pi running and wakes on presence, shutdown does not.

## Home Assistant — `type: ha`

Calls a Home Assistant service over the WebSocket API and reads entity state
back, which is what lets these keys show whether the fan is actually running.
Set `home_assistant_url` in inventory and `HOME_ASSISTANT_TOKEN` (a long-lived
access token) in the Pi's [secrets file](configuration.md#secrets); with neither
set every Home Assistant key stays on the deck and draws unknown state.

The service's domain comes from the entity id, so one `toggle` covers lights,
fans, covers, switches, and helpers — `fan.office_ceiling` is flipped by
`fan.toggle` and `cover.office_blinds` by `cover.toggle`, with no service named
in the layout.

| Command           | Effect                                                            |
|-------------------|-------------------------------------------------------------------|
| `toggle`          | Flip an entity on or off: a light, fan, switch, cover, or helper. |
| `turn_on`         | Turn an entity on. A cover opens.                                 |
| `turn_off`        | Turn an entity off. A cover closes.                               |
| `activate`        | Activate a scene or run a script, which have no matching "off".   |
| `press`           | Press a button entity: a desk preset, a wake-on-LAN button.       |
| `climate_mode`    | Step a thermostat to the next mode it offers: off, auto, heat.    |
| `play_media`      | Play a media id on a media player, such as a saved playlist.      |
| `media_play_pause`| Play or pause a media player, from the state it reports.          |
| `media_next`      | Skip a media player to the next track.                            |
| `media_previous`  | Send a media player back to the previous track.                   |
| `media_shuffle`   | Toggle shuffle, from the shuffle state the player reports.        |
| `media_repeat`    | Cycle repeat off, all, one, from the mode the player reports.     |
| `timer_start`     | Start an assistant timer on the satellite, as a spoken "set a timer" does. |
| `timer_cancel`    | Cancel the assistant timer running on the satellite.              |
| `timer_resume`    | Resume the assistant timer a voice command paused.                |

```ts
key('FAN', '#00695c', ha('toggle', 'fan.office_ceiling'))
```

The three timer commands are **intents**, not service calls: an assistant timer
belongs to a device rather than an entity, so it has no service and no entity to
aim at. They are posted to `/api/intent/handle` — the one part of Home Assistant
the controller reaches over REST instead of the WebSocket — naming the device
behind the entity you pass, which the client resolves once from the entity
registry and remembers. Pass the satellite (`assist_satellite.office_amp`), not a
`timer` helper.

A mistyped command is a compile error. A malformed entity id throws from the
tile's own constructor as the layout is built, which the deck bundle check in
`make test` runs. An id that is well formed but does not exist in Home Assistant
is caught by nothing: the key draws unknown, so check a new one against the
instance.

Entity ids are compiled into `layout.mts` alongside the keys that use them,
gathered in the `HA` block at the top of the file. Which fan a key toggles is
part of what the key is; only the connection itself is inventory configuration.

## Nothing — `type: noop`

Does nothing, and is what a dial's own turn and press carry when their behaviour
lives in the dial rather than the catalog.

## Key and dial feedback

An `ActionTile` reports its target's live state through the bound action's
catalog indicator, so a key changes colour and label without any extra
configuration. Everything else keeps the label and colour you configured.

| Bound action                        | While active                                                           |
|-------------------------------------|------------------------------------------------------------------------|
| `lva` / `mic_mute`                  | Label becomes `MIC OFF`, background red, on an otherwise neutral key.  |
| `lva` / `start_listening`           | Background cyan while the pipeline is running.                         |
| `lva` / `listen_toggle`             | Label becomes `CANCEL`, background cyan while the pipeline is running. |
| `audio` route (`on`/`off`/`toggle`) | Label gains ` ON` or ` OFF`, background green when on.                 |

## Dials

Each knob is a **`Dial`** — an interface in `streamdeck/dial.mts`, with one
implementing class per file in `streamdeck/dials/`. A dial is the rotary
counterpart of a tile: it owns what turning and pressing it does *and* what it
reads out, so reordering the dials in `layout.mts` keeps every readout correct
and nothing has to work out what a knob means from what it happens to be bound
to.

Unlike a tile, a dial does not paint. The four share one face, drawn across the
whole strip by `DialScreen` while a knob is being turned; what a dial owns is
the content of that face:

- `detail(context)` is required and is the value line — `67%`, `PLAYING`,
  `NOT IN USE`. It has to read short and true even with nothing connected, since
  the strip shows it the instant a hand touches the knob.
- `level(context)` is optional: a 0–1 fraction drawn as a bar under the reading,
  for a value that really is a level. A bar is what makes a value readable while
  the knob is still moving. A dial with nothing to plot omits it.

| Dial          | What it is                                                                                                                                           |
|---------------|------------------------------------------------------------------------------------------------------------------------------------------------------|
| `VolumeDial`  | The music level, read from the audio manager's reported state. While the manager is unreachable it reads `WAITING FOR AUDIO` and a turn or press does nothing. `MUTED` is its own reading, and an empty bar. While Assist is live (wake through TTS, or a ringing timer) it relabels to `VOICE` and steers the voice level instead, so a shout can be turned down as it happens without touching the music. |
| `MediaDial`   | Transport through the Music Assistant player: skip with a turn, play or pause with a press, and read `PLAYING` / `PAUSED` from the player.           |
| `PageDial`    | Pages the key grid — turn to move between pages — and reads out the page you land on, under `PAGE 2 OF 3`.                                           |
| `BrightnessDial` | The panel's own knob, lent by the `BRIGHTNESS` key. It turns whichever number is deciding the level: `brightLux` while auto brightness is following the room (reading `FULL AT 500 LX`, stepping through notches that crowd near an unlit room and open out towards daylight), and the panel percent itself once auto is off. Pressing switches between the two. |
| `DynamicDial` | The shared knob. A playlist key hands it a `Dial` to delegate to; a room key hands it the `Dial` its entity's domain builds (`entityDial`).           |

The four dials as shipped, left to right:

| Dial      | Turn left / right                           | Press              | Reads out on |
|-----------|---------------------------------------------|--------------------|--------------|
| *dynamic* | Whatever the key that is glowing lends it   | That key's second press | the stage |
| `MEDIA`   | Previous / next track                       | Play/pause         | nothing (the now-playing face already shows it) |
| `PAGE`    | Previous / next page of keys                | Back to `HOME`     | the stage |
| `VOLUME`  | Music level down / up; the voice level while Assist is live | Mute               | the panel above it |

All media transport — skip, shuffle, and play/pause alike — goes through the
Music Assistant player rather than LVA: the LVA media player is the satellite's
own announcement player, with no queue to skip through and no bearing on what
the speakers are playing.

### The dynamic dial

Three dials are fixed, because a knob you have to look at before turning is a
knob you stop using. The first is the opposite bargain: it has no job of its
own and controls whatever you last pressed, so one dial covers every dimmable,
variable-speed, part-open thing in the room without the deck growing a dial per
device.

Pressing `LIGHTS`, `FAN`, `BLINDS`, or `HEAT` hands that entity to the dial
without changing it. The strip shows the readout straight away and the key
glows cyan — the same colour as the dial's own bar — so you can see what the
knob will move without turning it to find out. A second press, on the key or
the knob, is what acts: it toggles the light, fan, or blinds, and steps the
radiator to its next mode.

What turning it does comes from the entity's own domain, which `DynamicDial`
derives itself (`streamdeck/dials/dynamic-dial.mts`) exactly as the toggle
service does:

| Domain  | Turn left / right         | Readout                            |
|---------|---------------------------|------------------------------------|
| `light` | Brightness down / up      | Brightness, or `ON` / `OFF`        |
| `fan`   | Speed down / up           | Speed, or `ON` / `OFF`             |
| `cover` | Close / open by position  | How far open, or `OPEN` / `CLOSED` |
| `climate` | Target temperature down / up, by the thermostat's own step | The target, `19.5°`, with ` OFF` after it while the thermostat is off |

Each detent nudges the cached level so the strip and key move under your hand at
once, but the device command is debounced (`EntityLevel` in
`streamdeck/dials/entity-level.mts`): a quick spin settles into a single absolute
set — `brightness_pct`, `set_percentage`, `set_cover_position` — rather than a
burst of steps, so a fast turn never floods the light, fan, or blind. The nudge
goes through `HomeAssistantService.patch`, which overwrites the cached state
until Home Assistant echoes the real one back.

A domain that is absent from that table has nothing worth turning, so a key for
one — the PC key — claims no dial and acts on the first press. Give a key the dial by passing `dial: dynamic` to its
`EntityToggleTile` in the layout; a new domain becomes turnable by adding a row
to `DIAL_DOMAINS` with how to read, step, set, and optimistically cache its
level.

Before anything has been pressed the dial reads `CONTROL` / `PICK A KEY`, and an
unreachable Home Assistant reads `--` rather than a light turned all the way
down — the same rule the keys follow.

Every claim is **transient**: it times out after 15 seconds without a turn, is
dropped the instant a different dial or key is touched (that touch does nothing
else), and is released when its key's page is left. A picker — playlist, scene,
desk — also releases as soon as it is confirmed, while a live adjuster — a
light, the radiator, a level — stays armed so the knob keeps working. A tile
that wants the pick-then-confirm hands the shared dial a `SelectionDial`
(`streamdeck/selection-dial.mts`) and draws `drawActiveGlow` while it holds it.

## The touch strip

The strip is two faces side by side. The right quarter is the **panel**, which
never changes what it is for; the left three quarters are the **stage**, which
shows whatever matters now.

```text
[ stage: 600 px — now playing, weather, notifications, dial readouts ][ panel: 200 px ]
```

### The panel

The panel always shows the time and date, a column of status icons, and a
volume bar down its right edge, filled from the bottom to the music level. It
belongs to the volume knob, the fourth dial, which sits beneath it: turning
that knob swaps the time for `VOLUME 45%` (or `VOICE 60%` while Assist is
live, `MUTED`, or `WAITING FOR AUDIO`), lights the bar cyan, and puts the time
back 2.5 s after the last detent. Nothing else on the strip moves, so turning
the volume never hides a notification or what is playing. **Tapping the panel
does nothing**: it is a readout, not a button. The time reads 24- or 12-hour
from `CLOCK_FORMAT` in `layout.mts`.

The panel is `screens/clock-panel.mts`, and the strip draws it into its own
200×100 surface beside the stage's 600×100 one. While `make provision` runs the
strip has no panel: provisioning mode darkens every key and gives the whole
strip to **UPDATING** (a turning amber arrow over a sweeping bar), or to a red
**UPDATE FAILED** once a task has failed. Keys and dials do nothing until the
run restarts it back into the app.

### Status icons

The column, top to bottom:

| Icon | Means |
|------|-------|
| Connection (wifi) | Red and pulsing while the network or Home Assistant is lost |
| Mic | Red and crossed out while the microphone is muted |
| Output (speaker) | Red and crossed out while the volume is muted; red and pulsing while the audio manager is unreachable |
| Source | What is feeding the speakers: `usb` while a computer is streaming to the USB-C gadget port, `cable` while aux is switched on, otherwise the house (Music Assistant through Home Assistant) |

Healthy icons sit dim; an outside input shows cyan. A loss also posts a stage
banner ("HOME ASSISTANT LOST"); recovery is silent, the icon simply stops
pulsing. A mute is red but steady, since it is deliberate rather than a failure.
USB counts only while audio is actually streaming: the VBUS-blocked port never
reports an unplug, so an idle connection and a missing one are
indistinguishable. During boot, while the stage still shows STARTING UP, the
column does not pulse: the start-up face is already saying what is pending. A
deployment without Home Assistant configured keeps the connection icon healthy
rather than flagging an integration that was never set up.

While the audio manager is unreachable, usually for the few seconds a deploy
or provision restarts it, the deck refuses every audio change rather than
queuing it. The output icon turns red and the `AUDIO LOST` banner shows the
moment the socket drops, not at the next health sample. Every audio key and
dial says it is waiting, and none of them moves. A press made then is lost, so
press again once the icon stops pulsing. On reconnect the deck adopts the
levels the manager restored, which is what lets a provisioned default win.

### The stage

Which of its **screens** the stage shows is decided by
`apps/controller/src/streamdeck/strip.mts`, in this order:

| Showing      | When                                               | What it looks like                                                  |
|--------------|----------------------------------------------------|---------------------------------------------------------------------|
| Dial readout | For 2.5 s after dial 1, 2 or 3 was last turned or pressed, or the whole time a key is mid-pick on the shared dial | The dial's name, its readout, and a bar for a dial with a level |
| Notification | While a message pushed from Home Assistant is live | Its heading and message on its own colour, with a draining time bar |
| Announcement | While the assistant's own media player is playing a clip Home Assistant sent it | "ANNOUNCEMENT" beside a pulsing megaphone on teal; the music is ducked underneath |
| Starting up  | During boot, until the network, audio manager, and Home Assistant have all connected (90 s at most) | "STARTING UP" over a row of the three subsystems: teal once connected, amber and breathing while still pending |
| Now playing  | A track is playing or paused                       | A play/pause button at the left edge, the track title and credit (scrolling only when too long, tap to reveal shuffle/repeat/back), and a position bar |
| Weather      | The player is stopped (nothing playing)            | The outdoor conditions: icon, temperature and a word, centred |

A hand on a knob wins over a live notification — feedback you cannot see while
turning is no feedback — and the notification comes back when the hold expires.
The volume knob is the exception, because its readout is the panel's.

A tap on the stage presses the dial beneath it (dials 1–3), unless the face
showing owns that spot — the now-playing buttons, the stopped-media pill — or a
notification is showing, in which case the tap acknowledges it.

Each screen is a class in `streamdeck/screens/`, the strip's equivalent of a
tile: it paints its whole surface — the 600×100 stage — and may run the same
`mount`/`unmount` lifecycle, watching an entity and asking for animation frames.
The resting face is three screens rather than one — `StartingScreen` while the
stack is still coming up, `NowPlayingScreen` while a track is playing or paused,
and `IdleScreen` (the weather) once the player is stopped. The controller starts
well before the audio manager and voice assistant are ready, so without the
first of those the opening face would read as broken rather than busy; it
latches off for good once everything has connected once, so a later outage is
reported as the fault it is. The strip is handed all three and shows the first
whose `applies()` returns true; all stay mounted, so the one not showing keeps
watching its entity and swaps the stage over the moment a track starts or
stops. `AnnouncementScreen` sits above the resting faces as an alert: it
applies while the LVA media player reports itself playing, which is the same
event that ducks the music, and steps aside for a dial hold or a notification
exactly as the resting faces do. `NowPlayingScreen` watches the media player
entity itself, so the stage keeps working on pages where no key happens to watch
it. Its title and credit are left-aligned; a title too wide for the text region
is drawn smaller, and scrolls once even the smallest size will not fit; a
playing track repaints once a second so its position bar creeps forward, since
Music Assistant reports a position once and then says nothing.

The left edge of the now-playing face carries the play/pause button — the glyph
is lit while playing — and tapping it runs on the Music Assistant player, exactly
as the media dial does. Tapping the track title swaps it for a transient row of
transport extras: a back button on the left that just dismisses the row, then
shuffle and repeat (off, then all, then one — its glyph lit whenever it is not
off, with a `1` while it repeats one). Shuffle and repeat reflect and set their
state the same way; the row also fades back to the title a few idle seconds after
the last tap.

`IdleScreen` is the resting face when the player is stopped: the current outdoor
conditions, read from the `weather.` entity it is given, rather than a "nothing
playing" placeholder. With no weather entity or no Home Assistant the stage is
simply dark, since the panel already has the time. Paused counts as playing
here — it keeps its track, so the stage stays on the now-playing face — and only
a genuinely stopped player falls through to the weather. If the player still
holds a track, a note pill at the left edge brings the now-playing face back.

A tapped button flashes — it lights and fades over about a fifth of a second —
so a press is acknowledged rather than only its result. This is as close to a
held "pressing" state as the strip allows: its LCD reports a tap only once the
finger lifts (there is no finger-down event for it), so the flash begins on
release rather than on touch.

What is playing comes from the Music Assistant player entity — Home Assistant is
the only thing that knows a title — so a deployment with no token shows
`NO MEDIA INFO` rather than pretending the room is quiet.

## Notifications from Home Assistant

An automation puts a message on the strip by firing the `smartamp_notify` event.
This is the one thing the controller learns from Home Assistant that is not an
entity: "someone is at the door" and "the washing machine has finished" are
moments, not states, and a helper entity per message would be a helper per
message.

```yaml
# Home Assistant automation
triggers:
  - trigger: state
    entity_id: binary_sensor.front_doorbell
    to: 'on'
actions:
  - event: smartamp_notify
    event_data:
      title: FRONT DOOR
      message: SOMEONE IS AT THE DOOR
      color: '#b71c1c'   # optional, the banner colour
      seconds: 10        # optional, how long it stays up (default 8, max 120)
```

Only text is required, and either field will do: with just a `message` the banner
has no heading, and with just a `title` that line *is* the message. Messages
queue rather than overwrite, so a doorbell during the laundry banner still gets
its own time on the strip, and a message's clock starts when it reaches the strip
rather than when it arrived. Tapping the strip acknowledges the one showing and
lets the next through; anything fired while the controller is disconnected is
missed rather than delivered late, which is the right behaviour for a doorbell.

Nothing needs configuring on the Pi: the event name is compiled in
(`apps/controller/src/home-assistant/notifications.mts`) and the existing
Home Assistant connection carries it. To try one without a Pi, run
`make playground` and use its notification buttons.

## Standby and sleep

The amp has two resting states below awake, driven by one controller and shown
by one field — `state.panel`, one of `lit`, `dim`, and `off`:

**Standby** is about your hands, not the room. Three minutes after the last key
press, dial turn, strip tap, or live Assist pipeline, the panel dims to a
quarter of its brightness — music can still be playing; the strip stays
readable. It is a display state only: the audio manager is not told, and its
[idle teardown](configuration.md#audio) follows the
quiet spell on its own, on this unit as on one with no deck.

A dimmed panel holds still. Every animation pauses where it stood — the
scrolling title, the fan's spin, the voice pulse, a flashing fault icon — so
there is no movement in the corner of your eye in a dark room, and each resumes
from that point rather than jumping when the light comes back. What the faces
*say* stays current: a state change still repaints, and the strip keeps its
clock honest on the minute. The first touch on a dimmed panel is spent waking
it, exactly as on a dark one, so a key you press without being able to read it
does nothing until you press it again.

**Sleep** is about the room. Five minutes after the presence sensor reads
`off` — or at once when the POWER key's SLEEP choice on the SETTINGS page or the
Pi's power button forces it — the panel switches off, and with
`smartamp_sleep_usb_power_off` set the Pi also cuts VBUS on its USB ports:
the Stream Deck and ReSpeaker power down entirely, about two watts. The wake
word is off while the amp sleeps, which is the point — there is nobody in the
room to say it.

Waking from sleep, in the order you will meet them:

| Wakes the amp                        | Notes                                                         |
|--------------------------------------|---------------------------------------------------------------|
| The presence sensor turning `on`     | Walking back in; everything is powered before you reach it    |
| The board's power button (Pi 5)      | Its shutdown meaning is disabled by provisioning; a press wakes a sleeping amp and forces sleep on a waking one. A Pi 4B and a Pi Zero 2 W have none, and keep stock power-key handling |
| A key press                          | Only when USB power stays on; **the first press on a dark or dimmed deck only wakes it**. On a Pi 4B with the USB power cut there is no button either, so presence is the only wake. A Pi Zero 2 W cannot cut USB power at all, so a key press is always a wake there |

A forced sleep holds while you remain in the room; leave and return (or press
the power button) and it wakes as usual.

Sleep fails towards a lit panel in every direction. An unreachable Home
Assistant, a sensor that has never reported, one reporting `unavailable`, an
LED-only unit, and a deployment with no `home_assistant_url` at all each mean
the amp never sleeps on its own: a dark panel you cannot explain is worse than
a lit one you did not need. Standby needs no sensor and still dims.

A notification pushed while the deck is dark waits in the queue rather than
lighting an empty room, and is on the strip when you walk back in.

The timings, the presence entity, and how far the panel dims are compiled in,
in `apps/controller/src/streamdeck/layout.mts`:

```ts
export const SLEEP = {
  presence: HA.presence,             // clear this to keep the deck lit permanently
  standbyMilliseconds: 3 * 60_000,   // idle time before dim
  sleepMilliseconds: 5 * 60_000,     // empty-room time before panel + USB power off
  dimPercent: 25,                    // dimmed brightness, as a percentage of the lit level
} as const
```

The policy itself is `streamdeck/sleep.mts`; the renderer follows `state.panel`
exactly as it follows a deck being unplugged, and `control-surface.mts` maps the
same field onto the USB power switch. To
watch the standby half without a Pi, run `make playground`: it dims after
thirty idle seconds, draws the deck dimmed, and logs the touch that wakes it.

## Auto brightness

The panel follows the room rather than a level you set.
`streamdeck/auto-brightness.mts` watches a Home Assistant illuminance sensor
over the same WebSocket the rest of the deck reads and maps its lux onto the
panel's brightness on a log scale — the eye reads light logarithmically, so the
notch between an unlit room and a lamp is worth as much of the range as the one
between that lamp and full daylight. Every reading lands on a 5% notch: an unlit
room settles at 15%, a lit one somewhere in the seventies, and daylight at 100%.
The SETTINGS page's `BRIGHTNESS` key reads out the level it picked, and is where
the following is tuned or switched off.

The sensor moves all day and reports every step of it, which the panel must not
follow blink for blink. Two rules keep it still:

- a small change waits — at most one every 60s, and a burst of readings
  collapses into one write of the last of them
- a jump of 20 points or more is the room's lights going on or off, and lands at
  once

A dark panel writes nothing at all, and takes the newest reading whole when it
wakes. Sleep and the lights are the same moment — the amp wakes as you walk in,
and so do the lamps — so waking lights at the level the room is at now rather
than easing up from the one an empty dark room left behind.

It fails towards leaving the panel be: an unreachable Home Assistant, a sensor
that has never reported, or one reading `unavailable` means the brightness
simply stops moving at whatever it last was (40% from cold). Standby still dims
that to a quarter, so the two compose — auto brightness picks the lit level, and
sleep decides how much of it the panel shows.

### Tuning it from the deck

The one number that has to be found rather than reasoned about is `brightLux` —
what counts as a fully lit room here — because the same lamps read differently
in every room, and the curve is only as good as that end of it. The
`BRIGHTNESS` key lends the dynamic dial to it: press to arm, turn to step
through 20, 50, 100, 150, 200, 300, 400, 500, 650, 800, 1000, 1250, 1500 and
2000 lux (crowded near an unlit room, opening out towards daylight, because
that is how the eye reads it), and the panel answers each notch at once instead
of waiting for the settle. The strip reads `FULL AT 500 LX`. Lower it and the
room reaches full brightness sooner; raise it and the panel stays dimmer for
longer.

A second press — the key or the knob — switches the following off. The caption
reads `MANUAL`, the face dims, the sensor stops writing anything, and the same
dial now steps the panel itself in 5% notches, floored at 5% so the deck can
never be dialled dark with no way back. Press again to hand it back to the
sensor, which takes the current reading whole. A unit with no illuminance
sensor configured is manual only, and the key stays on `MANUAL`.

Neither is remembered: both are live tuning, so a restart returns to the
compiled-in curve with auto on. Settle on a `brightLux` at the deck, then bring
that number back to `layout.mts` to keep it.

The sensor and the curve are compiled in, in
`apps/controller/src/streamdeck/layout.mts`:

```ts
export const BRIGHTNESS = {
  illuminance: HA.illuminance,   // clear this to leave the panel manual-only
  minPercent: 15,                // an unlit room
  maxPercent: 100,               // at or above brightLux
  brightLux: 500,                // the lux the panel is fully lit at; the dial tunes this
  jumpPercent: 20,               // a change this big lands at once
  settleMilliseconds: 60_000,    // the shortest spell between smaller changes
} as const
```

To watch it without a Pi, run `make playground`: it runs the same policy against
the real sensor on a five-second settle, the `BRIGHTNESS` key shows the level
and takes the same presses, and every change is logged as `panel brightness N`
in the deck log.

## Remote tiles from another computer

With `remote_tiles_enabled` set and a `REMOTE_TILES_TOKEN` in the Pi's secrets
file (see [configuration](configuration.md#remote-tiles)), the layout gains a REMOTE page
of six empty sockets and the controller listens on `remote_tiles_port` for
WebSocket clients on the LAN. A client — a Slack watcher on a desktop, a build
monitor, anything that can speak a few lines of JSON — pushes a face onto a
socket and gets the presses back; it never touches the deck itself, which stays
owned by the controller the same way it does for Home Assistant.

The whole protocol is five messages. The first thing on a new connection must
be the token, or the controller closes it:

```jsonc
// client -> controller
{ "type": "hello", "token": "<REMOTE_TILES_TOKEN>" }
{ "type": "tile", "slot": 0, "label": "SLACK", "color": "#4a154b",
  "image": "<base64 PNG>" }                    // set or replace a face
{ "type": "clear", "slot": 0 }
{ "type": "notify", "title": "SLACK", "message": "DM FROM SAM",
  "color": "#4a154b", "seconds": 8 }           // a touch-strip banner, exactly
                                               // as smartamp_notify above
// controller -> client
{ "type": "welcome", "slots": 6 }
{ "type": "press", "slot": 0 }
{ "type": "error", "message": "..." }          // the offending message was ignored
```

Slots are numbered 0–5 in reading order across the page. Everything but the
slot is optional on a `tile`: the image (any size; drawn to fill the 120x120
key, with the caption bar over its foot when a `label` is sent too) or just a
`color` and `label` like any other key. A face lives exactly as long as the
connection that pushed it — a client that disconnects or crashes takes its keys
with it, so the page can never show stale tiles.

`tools/remote-demo` is a runnable example client for the control computer:

```sh
pnpm --filter pimus-remote-demo start -- --token=<REMOTE_TILES_TOKEN>
```

It puts an unread-message badge on slot 0 that grows every few seconds,
clears when the key is pressed, and raises a strip banner in reply.

## Changing the layout

Edit `apps/controller/src/streamdeck/layout.mts`, then `make deploy-controller`.
The layout is built by `createLayout(services)` and its `pages` and `dials` are
ordinary TypeScript. Place a tile in a grid cell with
`key('LABEL', '#colour', binding)`, or drop in a dynamic tile such as
`new TimerTile(ha, clock, {…})` — each tile is handed only the domain services
it uses, not a bag of all of them. Add a page by adding another `{ name, grid }`
entry to `pages`; each page's `grid` is a 2×4 array (the top row of four keys,
then the bottom, with `null` for a blank cell), and its short `name` is what the
page dial reads out.

## Adding a new action

1. Add an entry to the relevant table in `apps/controller/src/actions/catalog.mts`.
2. For a voice or Home Assistant action, declare its `run` behaviour in the
   catalog entry itself. The compiler requires this — a catalogued action with
   no behaviour fails the build.
3. Document it in the table above.
4. Bind it in `apps/controller/src/streamdeck/layout.mts`.
5. Run `make test`.
