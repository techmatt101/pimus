# Stream Deck controls

Every action a Stream Deck key or dial can perform, and where to change the
layout.

- **The layout** — which key and dial does what — lives in
  `apps/controller/src/streamdeck/layout.mts`, which lays out `HOME`, and one
  module per `HOME` feature beside it in `streamdeck/features/`. These are the
  files you edit. They are TypeScript, so they are type-checked and you can use
  the binding builders in `streamdeck/bindings.mts` and ordinary variables to
  keep them readable.
- **Which Home Assistant entities** the keys drive is the unit's `room` block
  in its `ansible/inventory/host_vars/<hostname>.yml`, plus the house-wide
  `house` block in `group_vars/all.yml` (see
  [configuration](configuration.md#room-entities)). The layout builds only what
  the room lists.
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
has a deck. A mistyped action name is a compile error, so `make test` rejects
any key or dial the catalog does not understand before it can ship.

To see a change before it reaches the Pi, run `make playground`: it runs the
real controller on this computer against fake hardware and draws the deck,
pressable, in a browser. See [playground](playground.md).

## Hardware

The Stream Deck+ has an **8-key grid** (4 columns × 2 rows), **4 dials**, and an
800×100 **touch strip** above the dials. Each dial binds three separate actions:
`left` (counter-clockwise), `right` (clockwise), and `press`. Pressing the strip
above one of the first three dials triggers that dial's `press` action — unless
a notification is showing, in which case the tap acknowledges it, or a timer is
ringing, in which case the tap silences it; the panel
above the fourth, the volume, ignores taps (see [The touch
strip](#the-touch-strip)).

## Pages

`HOME` holds the voice and calendar keys alongside six folder keys. A folder
key shows a summary of its feature and opens its page. The top-left key goes
back.

```text
HOME     [ Voice   ][ Music ▸  ][ Calendar ][ Remote ▸ ]
         [ Timer ▸ ][ Office ▸ ][ Home ▸   ][ System ▸ ]

OFFICE   [ ← ][ Lights ▸ ][ Climate ▸ ][ Fan ▸ ]
         [ PC ][ Desk ▸ ][ Blinds ▸ ][ ]
DESK     [ ← ][ ][ ][ ]
         [ Sit ][ Stand ][ ][ ]
FAN      [ ← ][ Speed 1 ][ Speed 2 ][ Speed 3 ]
         [ Speed 4 ][ Speed 5 ][ Off ][ ]
BLINDS   [ ← ][ ][ ][ ]
         [ 0% ][ 50% ][ 100% ][ ]
LIGHTS   [ ← ][ ][ ][ ]
         [ Day ][ Tron ][ ][ ]
CLIMATE  [ ← ][ Room ][ ][ ]
         [ Mode ][ ][ ][ ]
TIMER    [ ← ][ Start ][ Cancel ][ Resume ]
         [ 10 ][ 15 ][ 30 ][ 1 Hour ]
MUSIC    [ ← ][ Play on ][ Clear ][ ]
         [ Fav 1 ][ Fav 2 ][ Fav 3 ][ Fav 4 ]
HOUSE    [ ← ][ ][ ][ ]
         [ Door ][ Printer ][ ][ ]
REMOTE   [ ← ][ 0 ][ 1 ][ 2 ]
         [ 3 ][ 4 ][ 5 ][ ]
SYSTEM   [ ← ][ Mic ][ Aux ][ USB ]
         [ Wi-Fi ][ ][ Trim ▸ ][ Power ▸ ]
POWER    [ ← ][ Sleep ][ Reboot ][ Shut down ]
TRIM     [ ← ][ ][ ][ ]
```

That is the office, whose room lists everything. Captions are in mixed case;
the rest of this page names a folder by its page name in capitals (`LIGHTS`)
and a key by what it does. A room that lacks a feature
gets a blank key in that position, so a key never moves between units: no
`lights` or `scenes` blanks LIGHTS, no `radiator` blanks CLIMATE,
no `satellite` blanks TIMER, no `house.calendar` blanks CALENDAR, and no
`house.cameras` blanks the HOME folder key. The OFFICE key is blank when the
room has none of LIGHTS, CLIMATE, `desk`, `pc`, `fan`, and `blinds`; no
`desk`, `fan`, or `blinds` blanks DESK, FAN, or BLINDS. Inside a folder the
same holds per key and per dial: a room with lights and no scenes has a blank
bottom row in LIGHTS. CLIMATE's `MODE` sits
directly above the dial that turns the same radiator, and steps the
radiator to its next mode (off, auto, heat) exactly as pressing the HEAT dial
does, with a dot per mode the thermostat offers and the current one lit.
DESK, FAN, and BLINDS work alike: each is a folder of presets and nothing
else, with no dials, and the preset the device is at is lit. DESK has the
desk's stored heights (`SIT`, `STAND`). FAN has its five speeds, 20% apart
(the fan's own step), and `OFF`. BLINDS has `0%` (closed), `50%`, and `100%`
(open), each drawn with the blinds at that height; a preset within 5% of where
the blinds report counts as there. LIGHTS puts its scene presets along the
bottom row. Each of these keys draws on, off, and unknown. SYSTEM is always there, and MUSIC whenever there is a player: PLAY ON is
blank when only one of `house.speakers` and the room's `player` is listed,
since that one is then the only choice.

`REMOTE` exists only on a unit with remote tiles enabled; its slot on `HOME` is
blank otherwise. While no companion or client is connected the key is greyed
out with a line through its icon, and pressing it does nothing. `OFFICE`
gathers the room's own devices: the LIGHTS, CLIMATE, FAN, DESK, and BLINDS
folders, and the PC. The `HOME ▸` key opens the `HOUSE` page, whose
bottom row is `house.cameras`, one key each (see [the
strip](#the-strip--stripbinding)); in code its page is `HOUSE`, since `HOME` is
the top page. `LIGHTS`, `CLIMATE`, `FAN`, `DESK`, and `BLINDS` open from `OFFICE`, and `POWER` and `TRIM`
from `SYSTEM`. Back returns to the parent folder.
MUSIC's bottom row is the first four of Music Assistant's favourite playlists,
by name, each key captioned with its playlist's name; star a playlist in Music
Assistant to put it there. They are read again each time the folder opens, a
slot with no favourite to fill it is a blank key that does nothing, and while
the favourites cannot be read (Home Assistant or Music Assistant unreachable)
the four draw unknown, a grey `?`.
`TIMER` on `HOME` opens its folder, except while a timer is ringing, when a
press silences it.
`CALENDAR` shows the current or next event of `house.calendar` in Home
Assistant in three lines: a calendar icon and when, the time, and the title.
The icon is Hugeicons' `Calendar03`, a grid of days, because the set's
`Calendar01` prints a date (17) that reads as today's. An upcoming event
reads `TODAY` (in amber), `TOMORROW`, its weekday within the week, or its date
(`FRI 25 DEC`) further out, over its start time or `All day`; one in progress
reads `NOW`, over `till 8 pm` or `All day`, on a brighter key. It shows no
date it could be mistaken for today's. The key reads `NOTHING ON` and `Free`
when the calendar is empty and `?` when it is unavailable, and redraws at
midnight so `TOMORROW` becomes `TODAY`.
`PLAY ON` in `MUSIC` chooses which Music Assistant player
every music control acts on — the playlists, `CLEAR`, the media dial, and the
track and transport on `HOME`: `HOUSE`, the house's dynamic speaker group
(`media_player.house_speakers`), or `THIS AMP`, the amp's own player, which is
the room's `player` (`office-amp`'s is `media_player.office_amp_voice`). A
restart goes back to `HOUSE`. Every key acts on one press: nothing arms a dial or waits for
a second press, so `SHUTDOWN` and `REBOOT` act at once, and being inside a
folder is their only guard.

### Folder controls

**The first three dials are whatever the stage shows above them.** On `HOME`
the stage shows the resting face, the track or the weather: with a track
showing, the first dial is the media dial (turn to skip, press to play or
pause), and with the weather it does nothing; the second and third do nothing
on `HOME`. Inside a folder the stage shows the folder's controls, one zone per
dial, each with its name, its value and a bar, and the dials beneath turn them —
unless the resting face already puts every one of those controls over its dial,
in which case it stays. So a folder with no controls of its own (`HOUSE`,
`POWER`, `REMOTE`) keeps the track or the weather, with that face's taps and
dial, and `MUSIC`, whose only control is the media dial, keeps the full
now-playing face while a track is showing and falls back to its `MEDIA` zone
only when nothing is, so the knob can still start playback:

| Folder | Dial 1: turn / press | Dial 2: turn / press | Dial 3: turn / press |
|---|---|---|---|
| `TIMER` | the length of a new timer / start it | the running timer's time remaining, its bar draining (blank with no timer) / — | — |
| `LIGHTS` | brightness / light on and off | colour temperature, 2000–6535 K, its bar drawn in that colour / — | — |
| `CLIMATE` | heat target in the thermostat's 0.5° steps / next mode (off, auto, heat) | — | — |
| `MUSIC` | media: skip / play or pause (on the now-playing face while a track shows) | — | — |
| `SYSTEM` | the panel's brightness (see [auto brightness](#auto-brightness)) / auto or manual | the voice level | the amp ceiling, 70–100% |
| `TRIM` | the first source's trim | the second's | the third's |
| `HOUSE`, `POWER`, `REMOTE` | the resting face's: the media dial while a track shows | — | — |

`TRIM`'s dials follow the sources the audio manager lists, in order
(`SENDSPIN`, `AUX`, `USB` on the office amp), so a unit offers exactly the
sources it has and the zone of a missing one stays blank. The fourth dial is
the volume on every page. A notification or an announcement on the stage does
not change what the dials do, and a tap on the stage presses the dial beneath.

In code, a resting face answers `controls()` with what it puts over the dials
(`NowPlayingScreen` gives the media dial) and a folder page lists its
`controls` in its feature module (`streamdeck/features/`); `TouchStrip` shows
the folder's controls only when one of them is not already the resting face's
at the same dial, and `TouchStrip.controlAt(index)` answers the control under
each dial from whichever is showing, so the three `StageDial`s simply ask it. The colour
temperature control is `dials/light-temperature.mts`; a control colours its bar
through `levelColor()`.

A folder key shows its icon, one headline reading beside it, and one short
line underneath — the thing you most want to know, not everything inside. Its
background carries the state too: it fills from the bottom like a gauge where
there is a level, and takes the colour of the thing itself where it has one.

| Folder | Headline | Line beneath | Background |
|---|---|---|---|
| `LIGHTS` | `ON`, `60%`, `OFF` | the colour temperature, `2700 K`; the scene most recently applied when the light is off | fills to the brightness, in the colour of the light's temperature (or the colour it is set to); dark when off |
| `CLIMATE` | the room temperature | `Set to 19.0°`, or `Heating off` | coloured by how warm the room is, blue through green to red; brighter, with a flame, while the radiator is heating |
| `MUSIC` | — | the track, `Paused`, or `Stopped` — a state, never a transport glyph (the strip shows the action) | lit while playing, dark when stopped; the track's cover in place of all of it while there is one (below) |
| `DESK` | the desk's height, `115 cm` | the preset it rests at, `Stand`; `Moving` while it travels | none; solid amber while it travels |
| `FAN` | the speed, `3`, or `OFF` | `Speed 3 of 5` | lit while running, dark when off |
| `BLINDS` | how far open, `50%` | — | lit while open, dark when closed; its icon the blinds open, half, or closed |
| `HOUSE` (the `HOME ▸` key) | — | — | just its icon |
| `REMOTE` | — | — | just its icon, for now |
| `SYSTEM` | — | — | just its icon: the brightness is the folder's first dial, and a muted microphone is on `VOICE` beside it |

While the chosen player is playing or paused and reports a cover
(`entity_picture`, which Music Assistant gives as its own image proxy URL),
`MUSIC`'s key is that cover, filling the key under its caption, darkened with a
pause symbol while paused. It falls back to the face above while the cover is
loading, when the player is stopped, or when the picture cannot be fetched. The
key is a `MusicTile`, wrapping the plain folder face.

`OFFICE` is another exception: its key is a `SummaryTile`, a small grid of its
children laid out as the page is: LIGHTS, CLIMATE, and FAN on top, then PC,
the desk, and BLINDS. Each one is an icon drawn in that device's colour, with
a soft glow, while it is on (the light in its own colour, the fan cyan, the PC
indigo, the desk blue while raised above its lowest preset), grey while off,
and faded while Home Assistant cannot say. BLINDS is the one that does not
glow: its icon is the blinds open (rolled up), half down, or closed (slats to
the sill), always in the same light grey. CLIMATE's
place shows the room temperature instead, coloured by how warm the room is
and glowing while the radiator is heating. A device the room lacks leaves its
place empty. While the desk travels, its icon and the whole key turn amber, as
the preset keys do.

An unreachable Home Assistant reads `?`. A folder key carries a small arrow at
the right of its caption, which is how to tell it from a key that acts; `TIMER`
on `HOME` carries it too, since it opens a folder. What a folder shows is its
`status` in its feature module: `headline`, `detail`, `tone`, `level` and
`color`, each optional. `tone` sets how bright the key is — `active` full,
plain a little shaded, `off` dark — with or without a `level`, so a gauge
filled to the same height still reads lit or resting.

There is no scrolling between pages and no history: a page is opened by name
(`TileHost.openPage`), a folder key names the page it opens, and a back key
names the page it returns to. The deck goes back to `HOME` when the panel dims
after three idle minutes or switches off. The `REMOTE` page stays selected
through dimming and sleep, and the controller restores it if the Pi shuts down
and starts again. Use its Back key to return to `HOME`.

A page is a 2×4 array laid out like the panel — the top row of four
keys, then the bottom — so you read where each tile sits directly. Any cell may
be `null`; it renders blank.

### Levels

Every gain between a player and the speakers, in the order sound crosses them,
answers "why is this input louder than that one" without reading the status
file over SSH: the music level is the volume dial, the voice level is
`SYSTEM`'s second dial, the amp ceiling its third, and each source's share is a
dial in `SYSTEM`'s `TRIM` folder.

`AMP CEILING` is the HiFiBerry's `Digital` control — the hardware ceiling
under every gain the manager holds, and the speaker protection: whatever
escapes the software gains cannot reach the amplifier above it. It boots at
`hifiberry_output_volume_percent` and `SYSTEM`'s third dial moves it from there, between
70% and 100%, for a room whose amp is too quiet at music 100% or too loud a
backstop. It is not a day-to-day volume: its scale is about a decibel a point,
a reboot puts the inventory value back, and each move shifts the echo path the
microphone array cancels against, so the AEC re-converges on the next thing it
hears. Set it and leave it; make a change that should stick in `host_vars`.

The amp's Home Assistant device page has **Volume** and **Voice level** sliders
that adjust the same music and voice levels as the dials. The **AUX** and **USB**
switches under **Configuration** follow the corresponding `SYSTEM` keys.
See [the amp's Home Assistant device](configuration.md#the-amps-home-assistant-device).

The music and voice levels are the two the audio manager holds. While the
volume mute is on the music level still reads where the dial left it, because
the mute is a gain beside the level; the panel's output icon is what says
muted.

Each source's trim is its share of the music level, for balancing them so
switching source does not change how loud the room is. Before the audio manager
has answered a trim reads `?`, and while the manager is unreachable it reads
`WAITING FOR AUDIO` and does not move. Trims sit at 100% unless inventory says
otherwise. A trim moved here is saved on the audio manager's clean exit and
restored before playback on a service restart, unless inventory has moved that
trim's default since. Reboot returns to `smartamp_sendspin_volume_percent`,
`smartamp_aux_volume_percent`, and `smartamp_usb_volume_percent`, so settle on a
number by ear and then bring it
back to inventory, exactly as the panel's `brightLux` works.

## Tiles

Every key face is drawn the same way. `drawBackground` (`tile.mts`) fills it
with a radial glow of the key's colour, lighter where its icon sits and darker
at the corners. `drawCaption` lays a band over the bottom 28 pixels that grades
from 35% to 85% black and writes the caption on it in Barlow Condensed Medium,
in mixed case: write a caption as it should read (`Wi-Fi`, `Shut down`, `PC`),
never in capitals for style, since nothing changes its case. The renderer
rounds every key's corners (`roundCorners`, 8 pixels) after the tile draws,
so a tile never rounds its own. The strip keeps its own style, capitals
included.

Each key is a **tile** — a class implementing the `Tile` interface, one class
per file in `apps/controller/src/streamdeck/tiles/`. A tile owns what pressing
it does and how it draws its 120×120 face. Tiles are created by the layout
factory (`createLayout(services)`) with the controller's services injected, so
a tile carries its behaviour with it instead of handing a description to a
central dispatcher:

- `ActionTile` (`tiles/action-tile.mts`) is the default: a fixed label and
  colour that runs one binding — what a press does and, for a voice action or
  an audio route, the catalog indicator the key lights up with (see below) —
  built by `voiceBinding`, `routeBinding`, `panelBinding`, `haBinding` and
  `playerBinding` in `streamdeck/bindings.mts`. So most keys need nothing more
  than `key(model, 'Label', '#colour', binding)` in a feature module. A last
  argument gives it an icon above the caption — one name, or an `{on, off}`
  pair it swaps as the indicator reads active, which is how MIC strikes its
  microphone through:
  `key(model, 'Mic', '#263238', voiceBinding(lva, model, 'mic_mute'), {on: 'micOff', off: 'mic'})`.
  A key that only acts (no indicator: a scene, `START`, `SLEEP`, `CLEAR`) draws
  its glyph white, or dark on a background too light for white to read, such
  as an amber scene. A toggle (MIC, AUX, USB) draws it white while on and slate
  while off, which is the only place slate means anything; the unavailable grey
  is for a unit with no such route.
- A key that needs richer behaviour or stateful rendering is its own `Tile`
  class built on the injected services, one class per file. New dynamic keys
  (icons, per-state styling, animation) belong in their own class rather than
  in the shared renderer. The set today:

| Tile               | What it is                                                                                                                                                                                                                                                                                                                                                     |
|--------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `VoiceTile`        | Start Assist, or cancel the pipeline already running. The face follows the pipeline state with the same colours as the ReSpeaker ring: cyan expanding rings while listening, a cyan orbiting spinner reading `Heard you` while the request is being transcribed, a purple orbiting spinner while thinking, a white pulse while speaking, a red pulse on a pipeline error, and a dimmed `Offline` face while LVA is unreachable. With the microphone muted and no pipeline running it turns the ring's muted red, with a struck-through microphone captioned `Muted`; a press still starts Assist. A ringing timer belongs to `TimerTile`, not this key.                                                                                                                                                                                                                                                                       |
| `PlaylistTile`     | One slot of `FavouritePlaylists` (`streamdeck/favourite-playlists.mts`), which reads Music Assistant's favourite playlists through its `get_library` action (`home-assistant/music-library.mts`) whenever the folder opens: a press plays the slot's playlist on the Music Assistant player, and the key is lit while the player reports that playlist back. It shows the playlist's cover art (the `image` Music Assistant lists it with) under its name, glowing teal while it plays, and the plain playlist icon until the cover arrives or when there is none. An empty slot is blank; an unread one draws unknown. MUSIC's bottom row. |
| `MusicTile`        | The MUSIC folder key on HOME: the playing or paused track's cover, from the player's `entity_picture`, and otherwise the plain folder face it wraps. Covers for both keys come through one `Artwork` cache (`streamdeck/artwork.mts`), which fetches each URL once, keeps the sixteen most recent, and repaints the key that asked when one arrives. |
| `StatusTile`       | A key that summarises something: an icon, a headline and one line of detail the layout supplies (`status`), on a background that fills to a level and takes a state's colour. Given a `page` it is a folder key — a small arrow by its caption, and a press opens that page; without one it is a reading, like `ROOM` on CLIMATE. It watches the entities its status reads, so Home Assistant keeps reporting them while the key shows. |
| `SummaryTile`      | A folder key that shows each of its children at a glance: up to six glances, three to a row, each an icon (or a short text, like CLIMATE's temperature) drawn in its own colour while on, grey while off, and faded while unknown. The feature supplies the glances; the key watches every entity they read. The `OFFICE` key. |
| `BackTile`         | The top-left key of a folder: a back arrow captioned with the page it returns to. |
| `EntityToggleTile` | A Home Assistant on/off key: an icon, an optional `spin`, `level`, or `steps`, and a caption that reads its own state. Its service comes from the entity's own domain; a key for something that reports a state but cannot be switched takes a `press` binding instead, which is how `PC` reads a device tracker and presses the wake-on-LAN button, and how CLIMATE's `MODE` steps the thermostat's mode, drawing a dot per mode in place of the bar (`steps`). CLIMATE's `MODE` and OFFICE's `PC` are two of them; `PC` is captioned just `PC`, and its icon glows (`glow`) while the PC is on. |
| `PresetTile`       | One setting of a device: an icon, the setting as a reading (`60%`), and its name. A press sends the device there; the key is lit while the device reports it, and draws unknown while it cannot say. FAN's speeds and BLINDS' positions. |
| `DeskPresetTile`   | One stored desk height (`SIT`, `STAND`): the height it moves to, lit while the desk rests there. A press sends the desk there; while it is travelling the key turns amber, captioned `STOP`, and any press stops it. |
| `TimerTile`        | The amp's assistant timer, whichever way it was set: a draining ring and a countdown, named if the timer is; with no timer, just the timer icon. It carries the folder arrow, because a press opens the `TIMER` folder — except while the timer is ringing, when the key turns red with a warm glow, reads `STOP`, and a press silences it. |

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
blind or switch, turning a folder's dial, changing the radiator's mode, and
the strip's play/pause and shuffle all draw the result at once — a
prediction. A key marks its prediction with a small turning arc in its top-right
corner; the strip stays plain and simply shows the predicted value.

A prediction stays on show until Home Assistant reports a state that agrees
with it: the same state, and every attribute the command predicted (within one
percent, because a colour temperature sent in kelvin is reported back through
mireds). That report is what the key then shows. Any other report in the
meantime is an earlier command landing, or a group whose lamps have not all
arrived, and stays off the screen — which is what keeps a reading from dropping
back to a level the hand has already left while a knob is turning. It is not
hidden for long: two seconds after the first report that disagrees, with no
agreeing one since, the key shows what Home Assistant says, so a light that
settled somewhere else or a blind stopped part-way is seen rather than covered
up. With no report at all, the key goes back after ten seconds to the last
state Home Assistant did report, so a dropped command never leaves a key
claiming something the house did not do. Predictions live in
`home-assistant/predictions.mts`; what each
command predicts is beside it in the catalog. A key that only sends something
with no state to read back — a scene, the desk presets, wake-on-LAN — predicts
nothing and shows no arc.

Tiles have a lifecycle. `mount(host)` is called when a tile becomes visible on
an attached deck and `unmount()` when its page navigates away or the deck
disconnects. While mounted a tile may keep its own state, subscribe to the
`ControlModel` (`state.mts`) or watch Home Assistant entities to react to
changes, and call `host.invalidate()` to repaint just its own key. Ordinary
repaints are event-driven — a model change repaints at once, and any further
changes within the next 50 ms are gathered into one pass behind it.

A tile never runs a timer of its own. After each draw the renderer asks the
face what it needs next, and keeps the one clock every key and the strip share
(`streamdeck/frames.mts`):

- `animationMilliseconds()` — the face is moving and wants repainting at this
  interval. Answer with one of the two shared rates in `FRAMES`: `motion`
  (33 ms) for something that travels — a spinner, the fan, a scroll — and
  `pulse` (66 ms) for something that fades in place. Asked only while the panel
  is lit. Frames land on multiples of the period on the wall clock, so every
  face at one rate is painted in the same pass, and a face that cannot keep up
  drops frames rather than falling behind.
- `tickMilliseconds()` — how long until what the face *says* is out of date:
  the next minute, the next second of a countdown. Honoured on a dimmed panel
  too.

Because the question follows the draw, the answer always matches what was just
painted: a key that drew its pending spinner is asked while the command is
still pending. `VoiceTile` answers while a voice pipeline is live and
accumulates the `deltaTime` its `draw(surface, deltaTime)` is handed into its
animation phase; `TimerTile` answers with the time to its countdown's next
second. `draw` takes only the surface and that delta — a tile reads the live
state it paints from directly (the services it holds), never a passed-in
context. Every subscription must be dropped in `unmount`.

To see what the deck is costing, run the controller with
`SMARTAMP_LOG_LEVEL=debug`: every ten seconds it was painting, the renderer
logs how many faces it painted, how many of those differed enough to be written
to the deck, and the slowest write. If the slowest write is longer than a
motion frame, raise `FRAMES.motionMilliseconds`.

## Voice actions — `voiceBinding`

Sent to the Linux Voice Assistant peripheral socket. Each one's behaviour and
key feedback is its entry in the catalog's `VOICE_ACTIONS`;
`voiceBinding(lva, model, name)` binds one, and a name the catalog does not
hold is a compile error.

| Command         | Effect                                                                     |
|-----------------|----------------------------------------------------------------------------|
| `listen_toggle` | Start a voice pipeline, or cancel the one already running. The VOICE key.  |
| `mic_mute`      | Toggle the microphone mute. Tracks the mute state reported by LVA.         |

```ts
key(model, 'MIC', '#263238', voiceBinding(lva, model, 'mic_mute'), {on: 'micOff', off: 'mic'})
```

`listen_toggle` sends LVA's `start_listening`, or `stop_pipeline` while a
pipeline is running. Silencing a ringing timer is `stop_timer_ringing`, sent
straight down the socket by the TIMER keys (see [Timers](#timers)); it has no
catalog entry, because it has no state to track and no key feedback.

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
countdown up mid-air, or set one from the `TIMER` folder — turn the first dial to
the length and press it (or `START`), or press one of the presets on the
folder's bottom row, which start 10, 15, or 30 minutes or an hour at once — and
it announces and rings on the amp exactly as a spoken one does. `CANCEL` ends every timer running on the amp (Home Assistant refuses to
cancel "the" timer once there are two) or silences a ringing one, and `RESUME` restarts one a voice command paused.

The reading comes from the voice socket, which reports a timer when it starts,
changes, or rings rather than ticking — so the key derives the rest against the
clock and repaints itself twice a second, and inside the `TIMER` folder the
stage reads the same countdown over the second dial. That key and that folder
are the whole of a running timer's display: it does not light the ReSpeaker
ring and does not take the panel's date line. A ringing timer also takes the
stage (see [the stage](#the-stage)), where a tap anywhere silences it. Starting, cancelling, and resuming go
the other way, through Home Assistant's timer intents, because Home Assistant
owns the timer and the satellite only mirrors it. Silencing a ring is the
exception: that goes straight down the voice socket as `stop_timer_ringing`, so
the room falls quiet on the press rather than a round trip later.

Three details come from the launcher adapter rather than the pinned upstream:
whether the timer is running or paused, the instant a reading was taken (so a
countdown stays honest when the socket replays state to a reconnecting
controller), and a distinct `timer_cancelled` event. Upstream reports a
cancelled timer as an update with no time left, which reads as a countdown at
zero, and then an `idle` that also ends every voice pipeline; clearing the key
on every `idle` would wipe a perfectly good countdown off it each time you asked
the assistant something. The adapter turns that update into `timer_cancelled`,
in its place, so the key clears on a cancel and only on a cancel.

## Music volume — the volume dial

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

The fourth dial, `VolumeDial`, is what sends them: a clockwise detent is
`volumeBinding(audio, 'up')`, a counter-clockwise one `down`, and a press
`vol_mute`. `VolumeActionName` in the catalog is the list, so a mistyped
command does not compile.

## Audio routes — `routeBinding`

Toggles a named route through the audio manager's control socket. `source` must
be a switchable source of the manager's mixer, currently `aux` or `usb`; it
rejects names it does not know. A toggle is a short fade of the source's streams
between silent and its trim, never a stream connect, so it is pop-free; the USB
stream itself exists only while the computer is actively streaming audio to the
gadget port, which the audio inputs app decides.

`routeBinding(audio, source)` flips the named route on or off, and carries
the catalog's `routeIndicator` for the key's feedback.

The routes that exist come from the deployed audio configuration, not from this
layout. A HiFiBerry Amp100 has no ADC and so no `aux` source; a unit with
`usb_audio_gadget_enabled: false` has no `usb` source. The audio manager
publishes the sources it mixes, and a route is a source with an `enabled`
toggle, so the deck reads that one list rather than pretending to switch
something.

The SYSTEM page's `AUX` and `USB` keys are one plain key per route:

```ts
key(model, 'Aux', '#200a3e', routeBinding(audio, 'aux'), 'cable')
```

A press switches the route; the caption gains ` on` and the key turns green
while it is on, and sits on a dark shade of its own hue, its glyph slate, while
off — the same way every Home Assistant toggle goes dark when off. Such a key **draws greyed and does nothing when pressed** on a
unit whose list has no such route — no per-unit layout edit needed. Until the
manager has answered for the first time nothing is greyed, so an unreachable
manager never makes a key look unsupported.

## Wi-Fi — `wifiBinding`

`SYSTEM → Wi-Fi` switches the NetworkManager radio and shows `Wi-Fi on`
or `Wi-Fi off` after reading it back. The label describes the radio state.
Joining a saved network can take a few seconds after turning it on.
The key is absent on an amp whose Wi-Fi device is disabled in inventory.

The office amp starts with Wi-Fi off and uses Ethernet. Its key still works
without a network connection, so you can turn Wi-Fi on at the deck.
That choice lasts until the next reboot on the office amp.

## Panel power — `panelBinding`

Drives the sleep policy itself (see
[Standby and sleep](#standby-and-sleep) below), and the two actions that end the
session rather than pausing it. Each is a key in the `POWER` folder, and acts
on one press.

| Command    | Effect                                                                                                        |
|------------|---------------------------------------------------------------------------------------------------------------|
| `sleep`    | Force sleep at once: panel off, amp suspended, USB power cut where the board can. Presence returning, a deck touch, or the Pi power button wakes it. |
| `shutdown` | Halt the Pi. It draws nothing once down and answers nothing: only its power button, a GPIO3 wake, or a plug power-cycle starts it again. |
| `reboot`   | Restart the Pi. It comes back on its own, which a halt does not. |

Each is a function of the power controls in the catalog's `PANEL_ACTIONS`:

```ts
key(model, 'SLEEP', '#263238', panelBinding(power, 'sleep'), 'moon')
```

`shutdown` runs `systemctl poweroff` and `reboot` runs `systemctl reboot`, both
of which ask logind over D-Bus — the controller unit sets `NoNewPrivileges`, so
it cannot escalate through sudo. A polkit rule installed alongside the controller
(`/etc/polkit-1/rules.d/50-smartamp-poweroff.rules`) grants the service account
those two actions and nothing else. Sleep and shutdown are not the same state:
sleep keeps the Pi running and wakes on presence, shutdown does not.

## The strip — `stripBinding`

Puts a camera's still on the stage and keeps it there until you say otherwise.

| Command         | Effect |
|-----------------|--------|
| `toggle_camera` | Shows one still from the camera, taken as the key is pressed: the whole frame, uncropped, at the strip's full 100-pixel height and centred on black. Pressing the key again, or tapping the stage, puts the strip back. Another camera's key swaps to that camera. |

Each entry in `house.cameras` (`DOOR`, `PRINTER` on the office deck) is one
key on the `HOME ▸` folder's bottom row, lit while its still is showing. The
still is fetched once, so it is a snapshot rather than a live view; a spinner
holds its place while it loads, and a camera that is offline or does not answer
within five seconds reads `NO PICTURE FROM PRINTER` instead. The view is an
alert, so a ringing timer or an announcement takes the stage over it and a
notification over both, and it closes when the panel goes to sleep. It is a
function of `CameraScreen` (`screens/camera-screen.mts`) through the catalog's
`STRIP_ACTIONS`:

```ts
key(model, camera.label, '#3e2723', stripBinding(view, 'toggle_camera', camera), 'cctv')
```

## Home Assistant — `haBinding` and `playerBinding`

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
| `activate`        | Activate a scene or run a script, which have no matching "off".   |
| `press`           | Press a button entity: a desk preset, a wake-on-LAN button.       |
| `fan_speed`       | Set a fan to a percentage, or turn it off at 0.                    |
| `cover_position`  | Move a cover to a position, 0 closed to 100 open.                  |
| `climate_mode`    | Step a thermostat to the next mode it offers: off, auto, heat.    |
| `play_media`      | Play a media id on a media player, such as a saved playlist.      |
| `media_play_pause`| Play or pause a media player, from the state it reports.          |
| `media_next`      | Skip a media player to the next track.                            |
| `media_previous`  | Send a media player back to the previous track.                   |
| `media_clear`     | Empty a media player's queue (`clear_playlist`).                  |
| `media_shuffle`   | Toggle shuffle, from the shuffle state the player reports.        |
| `timer_start`     | Start an assistant timer on the satellite, as a spoken "set a timer" does. |
| `timer_cancel`    | Cancel every assistant timer running on the satellite.            |
| `timer_resume`    | Resume the assistant timer a voice command paused.                |

Each command's behaviour, including the prediction it draws, is its function
in the catalog's `HA_ACTIONS`. `haBinding(ha, command, entity)` aims one at an
entity; `playerBinding(ha, command, player)` aims a media command at whichever
Music Assistant player `PLAY ON` has chosen at the moment it runs:

```ts
key(model, scene.label, scene.color ?? '#5d4037', haBinding(ha, 'activate', scene.entity), 'bulb')
```

The three timer commands are **intents**, not service calls: an assistant timer
belongs to a device rather than an entity, so it has no service and no entity to
aim at. They are posted to `/api/intent/handle` — the one part of Home Assistant
the controller reaches over REST instead of the WebSocket — naming the device
behind the entity you pass, which the client resolves once from the entity
registry and remembers. Pass the satellite (`assist_satellite.office_amp`), not a
`timer` helper.

A mistyped command is a compile error. A malformed entity id, or a room field
the controller does not know, fails preflight by name, and the controller
refuses the same `controller.json` at startup. An id that is well formed but
does not exist in Home Assistant is caught by nothing: the key draws unknown, so
check a new one against the instance.

Entity ids are not in the layout. Each room lists its own in the `room` block
of its host_vars, and the house-wide ones (the speaker group, the weather, the
door camera) are `house` in `group_vars/all.yml`; the feature modules read them
from `room.*` and `house.*`.

## Key and dial feedback

An `ActionTile` reports its target's live state through the indicator its
binding carries from the catalog, so a key changes colour and label without any
extra configuration. Every other binding has none, and its key keeps the label
and colour you configured.

| Binding                              | While active                                                           |
|--------------------------------------|------------------------------------------------------------------------|
| `voiceBinding(…, 'mic_mute')`        | Label becomes `Mic off`, background red, on an otherwise neutral key.  |
| `voiceBinding(…, 'listen_toggle')`   | Label becomes `Cancel`, background cyan while the pipeline is running. |
| `routeBinding(audio, source)`        | Label gains ` on` or ` off`, background green when on.                 |

## Dials

Each knob is a **`Dial`** — an interface in `streamdeck/dial.mts`, with one
implementing class per file in `streamdeck/dials/`. A dial is the rotary
counterpart of a tile: it owns what turning and pressing it does *and* what it
reads out, so reordering a folder's controls keeps every readout correct
and nothing has to work out what a knob means from what it happens to be bound
to.

Unlike a tile, a dial does not paint: the stage draws each control in the
zone over its dial (`ControlsScreen`), and the panel draws the volume. What a
dial owns is the content:

- `detail()` is required and is the value line — `67%`, `PLAYING`,
  `NOT IN USE`. It has to read short and true even with nothing connected.
- `level()` is optional: a 0–1 fraction drawn as a bar under the reading, for a
  value that really is a level; `levelColor()` gives that bar a colour of its own.
- `available()` is optional: false when the thing it controls is not there,
  which leaves its zone blank and its dial doing nothing.
- `attach(changed)` is optional: it keeps a Home Assistant entity subscribed
  while a folder shows the control, since nothing else on the page may be
  watching it, and calls `changed` when the entity reports so the strip
  repaints the reading.

Turning and pressing are the dial's `left`, `right` and `press`: plain
functions, each optional. A dial whose behaviour is its own, such as a
`LevelDial`, needs nothing from the catalog; one that sends a catalogued
command takes the `run` of its binding, as `MediaDial` does with
`playerBinding`.

| Dial             | What it is |
|------------------|------------|
| `StageDial`      | The first three knobs: whatever control the stage shows above it (`TouchStrip.controlAt`), and nothing otherwise. |
| `VolumeDial`     | The fourth knob: the music level, read from the audio manager's reported state. While the manager is unreachable it reads `WAITING FOR AUDIO` and a turn or press does nothing. `MUTED` is its own reading. While Assist is live (wake through TTS, or a ringing timer) it relabels to `VOICE` and steers the voice level instead. |
| `MediaDial`      | Transport through the Music Assistant player: skip with a turn, play or pause with a press, reading `PLAYING`, `PAUSED` or `STOPPED`. |
| `BrightnessDial` | The panel's own level: the reading and the bar are the panel's current brightness either way, and the label carries the mode — `SCREEN · AUTO 500 LX` while auto brightness follows the room, where a turn steps `brightLux` and the brightness visibly follows, and plain `SCREEN` once auto is off, where a turn steps the brightness itself. Pressing switches between the two. |
| `LevelDial`      | A 0–100 level in 5% notches, clamped at its ends: the voice level, the amp ceiling, the trims. |
| `DurationDial`   | A timer length, its detent growing with the length. |
| `TimerDial`      | The assistant timer's time remaining, read against the clock twice a second while it runs; labelled `PAUSED` while held and `DONE` while ringing, its bar draining from the timer's full length. It does nothing when turned or pressed, and leaves its zone blank with no timer. |
| `entityDial`     | A Home Assistant entity's level, chosen by the entity's domain (below). |

All media transport goes through the Music Assistant player rather than LVA:
the LVA media player is the satellite's own announcement player, with no queue
to skip through and no bearing on what the speakers are playing.

### Entity dials

What turning an entity's dial does comes from the entity's own domain
(`DIAL_DOMAINS` in `streamdeck/dials/entity-dial.mts`), exactly as the toggle
service does:

| Domain  | Turn left / right         | Readout                            |
|---------|---------------------------|------------------------------------|
| `light` | Brightness down / up      | Brightness, or `ON` / `OFF`        |
| `fan`   | Speed down / up           | Speed, or `ON` / `OFF`             |
| `cover` | Close / open by position  | How far open, or `OPEN` / `CLOSED` |
| `climate` | Target temperature down / up, by the thermostat's own step | The target, `19.5°`, with ` OFF` after it while the thermostat is off |

Each detent nudges the cached level so the zone and folder key move under your
hand at once, and the device follows the knob rather than waiting for it to
rest (`EntityLevel` in `streamdeck/dials/entity-level.mts`): the first detent
is sent straight away, then at most one absolute set every 250 ms —
`brightness`, `set_percentage`, `set_cover_position` — always ending on where
the knob stopped. A fast spin is two commands and a slow turn four a second,
so the light moves while you turn it and is never flooded. The nudge goes
through `HomeAssistantService.patch`, a prediction like a key's: it holds the
reading where the hand left it until Home Assistant reports that level back
(see [Tiles](#tiles)). Each domain sends the same quantity it predicts, which
is why a light is sent `brightness` on the 0–255 scale it reports rather than
a percentage. An unreachable Home
Assistant reads `--` rather than a light turned all the way down — the same
rule the keys follow. A new domain becomes turnable by adding a row to
`DIAL_DOMAINS`.

## The touch strip

The strip is two faces side by side. The right quarter is the **panel**, which
never changes what it is for; the left three quarters are the **stage**, which
shows whatever matters now.

```text
[ stage: 600 px — now playing, weather, notifications, dial readouts ][ panel: 200 px ]
```

### The panel

The panel always shows the time and date, a column of status icons, and a
volume bar down its right edge, filled from the bottom to the music level.
A running timer is not shown here; it is the `TIMER` key's (see
[Timers](#timers)). It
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
strip to **UPDATING** (a turning amber arrow over a sweeping bar), to a red
**UPDATE FAILED** once a task has failed, or to an orange **UPDATE STALLED**
when the run has made no progress for fifteen minutes. Keys and dials do nothing until the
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
| Notification | While a message pushed from Home Assistant is live | Its heading (upper-cased) and message on its own colour, with a draining time bar |
| Timer ringing | While the assistant timer rings | "PASTA IS DONE" (or "TIMER IS DONE" for an unnamed one) beside an alarm clock on a pulsing red, over "TAP TO STOP"; a tap anywhere on the stage silences it |
| Announcement | While the assistant's own media player is playing a clip Home Assistant sent it | "ANNOUNCEMENT" beside a pulsing megaphone on teal; the music is ducked underneath |
| Camera | From a camera key's press until it is pressed again or the stage is tapped | The camera's whole frame at full height, centred on black (see [the strip](#the-strip--stripbinding)) |
| Starting up  | During boot, until the network, audio manager, and Home Assistant have all connected (90 s at most) | "STARTING UP" over a row of the three subsystems: teal once connected, amber and breathing while still pending |
| Folder controls | Inside a folder, unless the resting face already shows every control the folder has | Each of the folder's controls over its own dial (see [folder controls](#folder-controls)) |
| Now playing  | A track is playing or paused, or the deck has just asked for another one | Play/pause and shuffle over the media dial, the track title and credit (scrolling only when too long), and a position bar; a spinner and `LOADING` in place of the title while a skip or playlist loads |
| Weather      | The player is stopped (nothing playing)            | The outdoor conditions: icon, temperature and a word, centred |

A hand on a knob wins over a live notification — feedback you cannot see while
turning is no feedback — and the notification comes back when the hold expires.
The volume knob is the exception, because its readout is the panel's.

A tap on the stage presses the dial beneath it, unless the face
showing owns that spot — the now-playing transport, the stopped-media pill, the
whole of the ringing-timer face, which silences it, and of a camera's, which closes it — or a notification is showing, in which case
the tap acknowledges it. An alert (the ringing timer, an announcement) does not
change what the dials do: they stay whatever the folder or resting face beneath
it would put there.

Each screen is a class in `streamdeck/screens/`, the strip's equivalent of a
tile: it paints its whole surface — the 600×100 stage — and may run the same
`mount`/`unmount` lifecycle, watching an entity and answering the same
`animationMilliseconds()` and `tickMilliseconds()` a tile does. The strip
answers for whichever screen and panel it last drew.
The resting face is three screens rather than one — `StartingScreen` while the
stack is still coming up, `NowPlayingScreen` while a track is playing or paused,
and `IdleScreen` (the weather) once the player is stopped. The controller starts
well before the audio manager and voice assistant are ready, so without the
first of those the opening face would read as broken rather than busy; it
latches off for good once everything has connected once, so a later outage is
reported as the fault it is. The strip is handed all three and shows the first
whose `applies()` returns true; all stay mounted, so the one not showing keeps
watching its entity and swaps the stage over the moment a track starts or
stops. Two alerts sit above the resting faces and folder controls, in this
order. `TimerAlertScreen` applies while the assistant timer rings — the most
urgent state the deck has — and a tap anywhere on it sends
`stop_timer_ringing` straight down the voice socket, as the `TIMER` key does.
`AnnouncementScreen` applies while the LVA media player reports itself playing,
which is the same event that ducks the music. A notification still takes the
stage over either. `NowPlayingScreen` watches the media player
entity itself, so the stage keeps working on pages where no key happens to watch
it. Its title and credit are left-aligned; a title too wide for the text region
is drawn smaller, and scrolls once even the smallest size will not fit; a
playing track repaints once a second so its position bar creeps forward, since
Music Assistant reports a position once and then says nothing.

The quarter of the now-playing face over the first dial — the media dial — is
its transport: play/pause and shuffle, each lit while it is on. Both run on the
Music Assistant player; play/pause is the same as pressing that dial, and
turning it skips tracks. The title itself is not a button: a tap there presses
the dial beneath, as anywhere else on the stage.

A skip from the media dial or a press of a playlist key is not instant: Music
Assistant takes a moment to load the next track, and the old title would sit
there looking as if the turn did nothing. So the command also starts a
`TrackChange` (`streamdeck/track-change.mts`), and until the player reports a
different title (or ten seconds pass) the face draws a spinner and `LOADING`
where the title was, with no credit or position bar. An empty title in between
still counts as loading, and the face shows through it even when nothing was
playing, so a playlist started from silence gets the same acknowledgement.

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
  - trigger: event.received        # the doorbell's event entity, on a ring
    target:
      entity_id: event.doorbell_doorbell
    options:
      event_type:
        - ring
actions:
  - event: smartamp_notify
    event_data:
      title: FRONT DOOR
      message: SOMEONE IS AT THE DOOR
      camera: camera.doorbell_high_resolution_channel  # optional, a still beside the text
      color: '#b71c1c'   # optional, the banner colour
      seconds: 20        # optional, how long it stays up (default 8, max 120)
```

Text or a `camera` is required, and either text field will do: with just a `message` the banner
has no heading, and with just a `title` that line *is* the message. The heading
is drawn upper-case, like everything else on the deck, whatever case it is sent
in; the message is drawn as sent. Messages
queue rather than overwrite, so a doorbell during the laundry banner still gets
its own time on the strip, and a message's clock starts when it reaches the strip
rather than when it arrived. Tapping the strip acknowledges the one showing and
lets the next through; anything fired while the controller is disconnected is
missed rather than delivered late, which is the right behaviour for a doorbell.

A `camera` names a Home Assistant camera entity. The controller fetches one
still from it (`/api/camera_proxy`, on the same token, asking for a 360-pixel
width) the moment the event arrives, not when the banner reaches the strip, so a
doorbell queued behind another banner still shows who rang. The still fills the
left of the stage, cropped to 16:9, with a spinner until it arrives and the text
beside it; a camera that does not answer within five seconds leaves the banner
as text alone. To look at a camera without a banner, use its key in the
`HOME ▸` folder.

Nothing needs configuring on the Pi: the event name is compiled in
(`apps/controller/src/home-assistant/notifications.mts`) and the existing
Home Assistant connection carries it. To try one without a Pi, run
`make playground` and use its notification buttons.

## Standby and sleep

The amp has two resting states below awake, driven by one controller and shown
by one field — `state.panel`, one of `lit`, `dim`, and `off`:

**Standby** is about your hands, not the room. Three minutes after the last key
press, dial turn, strip tap, or live Assist pipeline, the panel dims to a
quarter of its brightness, fading down over 3s rather than stepping — music can
still be playing; the strip stays readable. Waking fades back up in a quarter
of a second, quick enough to read as instant but without the glare of a jump in
a dark room; waking from sleep is not faded at all. It is a display state only: the audio manager is not told, and its
[idle teardown](configuration.md#audio) follows the
quiet spell on its own, on this unit as on one with no deck.

A dimmed panel holds still. Every animation pauses where it stood — the
scrolling title, the fan's spin, the voice pulse, a flashing fault icon — so
there is no movement in the corner of your eye in a dark room, and each resumes
from that point rather than jumping when the light comes back. What the faces
*say* stays current: a state change still repaints, the strip keeps its
clock honest on the minute, and a running timer still counts its seconds. Those
ticks are the only timers a dimmed deck keeps, and a dark one keeps none.
A key press or dial turn or press wakes the panel and acts immediately. A tap,
long press, or swipe on the touch strip only wakes the panel when it is dimmed
or dark. Once awake, strip taps work as usual.

**Sleep** is about the room. Five minutes after the presence sensor reads
`off` — or at once when the POWER key's SLEEP choice on the SYSTEM page or the
Pi's power button forces it — the panel switches off, and with
`smartamp_sleep_usb_power_off` set the Pi also cuts VBUS on its USB ports:
the Stream Deck and ReSpeaker power down entirely, about two watts. The wake
word is off while the amp sleeps, which is the point — there is nobody in the
room to say it. With its port unpowered the deck cannot be there, so the
controller stops looking for it until the panel wakes, then looks every half
second for the first ten so the faces are back as soon as it enumerates.

Waking from sleep, in the order you will meet them:

| Wakes the amp                        | Notes                                                         |
|--------------------------------------|---------------------------------------------------------------|
| The presence sensor turning `on`     | Walking back in; everything is powered before you reach it    |
| The board's power button (Pi 5)      | Its shutdown meaning is disabled by provisioning; a press wakes a sleeping amp and forces sleep on a waking one. A Pi 4B and a Pi Zero 2 W have none, and keep stock power-key handling |
| A key press, strip gesture, or dial | Works while USB power stays on. Keys and dials wake the deck and act immediately. The first strip gesture only wakes it. On a Pi 4B with USB power cut, presence is the only wake. A Pi Zero 2 W keeps USB power on. |

A forced sleep holds while you remain in the room; leave and return (or press
the power button) and it wakes as usual.

A test is not somebody in the room, and the loud ones are run from another
one. So `make tune` and `make listen` ask the controller to hold an empty room
awake: `systemctl kill --signal=SIGUSR2 smartamp-controller`, which wakes a
sleeping amp to a dimmed panel and keeps it from sleeping for ten minutes
(`SLEEP.holdMilliseconds`), asked again before each scene of a run. It
changes nothing while someone is there, a forced sleep still wins, and when
the last request lapses the room's own five minutes have long passed, so the
amp sleeps at once.

Sleep fails towards a lit panel in every direction. An unreachable Home
Assistant, a sensor that has never reported, one reporting `unavailable`, an
LED-only unit, and a deployment with no `home_assistant_url` at all each mean
the amp never sleeps on its own: a dark panel you cannot explain is worse than
a lit one you did not need. Standby needs no sensor and still dims.

A notification pushed while the deck is dark waits in the queue rather than
lighting an empty room, and is on the strip when you walk back in.

The presence sensor is the room's `presence` field; a room without one never
sleeps. The timings and how far the panel dims are compiled in, in
`apps/controller/src/streamdeck/panel-policy.mts`, and are what `SleepController`
and the renderer fall back on:

```ts
export const SLEEP = {
  standbyMilliseconds: 3 * 60_000,   // idle time before dim
  sleepMilliseconds: 5 * 60_000,     // empty-room time before panel + USB power off
  dimPercent: 25,                    // dimmed brightness, as a percentage of the lit level
  dimFadeMilliseconds: 3_000,        // how long dimming takes
  wakeFadeMilliseconds: 250,         // how long waking from dim takes; waking from sleep lands at once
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
The `SYSTEM` folder's first dial reads out the level it picked, and is where
the following is tuned or switched off.

The sensor moves all day and reports every step of it, which the panel must not
follow blink for blink. Two rules keep it still:

- a small change waits — at most one every 60s, and a burst of readings
  collapses into one write of the last of them
- a jump of 20 points or more is the room's lights going on or off, and is
  written at once rather than waiting out the settle

Either way the panel fades to the new level over 3s rather than stepping to it,
so a lamp switched on brightens the deck alongside it instead of flashing it.
The fade is the deck's alone (`streamdeck/panel-brightness.mts`, the same one
that dims it): a point at a time, eased at both ends and even to the eye, while
the dial's readout and the Home Assistant slider move once, straight to the
level it is heading for.
Anything done on the dial — a turn, the press that switches the following on or
off — lands at once, as does waking.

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
`SYSTEM` folder's first dial is it: turn to step
through 20, 50, 100, 150, 200, 300, 400, 500, 650, 800, 1000, 1250, 1500 and
2000 lux (crowded near an unlit room, opening out towards daylight, because
that is how the eye reads it), and the panel answers each notch at once instead
of waiting for the settle. The dial's label reads `SCREEN · AUTO 500 LX` over
the brightness that threshold gives right now. Lower it and the
room reaches full brightness sooner; raise it and the panel stays dimmer for
longer.

Pressing the dial switches the following off: the sensor stops writing
anything, and the same dial now steps the panel itself in 5% notches, floored at 5% so the deck can
never be dialled dark with no way back. Press again to hand it back to the
sensor, which takes the current reading whole. A unit with no illuminance
sensor configured is manual only.

Neither is remembered: both are live tuning, so a restart returns to the
compiled-in curve with auto on. Settle on a `brightLux` at the deck, then bring
that number back to `panel-policy.mts` to keep it.

The sensor is the room's `illuminance` field; a room without one leaves the
panel manual-only. The curve is compiled in, in
`apps/controller/src/streamdeck/panel-policy.mts`, as `AutoBrightness`'s
defaults:

```ts
export const BRIGHTNESS = {
  minPercent: 15,                // an unlit room
  maxPercent: 100,               // at or above brightLux
  brightLux: 500,                // the lux the panel is fully lit at; the dial tunes this
  jumpPercent: 20,               // a change this big skips the settle
  settleMilliseconds: 60_000,    // the shortest spell between smaller changes
  fadeMilliseconds: 3_000,       // how long a sensor-driven change takes; the dial's land at once
} as const
```

To watch it without a Pi, run `make playground`: it runs the same policy against
the real sensor on a five-second settle, the `SYSTEM` folder's first dial
shows the level and takes the same presses, and every change is logged as `panel brightness N`
in the deck log.

## Remote tiles from another computer

For **USB**, use [Pimus Remote](../apps/remote-companion/README.md) on Windows
or Apple Silicon macOS. The computer attached to the Pi supplies up to seven Remote
keys and receives their presses. Older versions use six keys. Layouts are saved on each computer, and the keys
clear when the connection drops. The Pi draws each Remote key's background and
caption exactly as it draws its own keys; the companion sends only the artwork
above the caption. Update Pimus and the companion together: on different
protocol versions they refuse each other, and the companion's tray says so. See [configuration](configuration.md#remote-tiles)
to enable USB mode.

In a Remote plugin submenu, the deck's **Back** key returns to the previous
Remote page. From the profile's main Remote page, **Back** returns to the
dashboard.

### LAN WebSocket clients

With `remote_tiles_enabled` set, `remote_tiles_transport: lan`, and a `REMOTE_TILES_TOKEN` in the Pi's secrets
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
                                               // as smartamp_notify above,
                                               // "camera" included
// controller -> client
{ "type": "welcome", "slots": 6 }
{ "type": "press", "slot": 0 }
{ "type": "error", "message": "..." }          // the offending message was ignored
```

Slots are numbered 0–5 in reading order across the page. Everything but the
slot is optional on a `tile`: the image (any size; drawn to fill the 120x120
key, with the caption band over its foot when a `label` is sent too) or just a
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

To change which devices a room has, edit its `room` block and run
`make provision LIMIT=<unit>`; nothing in the code changes. To change what the
keys are, edit the feature's module in `apps/controller/src/streamdeck/features/`
(or `layout.mts` for where `HOME` puts it), then `make deploy-controller`. The
layout is built by `createLayout(services)` in `layout.mts`, and its `pages` and
`dials` are ordinary TypeScript. Each `HOME` feature is a function in a module
of its own (`lights()` in `features/lights.mts`, `climate()`, `houseFolder()`, …)
that takes only the services it uses and returns its key and its folder pages,
or `null` when the room does not list what it needs; `HOME` keeps every key's
position, so a missing feature is a blank key. The helpers they share are in
`features/feature.mts`. Place a tile in a grid cell with
`key(model, 'Label', '#colour', binding)`, or drop in a dynamic tile such as
`new TimerTile(model, lva, clock, {page: 'TIMER'})` — each tile is handed only
the domain services it uses, not a bag of all of them. Add a folder by adding
its name to `PageName` in `features/feature.mts`, a `{ name, grid }` entry to
the feature's `pages`, and a `folder(ha, 'NAME', {…})` key with the `status` it
should show; a mistyped page name does not compile. Each page's `grid` is two
rows of four keys (`null` for a blank cell), and a folder's first key is
`back()`. A list such as `room.scenes` becomes one key per
entry with `row(back(), ...list.map(…))`, which refuses a row of more than
four.

## Adding a new action

1. Add an entry to the relevant table in `apps/controller/src/actions/catalog.mts`:
   `VOICE_ACTIONS`, `HA_ACTIONS`, `PANEL_ACTIONS`, or `STRIP_ACTIONS`.
2. Declare its behaviour in the entry itself — a voice action's `run` and, if
   its key should light up, its `indicator`; a Home Assistant, panel, or strip action
   is the function that runs it. The compiler requires this — a catalogued
   action with no behaviour fails the build.
3. Document it in the table above.
4. Bind it with the matching builder in `streamdeck/bindings.mts`, in the
   feature module under `apps/controller/src/streamdeck/features/` that owns
   its key or dial.
5. Run `make test`.
