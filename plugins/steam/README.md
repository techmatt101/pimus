# Steam

Open the Steam tile to see recently played games installed on this computer,
newest first. Press a game to launch it in Steam. **More games** opens the next
page, and the deck's **Back** key goes up one level.

## Setup

Build the plugin and sync your local library from the repository root:

```sh
pnpm --filter pimus-plugins build:steam
pnpm --filter pimus-plugins steam:sync --watch
```

The sync command reads Steam manifests on Windows and macOS, including extra
Steam libraries listed in the library index. It uses the last-played times from
the manifests and saves up to 30 games to `plugin-data/steam/recent.json` under
the Pimus Remote configuration directory. It runs every 30 seconds with
`--watch`. Omit that flag to sync once. You can override the detected locations
with `--steam-dir` and `--config-dir`.

Point `plugins_dir` at the [workspace output](../README.md) and use the Steam
tile already in the Gaming profile, or add this entry to your profile's
`tiles` list. Choose **Reload configuration** in the tray after building.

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

Set `options: {demo: true}` on the tile for sample games without running the
sync command. Choose **Use playground**, open **Remote → Steam → More games**
and try the deck's **Back** key. Pressing a game reports the launch URL in the
tray. [Steam launch URLs](https://developer.valvesoftware.com/wiki/Steam_browser_protocol)
