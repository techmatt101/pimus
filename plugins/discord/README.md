# Discord

Press the Discord tile to toggle microphone mute. If Discord is closed, the
same press opens the app, waits for startup and sends the shortcut. The tile
shows **Opening Discord…** while it waits. Check Discord for the current mute
state.

## Setup

1. In Discord desktop, open **User Settings → System → Custom Keybinds**. Add a
   **Toggle Mute** keybind and record **Ctrl+Alt+Shift+M** (Ctrl+Option+Shift+M on
   macOS), or use your own unused combination. Leave the Keybinds page to
   activate it.
   [Discord keybinds](https://support.discord.com/hc/en-us/articles/217083547-How-do-I-add-different-Keybinds)
2. Build the Discord plugin and point `plugins_dir` at the
   [workspace output](../README.md).

   ```sh
   pnpm --filter pimus-plugins build:discord
   ```

3. Add the tile to your Gaming profile and choose **Reload configuration** from
   the tray. Use the same key combination in both places.

   ```yaml
   - plugin: discord
     label: Discord Mute
     shortcut: Ctrl+Alt+Shift+M
   ```

Keyboard shortcuts require the companion build with plugin shortcut support.
On macOS, allow **Pimus Remote** in **System Settings → Privacy & Security →
Accessibility** if prompted.

## Playground

The live tile opens Discord and sends the shortcut in Playground too.
Set `options: {demo: true}` to try the **Muted** and **Unmuted** faces without
opening Discord or sending a shortcut.
