Sieve CLI (npm package `sieve-core-cli`; the command is `sieve`).

- `sieve test`: run every pattern's and list's examples over the merged layers (core, user, repo).
- `sieve install`: write Claude Code's hooks for the project from `hooks.json`, and the skills Sieve ships into
  `.claude/skills`.
- `sieve check`: validate every file in every layer, list the rule files' rules no part of Sieve enforces and any hook
  event no part runs at (listed, not failed), and warn of transcript entries of kinds the reader doesn't know
  (counted in the reading log, never read; `transcript.kinds` in `rules.json`). Where the repo names its fault tests
  (settings `known_faults.paths`), it prints how many are still marked as known failures (`it.fails(`,
  `test.fails(`, or a local alias) and names each, listed, not failed; `--records` prints the same line after its
  report. Where the reading pass has read pieces more than once (settings `reading.runs`), it prints how often its
  readings disagreed: of the items and status changes they filed between them, how many not every reading made; and,
  where a tie-break reading was asked about those (settings `reading.tiebreak`), how many it settled and how many stay
  split (filed and marked unsure, shown in the app, left out of the brief; each is in the reading log).
- `sieve check --records [--since <time> | --pr <number>]`: whether the recorded work is clean: every committed change
  has a reason (an approved item or an open commitment) and SemAtlas's links, every commit its record and its work on
  record, nothing is left uncommitted or committed outside a recorded call, and no records file is damaged. The changes
  one commit carried without a reason are one problem, under that commit. Exits 1 when it isn't. It reads the project's
  records from any of its checkouts (a worktree's are its main checkout's); `--pr` also looks in the project's other
  copies on this machine, and says that copies elsewhere weren't searched. `--set-aside-damage` moves a records file's
  unreadable lines into `<file>.damaged` first.
- `sieve store [--clean]`: what Sieve's snapshot store holds and what the recorded changes put there (binary content
  not in the repository is left out); `--clean` removes what nothing needs any more.
- `sieve subscribe --when <edit:path|commit|tests_pass|tests_fail|build_pass|build_fail> --bring <ids> --why <text>`,
  `sieve unsubscribe <s-id>`, `sieve subscriptions`: only while settings `subscriptions.enabled` is on (off by
  default). The command checks what is asked; Sieve's hook records it for the session and agent that ran it and
  brings those records back when that happens. No option can set a priority, an order or a scope, or drop anything.
- `sieve commitment add <what>`: file an open commitment (a fault found along the way, say) and print its id, which a
  commit can name.
- `sieve problem fixed <p-id> --by <#PR or commit>`: settle an open problem (a fault found) as fixed, checked the same
  way as `commitment done` below: the work merged, and the judge finding it is this fault's fix.
- `sieve commitment done <id> --by <#PR or commit>`: settle an open commitment as completed, once that pull request is
  merged or that commit is on the main branch (checked in git; refused otherwise), and the judge finds its work does
  what the commitment says (its commits and diff shown; refused with why when it doesn't; with no model, settled with
  a note that the work wasn't checked). For work finished under another id,
  or before the commitment was filed: a merged commit naming the commitment's own id settles it without this.
- `sieve tie-old`: tie the untied changes of commits recorded before commits tied anything to what each commit's
  message names (an item of the read-back open when it was made, or a commitment); what no message names stays untied.
  It also takes old silent ties to a read-back's only item off changes no commit carried (pulls and the like). First
  it repairs records written before pulls were marked: old changes that were pulls or plain merges of commits made
  elsewhere are marked as such, and changes a commit carried though they are pulls or were made in another checkout
  are taken off it. Last, each decision with no work on record takes the recorded changes of the turn it was said in
  (and of the pulls and merged pull requests that turn or its words name), read from its session's transcript; and
  lines of the main checkout that came in from another checkout before origins were carried across take back the
  origin that checkout's map keeps for them. Safe to run again.
- `sieve explain [path]`: what each layer changed (or every value under a path) and where it came from.
- `sieve setup [--remote <ssh name>]`: describe the machines, the cliproxy and its models in `systems.json`, then list
  the questions left; `sieve setup questions`, `sieve setup answer <path> <value>`, `sieve setup skip <path>`.
- `sieve rules`: the rules Sieve reads from CLAUDE.md and the files it loads, each with its kind (a pointer or a fact
  never applies), when it applies, and what part of Sieve enforces it, or "not enforced".
- `sieve skills`: every skill Claude Code can load here, whether this repo allows it, and what happened with each;
  `sieve skills on|off <name>` allows or stops one (then `sieve install`).
- `sieve extensions`: the extensions Sieve knows (optional parts outside the core), and whether each is on here;
  `sieve extensions on|off <name>` switches one in this repo and installs the hooks at once.
- `sieve app [--port N]`: the app that displays and configures Sieve, on 127.0.0.1 (port 7341 unless given). It
  starts again on each new build, at the same address.
- `sieve changes [--item <number or words>]`: the recorded changes with the approved item each was for and the linked
  commits, or one item's code changes.
- `sieve where <code id | name>`, `sieve units <file>`: where a unit of code is now, and a file's units with their ids.
  For an item with no code on record here, `where` searches the project's other copies on this machine, and says so.
- `sieve governs <unit | code id | file[:line[:col]]>`: what governs code: the items linked to it whose work it carries, history
  (items whose lines there are all replaced, or that the owner took back), and where its lines came from (unknown when
  written outside recorded sessions).
- `sieve atlas correct is|lost|unlink ... --why <why>`: put a wrong SemAtlas id or link right, recorded with who, why and
  when; `sieve atlas corrections` lists them; `sieve atlas eval` scores SemAtlas on its labelled cases.
- A switched-on extension can add its own commands (`sieve extensions` lists them), getting every argument after its
  word: the extension `meaning` adds `sieve find "<question>" [--all]`, ranked guesses by word match over the code's
  descriptions, the buckets, the changes and the commits; a best match that is a decision or item with a recorded link
  to its code is printed first, as on record; the extension `visual` adds `sieve visual capture`, `captures`, `diff`,
  `attribute`, `regions`, `where`, `record`, `govern`, `correct-entry`, `clean`, `eval`, `reference add`,
  `references`, `compare` and `look` (`sieve visual` with no command prints their usage).

The project is `--project`, else `SIEVE_PROJECT`, else `CLAUDE_PROJECT_DIR`, else the current folder. `sieve` with no
command prints the full usage.
