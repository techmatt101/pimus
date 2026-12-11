# Volume Mixer

Adjust a game's volume or mute a desktop app from the Stream Deck while you
stay in fullscreen. The plugin uses Windows Core Audio playback sessions and
can see apps routed to different output devices. An app appears once
Windows has created an audio session for it. Sessions from the same executable
share a dial where the process can be identified. The fourth dial still controls
the amp.

1. On the deck, open **Remote** and press **Volume Mixer**. The strip shows up
   to three app names, their volume levels and mute states.
2. Turn a dial to change its app by five percentage points per click. Press a
   dial or tap its strip zone to toggle mute.
3. Press **Volume Mixer** again to see the next group of apps. The groups wrap
   around. Press **Back** to return to the profile.

## Install on Windows

Use the Windows Volume Mixer plugin artifact from Companion CI, or build the
two files from the repository root on Windows with Node, pnpm and Rust installed.

```sh
pnpm --filter pimus-plugins build:volume-mixer
pnpm --filter pimus-plugins build:volume-mixer-tool
```

Place `volume-mixer.js` and `volume-mixer-tool.exe` together in **Open plugins
folder**, or point `plugins_dir` to the repo's `plugins/dist` directory. Add a
tile to the active profile's `tiles` list and choose **Settings → Reload configuration**.

```yaml
- plugin: volume-mixer
  label: Volume Mixer
```

Use a companion and Pi controller with Remote dial support. The helper runs
in the background and controls Windows playback sessions without switching
focus. Apps using exclusive audio or bypassing the Windows session mixer may
have to be adjusted in the app.

## Try it in Playground

Build or copy just `volume-mixer.js`, add the tile, then select **Use
playground**. The plugin uses simulated apps on both Windows and Mac. Open
**Remote**, press **Volume Mixer** and turn or press the three browser dials.
See the [Playground setup](../../docs/playground.md#try-the-pimus-remote-companion).
