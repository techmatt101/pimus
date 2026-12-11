# Steam

Open the Steam tile to see up to six recently played games installed on this
computer, newest first. Tiles use cached Steam cover art when available. Press
a game to launch it in Steam. A spinner confirms that the launch was requested.
The deck's **Back** key returns to the main Remote page.

## Setup

Build the plugin and sync your local library from the repository root:

```sh
pnpm --filter pimus-plugins build:steam
pnpm --filter pimus-plugins steam:sync --watch
```

The sync command reads Steam manifests on Windows and macOS, including extra
Steam libraries listed in the library index. It saves recent games and cover
thumbnails under `plugin-data/steam/` in the Pimus Remote configuration
directory. It runs every 30 seconds with
`--watch`. Omit that flag to sync once. You can override the detected locations
with `--steam-dir` and `--config-dir`.

Point `plugins_dir` at the [workspace output](../README.md) and use the Steam
tile already in the Gaming profile, or add this entry to your profile's
`tiles` list. Choose **Settings → Reload configuration** in the tray after building.

```yaml
- label: Steam
  icon: ◈
  color: '#31445e'
  plugin: steam
```

The Steam launcher and nested Back require the updated companion and Pi
controller. Later tile changes only need a plugin rebuild and configuration
reload.

## Playground

Choose **Debug → Use playground** and open **Remote → Steam**. Games from your synced
library launch through the installed Steam client, just as they do over USB.
Set `options: {demo: true}` to try sample games and the launch spinner without
starting Steam. [Steam launch URLs](https://developer.valvesoftware.com/wiki/Steam_browser_protocol)
