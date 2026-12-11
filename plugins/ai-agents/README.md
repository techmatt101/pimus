# AI Agents tile

AI Agents shows local Claude Code and Codex activity for your OS account.
The tile shows a robot icon and the total session count above its profile label.
Amber means at least one session is waiting for input. Otherwise, green means at
least one session is working and slate means the agents are idle.

Press the summary tile to open a grid of up to seven robots, one per session.
Working sessions appear first, followed by waiting sessions and then the rest.
Turn the left dial to browse more sessions. The strip shows the page count
over that dial and the robot tiles show their own project and state. Press
**Back** to return to the profile. Older Remote versions show six robots per
page until both the companion and controller support key 8.

Add the tile to the `tiles` list in a profile:

```yaml
- plugin: ai-agents
  label: AI Agents
```

Build the plugin and point the companion to [the plugin output](../README.md).
No agent configuration is needed.

- **Claude Code** reads the account's live session records from
  `~/.claude/sessions`. Open sessions appear even if they were started before
  Pimus. Working, waiting and idle are separate states.
- **Codex** reads turn boundaries from recently updated rollouts in
  `~/.codex/sessions`. It shows active and recently finished turns. Rollouts
  cannot reliably reveal unprompted idle sessions or pending approvals.

The companion honours `CLAUDE_CONFIG_DIR` and `CODEX_HOME` when they are set
in its environment. The grid uses agent names, short project labels and
statuses. Session files are internal formats and may change with agent updates.
