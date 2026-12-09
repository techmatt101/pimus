# AI Agents tile

AI Agents shows local Claude Code and Codex activity for your OS account.
The tile shows the three most recently active sessions, with each project's
agent and status on the same tile. A `+N more` line counts additional sessions.
The tile updates by itself.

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
in its environment. It sends only agent names, short project labels and
statuses to the deck. Session files are internal formats and may change with
agent updates.
