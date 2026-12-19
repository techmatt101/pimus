# Hue Sync

The tile shows a bulb and its label. While the Philips Hue Sync desktop app
is syncing your lights, the bulb lights up in colour and the key turns
purple. Press it to start or stop syncing. Changes made in Hue Sync appear on
the tile within two seconds.

## Setup

The plugin comes with Pimus Remote, and the Gaming profile already has the
tile. Add it to another profile's `tiles` list:

```yaml
- plugin: hue-sync
  label: Hue Sync
```

In Hue Sync, open **Settings → General** and turn on **Remote control**. This
switch lets other apps on the computer start and stop syncing. Until it is
on, or while Hue Sync is closed, the bulb stays dark and pressing the tile
starts Hue Sync (or brings it to the front); press again once it is up to
start syncing. Presses do nothing while Hue Sync cannot reach your Hue
Bridge.

Hue Sync accepts remote-control connections from your whole network, not just
from this computer. Anyone on the network can then start and stop syncing,
and it needs no password.

This has been checked with Hue Sync on Windows. On macOS, starting and
stopping should work the same way if the Mac app has the same **Remote
control** switch, and a press on a closed app asks macOS to open the app
named "Hue Sync".

## How it works

Hue Sync runs a small WebSocket server on this computer, on port 24851
unless its settings say otherwise. The plugin's helper, `hue-sync-tool`, reads
the port and the **Remote control** switch from Hue Sync's own settings file.
It connects to the server, reads the state Hue Sync reports, and sends
`start_sync` or `stop_sync` for a press. When Hue Sync is not running the
helper starts it from its install folder (`Program Files\Hue Sync` on
Windows). Pimus Remote ships the helper beside
its bundled plugins. The helper is written in Rust and its source is in
[`native/`](native/).

To work on the plugin, build it with
`pnpm --filter pimus-plugins build:hue-sync` and the helper with
`pnpm --filter pimus-plugins build:hue-sync-tool` (this needs Rust). Point
`plugins_dir` at the [workspace output](../README.md). That copy, and the
helper beside it, override the bundled ones.
