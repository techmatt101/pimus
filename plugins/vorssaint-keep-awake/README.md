# Vorssaint Keep Awake

Press the tile to start or stop Keep Awake in Vorssaint on the Mac running
Pimus Remote. The tile turns orange while a session runs and
shows the time left, such as **47m left**, or **On** for a session with no end.
It shows **Off** when no session is running and **Vorssaint closed** when the
app is not open. Pressing the tile while Vorssaint is closed opens it.
Sessions started from Vorssaint's menu, its rules or its shortcut also appear
on the tile within five seconds.

Vorssaint has no public control API, so the tile works through Vorssaint's own
features.

- **Toggle:** The tile presses Vorssaint's Keep Awake shortcut. Vorssaint
  starts the duration it last used, as it does for its switch and shortcut.
- **State:** A helper reads the sleep assertions Vorssaint holds, using
  `pmset -g assertions`, and the end of the session that Vorssaint saves in
  its `keepAwakeSessionEnd` preference. The helper only reads them and
  changes nothing on the Mac.

## Setup

1. Record a Keep Awake shortcut in Vorssaint's settings. Pimus Remote can
   press one letter or digit with one or more modifiers, such as
   `Ctrl+Alt+Shift+K`.
2. Build the plugin and its helper on the Mac from the repository root. The
   helper build requires Rust and Cargo.

   ```sh
   pnpm --filter pimus-plugins build:vorssaint-keep-awake
   pnpm --filter pimus-plugins build:vorssaint-keep-awake-tool
   ```

   Keep `plugins/dist/vorssaint-keep-awake.js` and
   `plugins/dist/vorssaint-keep-awake-tool` together in one plugin directory,
   or use the [workspace output](../README.md) as your `plugins_dir`.
3. Add the tile to the active profile with the same shortcut, then choose
   **Settings → Reload configuration** from the tray.

   ```yaml
   - plugin: vorssaint-keep-awake
     label: Keep Awake
     shortcut: Ctrl+Alt+Shift+K
   ```

Pressing a shortcut requires **Pimus Remote** in **System Settings → Privacy &
Security → Accessibility**. The tile shows **Allow Accessibility** until access
is granted.

| Tile status | Meaning |
| --- | --- |
| **Set shortcut** | The profile has no `shortcut` for the tile. |
| **Helper missing** | `vorssaint-keep-awake-tool` is not beside the plugin. The shortcut still works. |
| **Status unavailable** | The helper could not read the Mac's sleep assertions. |
| **Toggle failed** | The shortcut could not be pressed. |

## Playground

In Playground the tile simulates a one-hour session and does not call the helper.
With a `shortcut`, the tray shows the shortcut that would be pressed.
