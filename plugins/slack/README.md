# Slack tile

Slack shows personal unread counts for the one-to-one DMs you choose. The most
unread conversations appear first. Press the tile to open Slack in your
browser.

## Try the tile

Build the plugin as described in the [plugin workspace guide](../README.md).
Add this entry to the `tiles` list in the active profile and select
**Settings → Reload configuration**.

```yaml
- plugin: slack
  label: Slack
  options:
    demo: true
```

The demo displays sample counts and uses no Slack credentials. In the
[playground](../../docs/playground.md#try-the-pimus-remote-companion), a key
press reports the URL it would open.

## Show your own DMs

1. Use a Slack app installed in your workspace with the **user** OAuth scope
   `im:read`. Copy its User OAuth Token. Workspace approval may be required.
   [Slack API reference](https://docs.slack.dev/reference/methods/conversations.info/)
2. Beside the companion's `settings.yml`, create
   `plugin-data/slack/credentials.json` containing
   `{"token":"YOUR_USER_OAUTH_TOKEN"}`. **Settings → Edit settings.yml** in the tray
   locates the configuration directory. The usual path is
   `~/Library/Application Support/app.pimus.remote` on macOS or
   `%APPDATA%\app.pimus.remote` on Windows. Keep the credentials file private.
3. In Slack, copy a link to a one-to-one DM and use its conversation ID
   starting with `D`. Set a short label for each DM and an optional workspace
   URL for the press action.

```yaml
- plugin: slack
  label: Slack
  options:
    url: https://app.slack.com/client/T0123456789
    dms:
      - id: D0123456789
        label: Design
      - id: D9876543210
        label: Support
```

The plugin runs in the existing companion. Build or copy the plugin file and reload the configuration when it changes. Choose up to ten DMs. Reload after editing the profile. The tile refreshes
every 30 seconds and shows **Caught up** when the watched DMs are clear. It
shows a setup or access message if it can't read the counts. The companion
sends only labels and counts to the deck.
