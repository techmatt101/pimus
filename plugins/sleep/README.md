# Sleep tile

Press **Sleep** on the Remote page to put the computer running Pimus Remote
to sleep. The tile supports macOS and Windows. In Playground it displays
**Would sleep** when pressed.

From the repository root, build the plugin and its helper on the target OS.
The helper build requires Rust and Cargo.

```sh
pnpm --filter pimus-plugins build:sleep
pnpm --filter pimus-plugins build:sleep-tool
```

The files are `plugins/dist/sleep.js` and `plugins/dist/sleep-tool` on macOS
or `plugins/dist/sleep-tool.exe` on Windows. CI also builds a Sleep plugin
artifact for each OS. Keep the two files in the same plugin directory, or use
the [workspace output](../README.md) as your `plugins_dir`.
The macOS helper needs executable permission (`chmod +x sleep-tool`).

Add the tile to the `tiles` list in your active profile and choose
**Settings → Reload configuration** in the Pimus Remote tray.

```yaml
- plugin: sleep
  label: Sleep
```

On macOS the helper uses `pmset sleepnow`. On Windows it uses the system
suspend API with wake events enabled. [macOS pmset manual](https://github.com/apple-oss-distributions/PowerManagement/blob/main/pmset/pmset.1),
[Windows suspend API](https://learn.microsoft.com/en-us/windows/win32/api/powrprof/nf-powrprof-setsuspendstate).

A computer that denies the request shows **Sleep failed** on the tile.
