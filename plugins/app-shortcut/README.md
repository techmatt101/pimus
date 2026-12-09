# App Shortcut

Press the tile to open an installed desktop app. The tile reads the app's
display name and icon from the computer that runs Pimus Remote. It also opens
the app in Playground.

Chrome is configured in the Gaming profile:

```yaml
- plugin: app-shortcut
  label: Chrome
  options:
    macos: com.google.Chrome
    windows: chrome.exe
```

Use a bundle identifier or an absolute `.app` path on macOS. On Windows, use a
registered executable name or an absolute `.exe` path. The `label` is shown
until the app's name is available.

App Shortcut ships with the companion build that supports application lookup.
To use a custom build of the plugin from this workspace, run
`pnpm --filter pimus-plugins build:app-shortcut` and reload configuration.
An older companion can use an optional web fallback from the profile while
you update it:

```yaml
    fallback:
      url: https://www.google.com/
      browser: chrome
```

For an older companion you can save the installed app's name and base64 PNG
icon in `plugin-data/app-shortcut/` as a JSON record with `name`, `icon`, and
the matching `macos` or `windows` target. The updated companion reads these
details directly from the OS.
