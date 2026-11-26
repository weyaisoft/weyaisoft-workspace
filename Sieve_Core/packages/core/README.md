# sieve-core

Sieve keeps the right things in a Claude Code agent's context and enforces the owner's rules, through Claude Code
hooks. Install it with the `sieve` command from `sieve-core-cli`:

```
npm install --save-dev sieve-core-cli
npx sieve setup        # describes this machine, its cliproxy and models in .sieve/config/systems.json
npx sieve install      # writes Sieve's hooks into .claude/settings.json, and its skills into .claude/skills
npx sieve check        # validates Sieve's configuration
npx sieve app          # a local page that shows and configures Sieve
```

What it does, at Claude Code's hook moments:

- **Before execution:** a brief of what is still live in the project (goals, open questions, decisions, outstanding
  work, what went wrong), each line saying who decided it (the owner, the agent, a relayed message, a paste) and the
  session and date, given whole: past Claude Code's 10,000 characters per hook output it comes in standalone parts
  through extra session-start hooks, then with the next prompt and tool calls, and nothing is changed until every part
  has arrived; a record line the brief, compaction repair or a before-edit note already gave this agent since the last
  compaction isn't given again (a resume keeps the conversation that holds it; a compaction or /clear starts afresh);
  subscriptions, off unless settings `subscriptions.enabled` is on (an experiment, research #564 stage 2): a commitment or
  decision whose words name an edit of a file, a commit or a test or build outcome is brought back when that happens,
  with no choice left to the agent; it comes after everything else Sieve gives, only in the room left, labelled as data
  (`subscriptions.ts`); for research #564's E3b experiment only, settings `subscriptions.experiment` (all off) add
  conditions on facts and problems, the record's whole words at each firing, a stop-once delivery before the call, and
  records the owner's message names;
  and the approval read-back: the agent writes each proposal as a read-back of what it will
  do and what that changes, so the owner's yes confirms it in one round; an answer that changes it is read back
  again, and nothing changes until the owner says yes; a yes after the owner only asked questions about a read-back
  confirms it as it stands, with no second round. A clear order from the owner is acted on straight away, with no
  read-back, unless it is unclear, deletes, publishes, rewrites history or overrules a decision. Only the owner's own
  words count: another agent's message
  relayed into the owner's channel, Claude Code's summary or text the owner pasted never confirms anything and is
  never filed as the owner's.
- **Before a tool:** the hold on changes while a read-back waits, on that read-back's own work only (commands that
  only read, test runs, and work approved earlier still run), the core rules
  checked by pattern (no secrets written into files or printed by a command; files edited with the edit tools, not
  shell commands; a whole test suite, with no test file or name, only in a turn whose owner message asked for a full
  run: `scoped_tests`), a call that puts back a decision the owner replaced, goes against a current one, or does what an
  open commitment says must wait ("before anything runs"), judged by the model and stopped until the owner's yes,
  skills the repository doesn't allow stopped, and context on the code about to be edited. The same core stops deny a
  call at the permission dialog.
- **After a tool:** a record of every call and of exactly what it changed, tied to the approved item it was for, with
  lasting ids for the code it touched.
- **On stop and compaction:** what was said is filed into buckets by a model through the local cliproxy, each piece
  read twice by default (`reading.runs`): what only one reading files is filed marked unsure, and every disagreement
  is logged and counted by `sieve check`; each decision is tied to the recorded changes of the turn it was said in
  (and of the pulls and merged pull requests it names), so a question about it finds its code. A turn that ends on a
  promise ("I'll check it next.") or while work the agent said it would do is still outstanding is sent back once to
  do it, or to say why it can't be done now (`no_stop_on_promise`; never while the reply waits for the owner), and so
  is one that leaves open a fault the agent filed or recorded in the session. A reply asking the owner to approve a
  delete, publish, history rewrite, overruled decision or open choice with no read-back in it is sent back to write
  one (`readback_same_reply`); a design, plan, proposal or research written under an approval to write it is sent
  back, and its merge stopped, until its content has its own confirmed read-back or the owner orders it merged or
  built (`content_readback`); and a reply saying the owner said or asked something their own messages don't say is
  sent back (`no_false_attribution`; what they approved or decided may come from a read-back they confirmed). Changes
  made without approval, promises left undone (or said to be with a background agent still running, when the guards
  extension knows it), and a secret in the agent's or a sub-agent's reply are reported; what a compaction summary dropped, changed or reversed is
  brought back as the record has it, and a write that uses the summary's wrong value is stopped. In a one-shot
  `claude -p` run, where the background stop work never starts, it runs at session end.
- **Records rules** (core, each switchable by its id): a commit whose changes have no reason (an approved item or an
  open commitment, named in its command, its message or message file, or the agent's words before it in the same turn) is stopped
  (`reason_per_commit`); `gh pr merge` is stopped until the pull request's records are clean (`merge_when_clean`); a
  turn that says work is done while the records of the agent's own work aren't clean is sent back once
  (`done_means_checked`); and where a repository names its fault tests (`known_faults.paths`), a turn claiming the
  whole system works or every fault is fixed is sent back while any is still marked as a known failure
  (`known_faults`). `sieve check --records` shows the report; `sieve commitment add` files a fault found along the way, and `sieve commitment done <id> --by <#PR or commit>` settles one whose work is merged and, judged by the model,
  does what the commitment says.
- **Skills:** which skills a repository allows (`sieve skills on|off <name>`), a suggestion when one fits the owner's
  message, and a record of what was used. A rule can require a skill for certain work: when a commit, pull request
  or publish includes changes the skill covers, and at the end of a turn that made them. Every such check starts off
  except the documents check: Sieve ships a `keep-docs-current` skill, and committing code changes with no document
  changes, or publishing, is warned about until it has been used.

- **Extensions:** optional parts outside the core, each switched on or off per repository (`sieve extensions on|off
  <name>`, or the app). A new repository starts with every one off. Sieve ships its own in `extensions/`; another is
  named by its folder. An extension can count numbers of its own, which the app's Extensions page shows. Shipped: `evidence`, which checks "tests pass", "builds" and "done" claims (read by the core's
  claim reader: the model judge, the patterns as the last fallback) against the test, build, lint and check runs
  (judged by the runner's own summary line; each run knows what it covers and where it ran), reports the ones the runs
  don't back, and lists work marked done with no passing run behind it, to the owner as well as the agent; and `guards`, which stops a force-push, a history rewrite, a write
  outside the repository (its worktrees, temp, Claude Code's memory and listed paths allowed), more than three
  sub-agents or delegates at once, a sub-agent run in the foreground beside others or for long work, and a detached
  run, before the tool runs. The owner's yes to a read-back naming a stopped call
  lets that one call through, and stands again if that call fails. And `meaning`, search by meaning: the batch model describes each unit of code in plain
  words (in the background), and word search over those descriptions, the code, the buckets, the changes and the
  commits gives ranked guesses: `sieve find "<question>"` (when the best match is a decision or item with a recorded
  link to its code, it is shown first as on record, with that code), the decisions and tasks that may be related to code about
  to be edited where no recorded link exists, and the earlier items a newly filed one may be the same as. Every result
  is marked as a guess, never an answer or a link. And `visual`, what agents can see changed in anything a user sees:
  declared screens captured in a hidden headless Chrome or Edge, with their regions, masks and comparison context
  (`sieve visual capture`, `captures`); lasting region ids and diffs of comparable captures, structural and pixel
  apart (`diff`, `regions`, `eval`); each region tied to the code that draws it (`where`, `govern`), the regions an
  edit's code draws shown before it, and a visual done-claim with no capture after the last change sent back;
  screens whose drawing code changed captured at Stop (`visual.auto_capture`); references approved only by the
  owner's confirmed read-back and the latest capture compared against them (`reference add`, `references`,
  `compare`); a pasted picture matched to its screen (`look`); a record per region (`record`), cause shown by
  reproduction (`attribute`), and image retention (`clean`). Pictures go to models only where settings
  `models.images` allows. Renders beyond web pages (Blender, animation, games) are not built yet.

The hooks `sieve install` writes run the package's launcher, `launch.js` (also the `sieve-hook` command), which runs
`dist/hook.js`. Where Sieve is built from source, `npm run build` seals each finished build (`launch.js --seal`) and
the launcher runs the last sealed one, so a hook that starts during a build never loads half of it.

Configuration is in three layers (the core's files in `config/`, the user's `~/.sieve/config/`, the repository's
`.sieve/config/`), with a switched-on extension's settings and rules as a layer after the core's. Models are called only through a cliproxy on the same machine, never with a provider API key.
