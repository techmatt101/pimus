# Audio

Choose where Windows plays and how loud each app is, from one tile. Turn a
game down to hear your friends without leaving fullscreen.

Press **Audio** to open its page:

- **Keys** pick the output. There is one key per device and the current one is
  lit. Press another to switch to it. Windows' default device and its
  communications device move together, so games, music and voice chat all
  follow, except in apps set to a device of their own.
- **Dials** set app volumes. The strip shows up to three apps. Turn a dial to
  change its app by five percentage points per click, and press it or tap its
  strip zone to mute. With more than three apps, a **More apps** key shows the
  next group.

Press **Back** to return to the profile. The fourth dial still controls the
amp. The icon on the profile tile shows the kind of output in use: speakers,
headphones, a headset or a display.

## Setup

The plugin comes with Pimus Remote, and the Gaming profile already has the
tile. Add it to another profile's `tiles` list:

```yaml
- plugin: audio
  label: Audio
  options:
    outputs:
      - match: FiiO
        label: Headphones
        icon: headphones
      - match: Steam Streaming
        hide: true
```

`outputs` is optional. Each entry applies to the devices whose Windows name,
such as `Speakers (FiiO K11 R2R)`, contains `match`, ignoring case. `label`
renames the device, `icon` picks `speakers`, `headphones`, `headset` or
`display`, and `hide` leaves it off the page unless it is the current output.

This plugin replaces Volume Mixer. Change `plugin: volume-mixer` to
`plugin: audio` in your own profiles.

The tile needs Windows and says **Unavailable** elsewhere. The dials need a Pi
controller with Remote dial support.

## How it works

The helper, `audio-tool`, uses Windows Core Audio. It finds apps on every
active output. An app appears once Windows has created an audio session for
it, and sessions from the same executable share a dial where the process can
be identified. Apps using exclusive audio or bypassing the Windows session
mixer may have to be adjusted in the app.

Windows has no public way to change the default device, so the helper uses the
undocumented `IPolicyConfig` interface, as other audio switchers do. Pimus
Remote ships the helper beside its bundled plugins. It is written in Rust and
its source is in [`native/`](native/).

To work on the plugin, build it and the helper into `plugins/dist`:

```sh
pnpm --filter pimus-plugins build:audio
pnpm --filter pimus-plugins build:audio-tool
```

## Try it in Playground

Add the tile, then select **Use playground**. The plugin simulates three
outputs and seven apps on both Windows and Mac.
See the [Playground setup](../../docs/playground.md#try-the-pimus-remote-companion).
