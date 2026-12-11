# Discord

The tile shows the Discord logo while the desktop app is closed. Once Discord
is open, the tile shows a microphone icon and the current mute state. Press it
to toggle the microphone. If Discord is closed, pressing opens the app first.

Pimus reads and operates Discord's microphone switch in the desktop app.
Keep Discord's main view available so Pimus can find the switch. Changes made
in Discord appear on the tile automatically.

## Setup

1. Build the Discord plugin and point `plugins_dir` at the
   [workspace output](../README.md).

   ```sh
   pnpm --filter pimus-plugins build:discord
   ```

2. Add the tile to your Gaming profile and choose **Settings → Reload configuration** from
   the tray.

   ```yaml
   - plugin: discord
     label: Discord
   ```

Mute state and direct control require the updated companion. On macOS, allow
**Pimus Remote** in **System Settings → Privacy & Security → Device Control and
Data Access** (called **Accessibility** on older versions) if prompted.
Older companions can still use an existing `shortcut` and Discord keybind.

## Playground

The live tile opens Discord and toggles the microphone in Playground too.
Set `options: {demo: true}` to try the **Muted** and **Unmuted** faces without
opening Discord.
