# Pimus Remote

Pimus Remote runs in the Windows system tray or the macOS menu bar. Its menu
shows the connection status. **Profiles** switches profiles and **Manage
profiles** opens their folder; **Plugins** holds plugin settings and **Manage
plugins** opens the plugins folder. **Settings** has **Edit settings.yml**,
**Reload configuration** and **Open at login**, which starts the app when you
sign in to your computer. Choose **Reload configuration** after editing files.
Invalid changes leave the last valid layout active and show the error in the
menu.

## Setup

On the Pi with the Stream Deck, set these inventory variables and run full
provisioning for that unit to rebuild the USB gadget:

```yaml
usb_audio_gadget_enabled: true
remote_tiles_enabled: true
remote_tiles_transport: usb
```

Connect the desktop using the existing
[USB audio wiring](../../docs/hardware.md#wiring-the-usb-sound-card), including
the data cable with VBUS isolated on a Pi 4B. Start the app and open **Remote**
on the deck. The app finds the USB serial interface automatically. Only the
computer attached to the Pi can supply faces and receive presses in USB mode.

## Profiles and plugins

Choose **Profiles** from the tray menu to switch immediately. The selected
profile is marked in the menu. Set `startup_profile` in
[settings.yml](examples/settings.yml) to choose the profile for the next launch.
The tray switch applies for the current run.

Each `.yml` file in **Profiles → Manage profiles** defines one profile. The file
name identifies it and an optional `label` is what appears in the tray.
See the [Work](examples/profiles/work.yml) and [Gaming](examples/profiles/gaming.yml)
profiles. Their `tiles` lists fill up to seven slots in reading order.
Older controllers show the first six slots. Use
`null` for an empty slot. A tile needs a `label` and can have an `icon` and a hex
`color`. Add `url` for a shortcut or `plugin` for a dynamic tile. A URL uses
your default browser unless you set `browser: chrome`.

A plugin tile can have a keyboard `shortcut` such as `Ctrl+Alt+Shift+M`.
Use one letter or digit with one or more modifiers (`Ctrl`, `Alt`, `Shift`,
or `Cmd`/`Win`).

For a tile that opens an installed app and shows its icon and name, use
[App Shortcut](../../plugins/app-shortcut/README.md). The Gaming example uses it for Chrome.
Add [Audio](../../plugins/audio/README.md) to switch the Windows output and
control app volumes, or try the simulated version in Playground.
Add [Profile Switch](../../plugins/profile-switch/README.md) to change profiles
from a key.
Add [Sleep](../../plugins/sleep/README.md) to put the computer running the
companion to sleep from a key, or [Vorssaint Keep Awake](../../plugins/vorssaint-keep-awake/README.md)
to keep a Mac awake through Vorssaint.

On first launch, the app creates settings and the example profiles. It imports
layouts and the selected startup profile from an existing `config.yml` and
keeps that original file.

Use `@pimus/remote-plugin` to write plugins and build them into standalone
files. The [plugin guide](../../docs/remote-plugins.md) covers installation, the
API and examples for a counter, stopwatch, submenu and JSON status tile.

For plugins built in this repository, point `plugins_dir` at the
[plugins workspace output](../../plugins/README.md).

**Plugins** lists every installed plugin by filename. A plugin in the active
profile can add settings to its submenu. See the [authoring guide](../../docs/remote-plugins.md#tray-settings)
and the bundled [Octocle tiles](../../plugins/octocle/README.md).

## Try it without hardware

Run `PLAYGROUND_OFFLINE=1 make playground` from the repo root. Select
**Debug → Use playground** from the tray menu and open **Remote** on the
[browser deck](http://127.0.0.1:8787/). Your configured plugins run in the
companion and respond to clicks on the fake deck. The mode uses a loopback
connection and previews web and standalone keyboard shortcuts. The Discord
plugin and Steam tiles backed by your local library use their desktop apps.
Uncheck **Use playground** to go back to USB.

## Required software

Building the companion needs the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)
plus this repository's Node workspace. The rest of the project's tools, including
the Docker toolbox that deploys to the amps, are in [setup](../../docs/setup.md#2-prepare-the-control-computer).

On both systems:

- **Node.js 26** and **pnpm 11.17.0**, the versions pinned in the root
  `package.json`. With [Volta](https://volta.sh), Node follows the pin on its
  own; pnpm needs Volta's pnpm support turned on, or install scripts cannot
  find `node`:

  ```sh
  # Set VOLTA_FEATURE_PNPM=1 permanently (Windows: user environment variable)
  volta install pnpm@11.17.0
  ```

- **Rust**, the stable toolchain from [rustup](https://rustup.rs).
- **make**.

On macOS (Apple Silicon, macOS 14 or newer):

- **Xcode Command Line Tools**: `xcode-select --install`.

On Windows (x64):

- **Visual Studio 2022 Build Tools** with the *Desktop development with C++*
  workload, which the MSVC Rust toolchain links with.
- **WebView2**, which ships with Windows 10 and 11.
- A GNU make on `PATH` (GnuWin32's 3.81 works). `make remote-install` runs
  from Command Prompt, PowerShell, or Git Bash.

```powershell
winget install Rustlang.Rustup
winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
winget install GnuWin32.Make
```

Open a new terminal after installing so `cargo` is on `PATH`.

## Rebuild and install on this computer

Run `make remote-install` from the repository root.

- On macOS it builds the `.app`, replaces the copy in `/Applications`, and
  opens it.
- On Windows it builds the NSIS installer, quits a running copy, installs it
  silently for the current user, and opens it.

If Discord mute stops syncing after an update, remove and re-add Pimus Remote
under **System Settings → Privacy & Security → Accessibility**.

## Build installers

Install the [required software](#required-software), then:

```sh
pnpm install --frozen-lockfile
pnpm --filter pimus-remote-companion tauri build
```

Build the DMG on Apple Silicon macOS 14 or newer and the NSIS installer on x64
Windows. Installers are under `src-tauri/target/release/bundle/`. The Companion
CI job builds both packages as workflow artifacts. Local builds are unsigned.
