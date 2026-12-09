# Pimus Remote

Pimus Remote runs in the Windows system tray or the macOS menu bar. Its menu
shows the connection status and opens the local YAML file or plugins folder.
Use **Reload configuration** after editing either. Invalid changes leave the
last valid layout active and show the error in the menu.

## Setup

On the Pi with the Stream Deck, set these inventory variables and run full
provisioning for that unit to rebuild the USB gadget:

```yaml
usb_audio_gadget_enabled: true
remote_tiles_enabled: true
remote_tiles_transport: usb
```

Connect the desktop using the existing
[USB audio wiring](../../docs/hardware.md#wiring-the-usb-sound-card), including
the data cable with VBUS isolated on a Pi 4B. Start the app and open **Remote**
on the deck. The app finds the USB serial interface automatically. Only the
computer attached to the Pi can supply faces and receive presses in USB mode.

## Configuration and plugins

The app creates [config.yml](examples/config.yml) and the example plugins on
first run. Set `layout: work` or `layout: gaming` on each computer, then edit
that layout. The list fills the six available slots in reading order. Use
`null` to leave a slot empty. A tile needs a `label` and can have an `icon`
(text or a symbol) and a hex `color`. Add `url` for a shortcut or `plugin`
for a dynamic tile. A URL opens in your default browser unless you set
`browser: chrome`.

A plugin is a local JavaScript module. Save this as `plugins/counter.js`:

```js
export default function ({options, setFace}) {
    let count = Number(options.start ?? 0)
    const draw = () => setFace({status: String(count)})
    draw()
    return {
        press() {
            count += 1
            draw()
        },
    }
}
```

Add the tile to your layout:

```yaml
- plugin: counter
  label: Counter
  options:
    start: 5
```

The handler receives the tile's `options`. Call `setFace` to update any of
`label`, `icon`, `color`, `status` or `demo`. Return an optional `press()`
handler and a `dispose()` callback to cancel timers or subscriptions on reload.
Use `showPage(tiles)` for a submenu with per-tile `press()` handlers, and
`showHome()` to go back. `openUrl(url)` opens an HTTP or HTTPS URL from a press
handler. Keep plugins self-contained and install code you trust. See the
[cycle](examples/plugins/cycle.js) and [Steam](examples/plugins/steam.js) demos.

## Try it without hardware

Run `PLAYGROUND_OFFLINE=1 make playground` from the repo root. Select
**Use playground** from the tray menu and open **Remote** on the
[browser deck](http://127.0.0.1:8787/). Your configured plugins run in the
companion and respond to clicks on the fake deck. The mode uses a loopback
connection and reports what a URL tile would open. Uncheck **Use playground**
to go back to USB.

## Build installers

Install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) and
use the repository's Node and pnpm versions.

```sh
pnpm install --frozen-lockfile
pnpm --filter pimus-remote-companion tauri build
```

Build the DMG on Apple Silicon macOS 14 or newer and the NSIS installer on x64
Windows. Installers are under `src-tauri/target/release/bundle/`. The Companion
CI job builds both packages as workflow artifacts. Local builds are unsigned.
