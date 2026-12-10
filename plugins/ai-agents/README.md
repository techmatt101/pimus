# AI Agents tile

AI Agents shows local Claude Code and Codex activity for your OS account.
The tile shows the three most recently active sessions, with each project's
agent and status on the same tile. A `+N more` line counts additional sessions.
The tile updates by itself.

Press **AI Agents** to open the session details on the bottom screen. Each
column shows the agent, project, state and time since its last reported update.
Working sessions appear first, followed by waiting sessions and then the rest.
Press the same key again to cycle through groups of three and press **Back** to
return to the profile. The detail view uses the companion and controller's
Remote dial support.

Add the tile to the `tiles` list in a profile:

```yaml
- plugin: ai-agents
  label: AI Agents
  icon: ✦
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
in its environment. The detail view uses agent names, short project labels,
statuses and update times. Session files are internal formats and may change
with agent updates.
