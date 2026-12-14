# Discord

The tile shows the Discord logo while the desktop app is closed. Once Discord
is open, the tile shows a microphone icon and the current mute state. Press it
to toggle the microphone. If Discord is closed, pressing opens the app first.

Pimus reads and operates Discord's microphone switch in the desktop app.
Keep Discord's main view available so Pimus can find the switch. Changes made
in Discord appear on the tile automatically.

## Setup

The plugin comes with Pimus Remote on Windows and macOS, and the Gaming
profile already has the tile. Add it to another profile's `tiles` list:

```yaml
- plugin: discord
  label: Discord
```

On Windows, Pimus finds the switch through UI Automation and needs no
permission. Discord builds its accessibility tree only once something asks
for it, so the tile can show the Discord logo for a second after Discord
starts before the mute state appears.

On macOS, allow **Pimus Remote** in **System Settings → Privacy & Security →
Device Control and Data Access** (called **Accessibility** on older versions)
if prompted.

To work on the plugin, build it with `pnpm --filter pimus-plugins build:discord`
and point `plugins_dir` at the [workspace output](../README.md); that copy
overrides the bundled one. Older companions can still use an existing
`shortcut` and Discord keybind.

## Playground

The live tile opens Discord and toggles the microphone in Playground too.
Set `options: {demo: true}` to try the **Muted** and **Unmuted** faces without
opening Discord.
