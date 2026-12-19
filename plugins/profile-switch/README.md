# Profile Switch tile

Press the tile to open the next profile, in the order of the tray's
**Profiles** menu. The last one wraps to the first. Add the tile to every profile so you can switch back:

```yaml
- plugin: profile-switch
  label: Profile
```

Like the tray menu, a switch lasts for the current run. `startup_profile` in
`settings.yml` still chooses the profile for the next launch.

Build it with `pnpm --filter pimus-plugins build:profile-switch`, then copy
`plugins/dist/profile-switch.js` to **Plugins → Manage plugins** or use
[the plugin output](../README.md) as your `plugins_dir`. The tile shows
**Update Pimus Remote** on a companion that cannot switch profiles from a plugin.
