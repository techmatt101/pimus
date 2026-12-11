# Octocle

Pimus Remote includes two read-only Octocle plugins. Add your GitHub or Gitea
username for the paired organisation in **Open settings.yml**.

```yaml
plugin_settings:
  octocle:
    login: your-code-host-username
```

This selects the pull requests you authored, matching Octocle’s **Your** view.
The Problems tile uses the paired organisation. If you used the earlier
`octocle_login` setting, move its value to `plugin_settings.octocle.login`.

On an existing Work profile, replace the sample CI and Logs tiles with these
entries in the `tiles` list. New Work profiles already include them.

```yaml
- plugin: octocle-ci
  label: Your CI
- plugin: octocle-problems
  label: Problems
```

Choose **Reload configuration**, then **Plugin settings → Octocle → Pair Octocle…** in the tray.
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
