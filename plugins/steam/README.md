# Steam

Open the Steam tile to see up to six recently played games installed on this
computer, newest first. The page appears at once with each game's name, and
the covers fill in after it. Tiles use Steam's cached cover art when available.
Press a game to launch it in Steam. A spinner confirms that the launch was
requested. The deck's **Back** key returns to the main Remote page.

The plugin comes with Pimus Remote on Windows and macOS, along with its
helper, so the tile in the Gaming profile works without any setup. Add it to
another profile's `tiles` list:

```yaml
- label: Steam
  icon: ◈
  color: '#31445e'
  plugin: steam
```

## How it reads the library

The tile asks its helper, `steam-tool`, for the recent games every ten seconds
and for each game's cover once. The helper finds Steam through the registry
(`HKCU\Software\Valve\Steam`) or under Program Files on Windows, and in
`~/Library/Application Support/Steam` on macOS. It reads the app manifests in
every library listed in `libraryfolders.vdf` and keeps only installed games
that have been played. It sends a cover from `appcache/librarycache` as Steam
cached it, and the deck crops it to the key.

The tile shows **Steam not found** when Steam is not installed, **No recent
games** before anything has been played, and **Helper missing** when a copy
of `steam.js` in your plugins folder has no helper beside it and the app has
none of its own.

## Development

Build the plugin and its helper from the repository root. The helper needs
Rust and Cargo.

```sh
pnpm --filter pimus-plugins build:steam
pnpm --filter pimus-plugins build:steam-tool
```

The files are `plugins/dist/steam.js` and `plugins/dist/steam-tool`, or
`steam-tool.exe` on Windows. With `plugins_dir` pointed at the
[workspace output](../README.md), that copy overrides the bundled one; choose
**Settings → Reload configuration** in the tray after a rebuild. The helper's
tests run with `cargo test` in `plugins/steam/native`.

## Playground

Choose **Debug → Use playground** and open **Remote → Steam**. Games from your
library launch through the installed Steam client, just as they do over USB.
[Steam launch URLs](https://developer.valvesoftware.com/wiki/Steam_browser_protocol)
