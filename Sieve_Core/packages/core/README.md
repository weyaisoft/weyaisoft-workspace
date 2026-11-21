# sieve-core

Sieve keeps the right things in a Claude Code agent's context and enforces the owner's rules, through Claude Code
hooks. Install it with the `sieve` command from `sieve-core-cli`:

```
npm install --save-dev sieve-core-cli
npx sieve install      # writes Sieve's hooks into .claude/settings.json
npx sieve check        # validates Sieve's configuration
npx sieve app          # a local page that shows and configures Sieve
```

What it does, at Claude Code's hook moments:

- **Before execution:** a brief of what is still live in the project (goals, open questions, decisions, outstanding
  work, what went wrong), and the approval read-back: when the owner answers or approves, the agent reads back what
  it will do and changes nothing until the owner says yes.
- **Before a tool:** the hold on changes while a read-back waits, and the core rules checked by pattern (no secrets
  written into files; files edited with the edit tools, not shell commands).
- **After a tool:** a record of every call and of exactly what it changed, tied to the approved item it was for, with
  lasting ids for the code it touched.
- **On stop and compaction:** what was said is filed into buckets by a model through the local cliproxy; changes made
  without approval and promises left undone are reported; what a compaction summary dropped is brought back.

Configuration is in three layers (the core's files in `config/`, the user's `~/.sieve/config/`, the repository's
`.sieve/config/`). Models are called only through a cliproxy on the same machine, never with a provider API key.
