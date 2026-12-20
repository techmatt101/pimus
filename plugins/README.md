# Pimus plugins

This workspace holds plugins developed alongside Pimus Remote. Run from the
repository root:

```sh
pnpm --filter pimus-plugins dev
```

The watcher builds [AI Agents](ai-agents/README.md), [App Shortcut](app-shortcut/README.md), [Audio](audio/README.md),
[Discord](discord/README.md), [Hue Sync](hue-sync/README.md), [Profile Switch](profile-switch/README.md), [Slack](slack/README.md), [Sleep](sleep/README.md), [Steam](steam/README.md),
[Vorssaint Keep Awake](vorssaint-keep-awake/README.md)
and the [Octocle CI and Problems tiles](octocle/README.md)
into `plugins/dist`. In the companion's **Settings → Edit settings.yml**, set
`plugins_dir` to the absolute path of the repo's `plugins/dist` directory.
The path can also be relative to `settings.yml`. Files in this directory take
precedence when a plugin has the same name as one in the standard folder.

```yaml
plugins_dir: "/absolute/path/to/pimus/plugins/dist"
```

Add the plugin by name to the active profile and choose **Reload
configuration**. Reload again after a rebuild to pick up code changes. The
[playground](../docs/playground.md#try-the-pimus-remote-companion) can display
the same tile without a physical Stream Deck.
