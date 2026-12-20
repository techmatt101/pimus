# Pimus Remote plugins

Plugins run in the Pimus Remote companion on your computer. A tile can
show changing state, respond to a press, or replace your layout with a submenu.
Choose which plugins run and configure them in the YAML files under **Profiles → Manage profiles**.

## Write your first plugin

Use Node.js 22 or newer to build plugins. Install `@pimus/remote-plugin` in
your plugin project from the package tarball. From the Pimus checkout you can
make the tarball with `pnpm --dir libs/remote-plugin pack`.

```sh
npm install /path/to/pimus-remote-plugin-0.1.0.tgz
```

Save this as `counter.mts`.

```ts
import {definePlugin} from '@pimus/remote-plugin'

export default definePlugin(({setFace, onPress}) => {
    let count = 0
    setFace({layout: 'caption', status: '0'})
    onPress(() => {
        count += 1
        setFace({status: String(count)})
    })
})
```

Run `npx pimus-plugin build counter.mts` to bundle the plugin and its imports
into `dist/counter.js`. The build accepts JavaScript and TypeScript. Add
`--out <path>.js` to choose where it writes the file.

Copy the resulting `.js` file into **Plugins → Manage plugins** in the Pimus Remote
tray menu. Use letters, digits, hyphens or underscores in the filename. Add this
entry to the active profile's `tiles` list in **Profiles → Manage profiles**, then choose
**Settings → Reload configuration**.

```yaml
- plugin: counter
  label: Counter
  icon: '#'
  color: '#28534c'
```

Open **Remote** and press the counter. It starts at **0** and increments on
each press. The profile's `tiles` list holds up to seven tiles in reading order. Use `null` for an empty slot. A plugin
tile needs a `label` and a `plugin` name without the `.js` extension. For a
simple website shortcut, use a `url` tile.

## Plugin API

Call `definePlugin` with a synchronous setup function. Pimus calls it once
per configured tile, including after a layout reload. Keep state inside
that function so two tiles can use the same plugin independently.

| Helper | Behaviour |
| --- | --- |
| `readData()` | Read local JSON records from `plugin-data/<plugin-name>/` in the companion configuration directory. Returns a promise for an array. AI Agents receives local Claude and Codex summaries. Slack receives unread counts for configured DMs. |
| `options` | The tile's YAML `options` mapping, or an empty object. Validate any options your plugin requires. |
| `setFace(patch)` | Update the tile. Fields omitted from the patch keep their current values. If a submenu is open, the update appears on return to the main layout. |
| `onPress(handler)` | Register a callback for key presses. Return a promise for asynchronous actions so the companion can report failures. |
| `every(ms, callback)` | Repeat a synchronous callback at the given interval. Returns a stop function. |
| `pollJson(url, settings)` | Fetch JSON immediately and poll again after each request finishes. Pass `onData` and optionally `onError`, `intervalMs` and `timeoutMs`. Defaults are 30 seconds between requests and a 5-second timeout. Returns a stop function. |
| `onDispose(cleanup)` | Run cleanup when the layout is replaced. The package already stops its own timers and aborts polling. Use this for resources you create. |
| `strip` | Draw a 600 × 100 canvas across the first three dials while leaving the keys in place. See [Canvas strip](#canvas-strip). |
| `showPage(tiles, dials?)` | Open the first subpage or replace the current subpage. A page holds up to seven faces with optional `press()` callbacks and up to three dials. Use `null` for an empty slot. |
| `tileCount?.()` | Return the number of programmable key slots on the connection. Use six as a fallback with older companions. |
| `tileContentSize?.(layout)` | Return the artwork width and height in pixels for `full` or `caption`. Use this to size custom bitmaps. The caption area is already excluded. |
| `updateTile(tile, patch)` | Update a tile passed to `showPage()` or `pushPage()`. Redraws just that tile when it is visible. |
| `updateDial(dial, patch)` | Update a dial passed to `showPage()` or `pushPage()` without changing what it controls. |
| `dialCount()` | Return the number of dials the connected controller supports. Returns zero with older controllers or no connection. |
| `isPageVisible(tiles)` | Check whether your exact tiles array is still shown in Remote. Use this after asynchronous work before publishing a replacement page. |
| `slot` | The position of this plugin tile in the profile, starting at zero. |
| `pushPage(tiles, dials?)` | Open another level. The deck's Back key pops one level at a time. |
| `showHome()` | Return to the configured Remote layout. |
| `isPlayground()` | Check whether the companion is connected in Playground mode. |
| `runTool?.(request)` | Send JSON to the helper beside this plugin's JavaScript file, or to the one Pimus Remote ships for a plugin it bundles. The helper writes its JSON response to standard output. Returns `null` when neither exists. |
| `openUrl(url, chrome?)` | Open an HTTP or HTTPS URL, or a Steam game launch URL (`steam://rungameid/<appid>`). Pass `true` for Chrome with a web URL. In Playground the tray reports web shortcuts and hands Steam launch URLs to the Steam client. |
| `pressShortcut?.(options?)` | Send the keyboard shortcut configured in the profile's `shortcut` field. Set `app: 'discord'` to wait for Discord, opening it when needed. The optional `onOpening()` callback runs when the app needs time to start. App shortcuts run in Playground too. Standalone shortcuts return `false` when previewed in Playground. |
| `readApplication?.(target)` | Read the name and PNG icon for an installed desktop app. Pass `{macos, windows}` with the corresponding bundle identifier or executable. Returns `null` when the app cannot be found. |
| `openApplication?.(target)` | Open the installed app using the same target. This also opens the app in Playground. |
| `profiles?.()` | List every profile as `{id, label, active}`, in tray menu order. |
| `switchProfile?.(id)` | Replace the layout with another profile for the current run. Rejects, keeping the current layout, if that profile cannot load. |
| `readDiscordVoice?.()` | Read Discord's microphone switch state. Returns `closed`, `unavailable`, `permission`, `muted` or `unmuted`. |
| `toggleDiscordVoice?.(onOpening)` | Open Discord when needed and press its microphone switch. The callback runs while Discord starts. |

A face has a `label` and can have an `icon` (a text symbol), a hex background
`color`, a `status` line and a `demo` flag that adds a **DEMO** badge. Keep the
text short enough to read on a 120 × 120 key. For a compact status list, pass
`rows` with a `label`, `detail`, and accent `color` for each row. The renderer
draws the first three rows and counts the rest as **+N more**. Pass an empty
array to show the tile's `status` as an empty-state message.

Pimus draws every key's caption itself, from the face's `label`, in the deck's
own font and over the same graded band as its built-in keys, and it draws the
background from the face's `color`. The companion sends only what sits above
the caption, on a transparent background. A home tile's `label` starts as its
profile label; set `label: ''` for a key with no caption. Write labels in mixed
case, as they should read.

The layout decides what happens to an `image`. With `layout: 'caption'` the
companion fits the icon, image or rows into the upper 120 × 92 pixels. With
`layout: 'full'`, the default for plugins, an `ImageBitmap` passed as `image`
fills the whole key and the caption sits over its foot, which suits cover art.
Either way any `status` text sits just above the caption. Both layouts support
a numeric `spinner` angle in radians. Update the angle to animate the spinner
and set it to `undefined` to remove it.

A dial has a `label` and `detail` for the strip and an optional `level` from
0 to 1 for the bar. Set `color` to a six-digit hex bar color. Implement
`turn(steps)` to receive signed detents and `press()` for knob presses and
strip taps. The first three positions map left to right. Use a fresh page
update with `showPage()` when changing which action a dial controls.

A native helper for `my-plugin.js` is named `my-plugin-tool.exe` on Windows
and `my-plugin-tool` on macOS. Give the macOS file executable permission.
The helper receives one UTF-8 JSON value on standard input and has five
seconds to return one on standard output. The companion allows up to 16 KiB
for requests and 256 KiB for responses. Keep the helper with its own plugin
file when copying or overriding a plugin. A helper beside the plugin file
wins; without one, the companion uses the helper it ships for a bundled
plugin. Ship one by building it into `plugins/dist/companion-tools/` from the
`build:companion-tools` script, which the installer build runs.

Existing standalone JavaScript plugins can still export a plain default
function that receives `options`, `setFace`, `showPage`, `pushPage`, `showHome` and
`openUrl`, and returns optional `press()` and `dispose()` callbacks.

## Canvas strip

Use `strip.show({draw, dials, onHide})` to take over the 600 × 100 area
over the first three dials. The clock, volume dial and keys stay in place.
Draw with the standard Canvas 2D API. Up to three `dials` can declare
`turn(steps)` or `press()` handlers. Only the active strip receives those
inputs. Back closes the strip and `onHide` can release any resources.
Call `strip.invalidate()` when the data changes. Set a tile’s
`stripLoading` text through `setFace()` to show feedback while opening a canvas
or submenu. `strip.show()` returns
`false` if the connected controller lacks canvas support.

```ts
export default definePlugin(({strip, onPress}) => {
    let count = 0
    onPress(() => {
        if (!strip) return
        if (strip.isVisible()) {
            strip.hide()
            return
        }
        strip.show({
            draw(ctx) {
                ctx.fillStyle = '#17222c'
                ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
                ctx.fillStyle = '#fff'
                ctx.font = '28px system-ui'
                ctx.fillText(`Count ${count}`, 20, 60)
            },
            dials: [{turn(steps) { count += steps; strip.invalidate() }}],
        })
    })
})
```

Use `showPage(tiles, dials)` for subpages with one labelled readout per dial.
The canvas API is also available inside those pages.

## Tray settings

**Plugins** in the tray lists every installed plugin by filename. Use
`pluginSettings?.()` inside a tile to fill its submenu; a plugin without one
shows **No settings**, and one that isn’t in the active profile shows **Not in
this profile**. The scope defaults to the plugin’s filename without the
extension. Plugins that share a scope each show its items. Status rows omit
`onSelect`. Set `checked` for checkboxes and `enabled: false` to disable an
action. Call `setMenu()` again to update the labels and state.

```ts
export default definePlugin(({pluginSettings, setFace}) => {
    const settings = pluginSettings?.()
    if (!settings) return

    let paused = false
    function update() {
        setFace({status: paused ? 'Paused' : 'Watching'})
        settings?.setMenu({
            label: 'My plugin',
            items: [
                {label: 'Pause', checked: paused, onSelect() { paused = !paused; update() }},
                {label: 'Open settings.yml', onSelect: settings.openSettings},
            ],
        })
    }
    update()
})
```

`settings.values` reads the scope’s mapping under `plugin_settings` in
`settings.yml`. For example, `plugin_settings: {counter: {start: 5}}` gives the
`counter` scope a `start` value of `5`. Keep credentials in
`readSecret(key)` and `writeSecret(key, value)`. Pass `null` to remove a secret.
Credential keys use letters, digits and underscores.

Related plugins can opt in to the same scope with `pluginSettings('my-service')`
and use `settings.shared(key, create)` for a client shared by their tiles.
Use `settings.onDispose(cleanup)` for shared resources. Profile changes and
reloads remove menu actions and dispose of the old scope.

## Copyable examples

[The demo layout](../apps/remote-companion/examples/plugin-demo.yml) groups
examples you can try without accounts or a live service. Build the `.mts`
examples with `pimus-plugin` and copy the generated files to your plugins folder.

| Example | What it demonstrates |
| --- | --- |
| [Counter](../apps/remote-companion/examples/plugins/counter.mts) | Read a YAML option, keep state per tile and redraw on press. |
| [Stopwatch](../apps/remote-companion/examples/plugins/stopwatch.mts) | Update every second. One press starts the timer and the next resets it. Reloading clears the interval. |
| [Cycle](../apps/remote-companion/examples/plugins/cycle.js) | Reuse one plugin with different sample states for CI, Slack or Discord. Shipped with the default config. |
| [Steam](../plugins/steam/README.md) | Show and launch up to six recently played Steam games through a plugin-owned helper. Comes with Pimus Remote. |
| [Discord](../plugins/discord/README.md) | Show Discord's current microphone state and toggle it on press. Comes with Pimus Remote. |
| [Hue Sync](../plugins/hue-sync/README.md) | Show whether the Hue Sync desktop app is syncing your lights, and start or stop it on press. Comes with Pimus Remote. |
| [Audio](../plugins/audio/README.md) | Switch the Windows output from keys and set app volumes with three dials, through a plugin-owned helper. Includes simulated audio in Playground. Comes with Pimus Remote. |
| [App Shortcut](../plugins/app-shortcut/README.md) | Show an installed app's icon and name and open it on press. |
| [AI Agents](../plugins/ai-agents/README.md) | Show a colored block for each active or recent session and open a grid of Claude and Codex session details. |
| [Profile Switch](../plugins/profile-switch/README.md) | Open the next profile on press. |
| [Sleep](../plugins/sleep/README.md) | Put the Mac or Windows computer running Pimus Remote to sleep. |
| [Vorssaint Keep Awake](../plugins/vorssaint-keep-awake/README.md) | Show the time left on a Vorssaint Keep Awake session and toggle it with Vorssaint's shortcut. A helper reads the session on the Mac. |
| [JSON status](../apps/remote-companion/examples/plugins/json-status.mts) | Poll an HTTPS endpoint, display a status and open a dashboard on press. Supply your own endpoint to try it. |

The JSON example expects a response such as `{"status":"Passed"}`. It shows
**Unavailable** on a failed request and retries at the configured interval. The
endpoint must allow cross-origin requests from the companion's webview.

```yaml
- plugin: json-status
  label: CI
  icon: ↗
  options:
    endpoint: https://ci.example.com/status.json
    dashboard: https://ci.example.com/
    intervalSeconds: 30
```

## Test on the playground

From the repo root, start the [controller playground](playground.md#try-the-pimus-remote-companion).

```sh
PLAYGROUND_OFFLINE=1 make playground
```

Select **Debug → Use playground** in the companion, then open **Remote** on the
[browser deck](http://127.0.0.1:8787/). Press the examples and check their faces
update. Edit a label or an option, save the file and reload to check the change.
The playground replaces the deck connection. Plugins still run on your computer,
so a plugin that fetches a URL continues to contact that service.

If a plugin fails to load, check the tray status for the error. Verify the
active layout, the filename and the default export. The companion keeps the
last valid layout if a reload fails. Run only plugin code you trust.
