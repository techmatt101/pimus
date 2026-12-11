# Octocle

Pimus Remote includes two read-only Octocle plugins. Add them to a profile's
`tiles` list, and give the CI tile your GitHub or Gitea username for the
paired organisation as its `login` option. New Work profiles already include
both tiles; add the `login` yourself.

```yaml
- plugin: octocle-ci
  label: Your CI
  options:
    login: your-code-host-username
- plugin: octocle-problems
  label: Problems
```

This selects the pull requests you authored, matching Octocle’s **Your** view.
The Problems tile uses the paired organisation and needs no login. Both tiles
share one Octocle connection, so the CI login also applies when you switch the
Problems strip to the CI feed. If you set `plugin_settings.octocle.login` in
`settings.yml` before, move its value to the CI tile’s `options.login`; the
old setting is no longer read.

Choose **Settings → Reload configuration**, then **Plugins → Octocle → Pair Octocle…** in the tray.
Approve the code in Octocle in your browser. Use the organisation’s
**Authorise TV monitor** settings if you’re pairing with a different
organisation from your default. The companion saves the device session in
macOS Keychain or Windows Credential Manager.

- **Your CI** shows your pull requests with check or deploy status. Press
  the tile to show a wide PR summary with job progress on the strip.
- **Problems** shows recent open problems. Press the tile to show the open
  and unassigned counts, the newest title, repository, age and occurrences.
- Turn the left dial to browse entries, the middle dial to page through a
  long title, and the third dial to switch feeds. Press the left dial to open
  the entry in your browser. Press the tile again or use Back to dismiss the
  strip. The Work keys and clock remain visible while the strip is open.

The canvas strip requires an up-to-date companion and controller or Playground.

Set `options: {demo: true}` on either tile to try the strip and dials with
sample data without pairing.
