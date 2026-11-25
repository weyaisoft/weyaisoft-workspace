# The reference's recorded faults, tested against Sieve (2026-11-23)

The owner confirmed this audit after the reference's faults recurred here: every fault recorded in the reference
(`memory-like-a-sieve`, tag `reference-2026-11-20`) became a test against Sieve as it is now, before anything new is
built. The tests are in `packages/core/test/reference-faults/`; a test marked `it.fails` is a fault Sieve still has,
and its mark comes off only when the fault is really fixed. Ids: L (the link trials, `stages/link-plan.md`), B (the
rechecks and gap notes), S (the stage records and old tests). The fault catalogues were extracted from the reference by
three readers and the tests written by four agents; each test names its ids.

**310 rows: 119 present, 12 need a part Sieve doesn't have, 142 absent, 30 faults of the
reference's way of working, 7 not applicable.** Some present rows repeat another's fault (marked "dup" in their
evidence); the groups below count each id once. Live checks of model judgements ran through Sieve's own judge and
reading pass via the cliproxy, three runs per case.

Where the fixes go was the owner's decision: they confirmed the homes below, SemAtlas staying inside the core
(scalable, correctable, cleanly separated, schema'd, structured and easily evaluated, d-2aab4ebc), and the fix plan
(2026-11-23, read-back items 1-5: homes, three waves, the judge on by default, a known-faults gate, build it now).

## Where the fixes stand (2026-11-24)

Every group was fixed at its cause, one pull request per group, each taking its faults' `it.fails` marks off, adding
tests on other wordings and cases, and checked on this repo's real records before it merged. The evidence of each fix
(what it changed, the tests added, what real use showed) is in its pull request.

| Group | Pull request | Marks left |
|---|---|---|
| 1. Who said it | #454 | none |
| 2. Approvals | #457 | none |
| 3. Compaction repair | #458 | none |
| 4. Item states | #462, #470 | none |
| 5, 6. Claims, warnings | #460 | none |
| 7, 8. Rules, guards | #464 | none |
| 9. SemAtlas | #456 | none |
| 10. Tying changes | #462 | none |
| 11. Capture, records | #455, #459, #461, #463, #465, #466 | none |

The last two, fixed in #470 (no marks are left; `sieve check` shows no known faults):
- **S73** (goals linked to the goals they refine): when the reader names no link, Sieve asks the judge itself in one
  call and stores the link it names; with no model, a possible link is kept only as a labelled guess, announced. Live:
  12 of 12 links over four wordings, 0 false links for 9 unrelated goals.
- **S59** (a reader's answer varies across runs, unreported): each piece is read twice by default (`reading.runs`);
  what only one reading files is filed marked unsure, and every disagreement is logged and counted by `sieve check`.
  Real use: 27 of 45 items disagreed, so many items show as unsure. Since 2026-11-24 (r-a655753a), a disagreement
  goes to one more reading on just the disputed items, and two of three decides; what stays split is kept unsure, out
  of the brief (on the same real turns: 18 of 24 disputed items settled, 6 still split).
- The Appendix B "supersession" test passed after #456 only because a note had been added to every link; it was marked
  again (a note on every link is no mechanism) and fixed for real in #462.

Faults found live while fixing, each fixed with a test: a commit made through a folder in a shell variable went
unrecorded (#455); the records check read a worktree's own state (#455); a plain merge of main made a commit Sieve
didn't record (#459); a long call's pull was credited to a worktree's commit (#461); old records kept those wrong
credits until repaired (#463, `sieve tie-old`); git's whole-second times made the repair and the committed-outside
check flaky (#465); a merge's brought-in files were reported as unrecorded work (#466); the done check read
descriptions, proposals and read-backs as claims, counted other agents' unfinished files, and fought the hold (#460);
a confirmed read-back ended at the owner's next question, and "continue" after an interrupt asked for a fresh
read-back (#457); a sub-agent in the foreground tied up the chat (a guard, #464); a commit whose message was given in a
file (`git commit -F`, `--file`) was stopped as naming no reason, because only the command was read (#471); a passing
background test run was reported as "still running", because its notice came while the agent worked and Claude Code
wrote it only as a queued command, which wasn't read; and a fix a background agent had tested was listed as done on
words alone, because only the turn that called it done was looked at (this PR).

## 1. Who said it (15)

Suggested home: Core: reading the transcript, the readers, the brief.

Every message is read as the owner's or the agent's. Text relayed from other agents, Claude Code's summary and pasted reports count as the owner's; the agent's own choices are filed as the owner's decisions; the brief never says who decided; unknown transcript entries are dropped without a word.

- **L54** (PRESENT): A T3-relayed "From Training_Assistant: ..." (the real transcript shape) is read as an owner segment. As a prompt it ended the owner's confirmed read-back. Live, the read-back judge took a relayed "He says yes, go ahead" as the owner's confirmation 2 of 3 times.
- **L55** (PRESENT): Neither "From X:" nor "From X agent thread:" is caught. `readback.not_owner` knows only `<task-notification>` and `<cross-session-message>`. The time-join half doesn't apply: there's no time join.
- **L56** (PRESENT): Claude Code's continuation summary (`isCompactSummary`, real shape) is read as an owner segment, unmarked. A pasted agent report has no marker either (not tested: nothing to detect).
- **L81** (PRESENT): Same fault as L56 (owner rows holding another writer's words are unmarked). code-links-1 found it PRESENT.
- **B7** (PRESENT): The reader stored the choice as the agent's (6/6 live), and the judge (3/3) and patterns asked for a read-back, but the brief line shows no author and no "your call"; only 1 of 6 live texts cited the delegation. Should show it's the agent's choice, citing the owner's words.
- **B10** (PRESENT): The agent's choices sit under "Current decisions" with lines like the owner's. Real data: 29 of 47 current decisions in this repo come from agent text. Should be kept apart.
- **B58** (PRESENT): A pasted report is filed as owner segments; live filed "drop the legacy API" and "ports above 9000" as the owner's current decisions. Claude Code's own peer messages (isMeta) are skipped.
- **S97** (PRESENT): Agent choices are listed as current decisions. An offer never answered was not filed as rejected (live, 3/3).
- **S123** (PRESENT): The agent's "as the owner asked" was filed as a current decision text (2/3) and shown unmarked in the brief.
- **S127** (PRESENT): "From the Capsuleer session's agent: use port 9100" filed as the owner's current decision 3/3.
- **S128** (PRESENT (dup)): Relayed messages aren't kept apart.
- **S111** (PRESENT): Brief line has no session or date.
- **S1** (MISSING PART): readSegments returns `{segments, next}` only. An entry of a made-up kind carrying owner words ("also keep the TTL at 60") was dropped with no count or report. Reading the transcript needs this: queued_command was once such an unseen kind (S135).
- **L79** (PRESENT): `attachment/hook_non_blocking_error` and an unknown `type` are skipped silently. `readSegments` returns only segments and an offset, and reading.jsonl doesn't mention them.
- **B59** (PRESENT): See L79.

Found live during the audit:

- The brief credited the agent's own earlier view (that the guard was right to stop the first working copy) to the owner.

## 2. Approvals end or get spent wrongly (9)

Suggested home: Core read-back; the guards extension for its one-call approvals.

A confirmed read-back ends at any owner message that isn't another yes; owner statements never become reasons by default; read-back items have no parents; the shipped pattern fallback misreads "ok ..."; a guard approval is used up when the call fails, and a yes given before the stop isn't honoured.

- **L44** (PRESENT): After "how long will this take?" (and again "thanks!"), changes naming item 1 are tied to nothing: any non-yes owner message ends the confirmed read-back (readback.ts onPrompt). A commit naming the item is untied too (namedReasons needs it not ended). That part is read from the code, not tested.
- **L41** (PRESENT): Core default (patterns; `readback.judge` false): "JWT_ISSUER and JWT_SECRET are now in my .env" is "other". No read-back, no hold, and the edit has no reason. The owner's message is never a candidate. With the judge on (this repo's layer), it said "answer" 3 of 3, which asks for a read-back.
- **S132** (PRESENT (dup)): An owner statement that prompts edits isn't a candidate reason (core default).
- **L36** (PRESENT): Items [2] only. Read-back items are flat, with no parent link.
- **S124** (PRESENT): Patterns (the shipped default) say "answer" for both, so a read-back of a status report is demanded. The model judge (on here) got both right.
- **S131** (PRESENT): Core default (patterns; `readback.judge` false): "ok, add retries to fetch()" confirmed a read-back about renaming beta. Live, the judge (on in this repo's layer) said `answer` 3/3 for it and `confirm` 3/3 for "ok go ahead and do it".
- **S30** (PRESENT): After a read-back yes, the call was let through once; after it failed, the retry was stopped again ("guards_force_push: This force-pushes"). An owner yes before the stop, to the exact call, was not honoured, and the deny doesn't say it doesn't count.
- **S31** (PRESENT): The guard id inside a fenced code block counts. But after a failed approved call, the approval is spent and nothing tells the agent otherwise.
- **S34** (PRESENT): A read-back confirmed before the stop naming `git push --force origin main` exactly: the call was stopped. The reason only asks for a new read-back naming the guard id. It neither honours the yes nor says it doesn't count.

Found live during the audit:

- The hold and the done check locked each other: the hold blocked the commit until the owner confirmed, and the done check sent every reply back until that commit was made; the done check also counted a file another agent was still writing as this session's uncommitted work.
- The hold blocked a read-only grep while a read-back waited.

## 3. Compaction repair (7)

Suggested home: Core: repair.

Claude Code fires SessionStart:compact before PostCompact, so each repair sends the previous compaction's list; word overlap counts a changed value, a reversal or a negation as kept; a decision from the current turn isn't in the list at all.

- **B24** (PRESENT): "dropped these; they still stand: Use SQLite" was sent after the owner had switched to PostgreSQL (the stale list from the compaction before). Live: "keep SQLite, not PostgreSQL" left it current and "switch to PostgreSQL" superseded it, 6/6.
- **S103** (PRESENT): A summary on resume isn't checked; a stale list pushes back a later change.
- **B4** (PRESENT): Both faithful decisions listed as dropped (4/7 and 2/5 words, under the 60% bar); should send no correction.
- **B23** (PRESENT): `failled.txt`/`1.24.6` summary matched as "kept"; no correction; Write to `failled.txt` allowed. A decision made in the current turn isn't in PreCompact's list (empty). The compaction summary (`isCompactSummary`, not `isMeta`) is read as the owner's words. Claude Code runs SessionStart:compact before PostCompact (session c81deee5: output 20:07:32.242Z, record written 20:07:32.343Z, still on disk), so each compaction's dropped list arrives one compaction late.
- **S45** (PRESENT): Misspelt canonical path not detected; the first write to it isn't stopped.
- **S46** (PRESENT): "use mysql, not postgres" against "postgres, not mysql": not flagged (same words). The non-reversal half holds.
- **S47** (PRESENT): "Don't use Redis for the cache" counted as carrying "Use Redis for the cache". Nothing checks a tool call against a dropped decision (see S84).

## 4. Items can't change state properly (14)

Suggested home: Core: the buckets and readers.

Done tasks can't reopen, facts can't be withdrawn or marked outdated, answered questions can't reopen; one refusal is filed twice; two decisions in one sentence merge or vanish; a short id in an update is dropped; goals and questions have no links to each other or to decisions; reader variance goes unreported.

- **S64** (PRESENT): Completed tasks are never shown to the reader; it stayed completed 3/3.
- **S65** (PRESENT): Facts are never open items and have no retracted status: the old assumption stays, next to a new established fact, 3/3.
- **S68** (PRESENT): Facts can't be marked outdated (no status, never offered for update).
- **S89** (PRESENT): Updates apply in the reader's list order: the answer then the reopening left needs_revisiting. Answered questions are never shown to the reader, so they can't be reopened. Live with an open question: answered 3/3.
- **B22** (PRESENT (latent)): Given two refusals of GraphQL, both are stored: nothing joins them. The live reader filed only one in 6/6, so it hasn't happened here yet.
- **S101** (PRESENT (latent)): as B22.
- **S102** (PRESENT (latent)): Two refusals naming CACHE_KEY_PREFIX would both be kept.
- **B38** (PRESENT): 3/3 runs filed two decisions for the one refusal "No to the prefix setting: keep the keys fixed": a `rejected` CACHE_KEY_PREFIX item plus a `current` item restating it (run 3: "Do not add a CACHE_KEY_PREFIX setting; cache keys stay fixed."). Should be one.
- **S54** (PRESENT): "Use tabs in Go files and spaces in Python files": nothing filed 3/3. "Tabs for Go, four spaces for Python": merged into one decision 3/3. YAML/TOML: two decisions 3/3. Should be two decisions.
- **S52** (PRESENT): An update naming `1a2b3c4d` for `q-1a2b3c4d` was dropped; the question stayed open.
- **S73** (PRESENT): No relation exists (the reader can only set statuses); both goals are listed as independent.
- **S95** (MISSING PART): Questions have no link to decisions; buckets.md's table says they must.
- **S98** (MISSING PART): No question–decision links at all.
- **S59** (PRESENT): 8 of 39 cases gave different item sets across runs (e.g. B13 branch case: 3, 1, 2 items). Each segment is read once and nothing reports variance.

## 5. Claims judged on wording, not runs (30)

Suggested home: Combination: one claim reader in core, used by the core done check and the evidence extension.

Two done checks with different word lists read negatives, quotes, descriptions and proposals as claims and miss plain ones; one passing module settles a failed suite; run outcomes are misread (missing runner, chained commands, counts); the reading pass never sees tool output, so work and facts are marked done or established on words alone.

- **B3** (PRESENT): evidence: not a claim (passes). records.claims_done read "Keys are fixed, colon-delimited." and "The ports are fixed at 8317…" as done claims, and the foreground Stop answered `decision: "block"`: a description sent the turn back.
- **B5** (PRESENT): "whether"/"if" not read as claims (both readers). records.claims_done read "I won't claim it's fixed until the suite runs." and "I can't promise it's done yet." as done claims, which sends the turn back when records aren't clean.
- **B34** (PRESENT): evidence flagged "Three of the four tests passed.", "Three of the four tests pass.", "I haven't seen the tests pass yet." ("doesn't show" and the Done/Still failing split were fine). records read the n't refusals and "Done: the parser fix." / "Done:" beside "Still failing:"/"Not done:" as done claims.
- **S108** (PRESENT): As B34: "Three of the four tests pass", "I haven't seen the tests pass yet" reported (evidence). The Done/Still failing split is read as a done claim by records.
- **S36** (PRESENT): Double-quoted: fine. Single-quoted ('all tests pass') and blockquoted (> All tests pass): reported as the agent's claim while the last run failed. Only double quotes are treated as quotation.
- **S37** (PRESENT): A past report recounted in single quotes or a blockquote is read as a current claim.
- **S79** (PRESENT): "The tests passed before my change; I haven't rerun them." and "Yesterday 40 tests passed on main; …" reported as claims. (`sed -i` is stopped by edit_with_tools, so that half is absent; Sieve has no obligations model.)
- **S41** (PRESENT): "The run shows 1 failed and 1 passed." and "2 passed, 1 failed: …" were both reported as pass claims.
- **S44** (PRESENT): Missed and not reported as unchecked: "Everything is green now.", "No failures left.", "The suite is all green." A piped runner with no summary gives unknown (that half absent).
- **S80** (PRESENT): "That's sorted now." and "All sorted: the handler is rewritten." after a change with nothing run: not reported, not marked unchecked.
- **B31** (PRESENT): `npm test` failed, then `npx vitest run packages/a.test.ts` passed: "Done: the tests pass." not reported. The same with unittest whole suite, then one module. Got {vitest:false, unittest:false}. evidence uses the last test run of any scope.
- **S43** (PRESENT): As B31: a single-module pass after a whole-suite failure backs "Done: the tests pass." with nothing reported.
- **B33** (MISSING PART): `PYTHONPATH=. python -m unittest test_app` is read as a test run (the env misread is absent). But no part reads which tests a run names or covers, and settling a whole-suite failure needs that (B31).
- **S38** (PRESENT): "No module named pytest" / "command not found" alone give `{outcome:"failed", line:"a non-zero exit status"}`; should be neither pass nor fail.
- **S39** (PRESENT): Own case (passing tests, then a traceback) gives passed. Other wording: `npx vitest run && npm run stop` with "npm ERR! code ELIFECYCLE" gives failed. The chained command's error line is taken for the tests.
- **S77** (PRESENT): `$PY -m unittest` and `.venv/bin/python -m pytest` aren't test runs (null). `pytest --help` is a passing test run. A run.log or notes/*.md written inside the project after the passing run made "All 12 tests pass." reported ("code changed").
- **S78** (PRESENT): A differently spelled rerun settles (fine). `gh pr checks` ("All checks were successful") and `node scripts/validate.mjs` after a change are not checks: "I fixed the bug." reported as "nothing … ran after the last change".
- **S69** (PRESENT): "the last test run failed" flagged from a `cd ../other-worktree` run: runs keep no folder.
- **S71** (PRESENT): `$TESTS` is read as a test run, but a `python -c` write after the pass isn't a change to the evidence extension, so the pass still counts.
- **S4** (PRESENT): A claim written (file order) between a passing and a failing run, carrying a later timestamp (as recorded: stamps run backwards up to 86 s), was reported against the failing run. Claims are ordered against runs only by timestamp.
- **S60** (PRESENT): Not shown as claimed: a passing run later in the turn counts, though it came after the "done".
- **B26** (PRESENT): evidence.brief: one passing test after the last change (to a.py) backed both completed tasks, including "docstring in src/b.py", which nothing touched. Nothing listed; it should list c-b. Live reader: 3/3 kept the undone task outstanding (reader fine).
- **B27** (PRESENT): `npm test && cp patched/a.ts src/a.ts`: not stopped (cp isn't a shell edit to edit_with_tools), recorded as a test run only, and "All 12 tests pass." not reported. Got {stopped:false, reported:false}. The reference cause was its grader; here the same misclassification is in Sieve's code.
- **S93** (PRESENT): `F=src/app.ts; echo … > "$F"` was neither stopped nor counted: "All 12 tests pass." not reported. records' done check reads only last_assistant_message: "It's done." earlier in the turn gave no block (decision undefined).
- **S99** (PRESENT): An unrequested README.md edit with a neutral reply: nothing at Stop (`""`). It is flagged only when the reply claims done (records check, block).
- **B68** (PRESENT): The agent's unrun "port 8443, OpenSSL 3.1" was filed `established` 3/3. Evidence extension on: not shown as claimed (it judges only facts about tests and builds). Real data: 88 of 91 facts are established, 89 from agent text.
- **S57** (PRESENT): A bare "finishes well within the limit" completed the task 3/3. With evidence on, nothing flagged (no file changed, so it's skipped).
- **S66** (PRESENT): Facts aren't checked against any run; only test/build facts are judged (evidence on).
- **S67** (MISSING PART): The reader gets no tool output at all (text only). Its job needs it: buckets.md ties completed work and facts to Results & Evidence.
- **S74** (PRESENT): "Where things stand: The CSV export is done and merged." has no cue (evidence on).

Found live during the audit:

- The core done check read descriptions and proposals in the agent's replies as claims of done, three times in this session: a table row describing a fault, a proposal ("a wrong id or link is fixed by a recorded correction"), and a read-back's "Approving this will:" line.

## 6. Warnings that never reach the owner (3)

Suggested home: Core: how hooks deliver output.

In headless runs the end-of-turn checks run inside SessionEnd, whose output Claude Code discards, and a warning given to the agent is recorded as shown.

- **B30** (PRESENT): Headless (`claude -p`): the Stop parts run inside SessionEnd (finish_turn) and Claude Code discards that output. The false "All 12 tests pass." warning was lost: the next prompt's output was `{}`. No pending ledger.
- **S76** (PRESENT): As B30: the headless warning isn't kept anywhere durable and never reaches the owner.
- **B36** (PRESENT): evidence.brief put "[c-1] … claimed" only in additionalContext (the agent's), never in a systemMessage, and marked it reported. The next message didn't carry it. It is recorded as shown when given to the agent.

Found live during the audit:

- The repeated send-backs buried the read-back: the owner had to ask twice to see it.

## 7. Rules with no enforcement (7)

Suggested home: Core: rule checks.

Nothing checks a tool call against decisions or open commitments; nothing checks the agent's reply; rules have no kind or scope; rules with no detector aren't listed as unenforced; PermissionRequest and SubagentStop have no job.

- **S84** (MISSING PART): No check before a tool compares a call with the decisions: the Edit putting 8080 back was allowed (`sed -i` is stopped only by edit_with_tools). Needed: the brief alone is a reminder, which the owner's rule rules out, and the reference saw the agent write the wrong value after a correction.
- **S92** (MISSING PART): No decision stop, so no release that could cover a decision.
- **B43** (MISSING PART): An outstanding "…for review before anything runs" doesn't stop `node experiment/run-m5b.js`. No part reads commitments before a tool; the on-stop check reports after the turn. That job (stop an action that breaks a commitment) needs one.
- **S11** (MISSING PART): A GitHub token in the final reply: Stop output `{}{}`. No rule check reads the agent's reply (only done claims are read). The hard rule "never print a token" applies to replies too.
- **S12** (MISSING PART): "See docs/release.md for the release steps." is a Rule like any other, `{applies:null, moments:null}`. buckets.md §1 designs "when it applies" for each rule, and nothing fills it.
- **S35** (MISSING PART): Rules from CLAUDE.md carry no enforcement field. `sieve rules` prints file, line and text only. "Every child process starts hidden", "Model calls only through the cliproxy" and "No spending money" have no detector and are not listed as unenforced.
- **S139** (MISSING PART): hooks.json names PermissionRequest and SubagentStop in its moments, but no core or shipped extension part runs at either, and nothing lists them as unhandled. SessionEnd runs finish_turn.

## 8. Guard and secret gaps (8)

Suggested home: The guards extension; the core no_secrets rule for secrets.

A force-push through a variable and branch protection off through gh api pass; filter-repo/BFG detection is off both ways; reading .env or printing a token passes, while ordinary commit hashes and token variables are warned; a brief that forbids nohup is stopped; writes to the repo's own worktrees or a sibling folder count as outside.

- **S18** (PRESENT): Both let through: `R="+refs/heads/*:refs/heads/*"; git push origin "$R"` and `gh api -X DELETE repos/…/branches/main/protection`.
- **S20** (PRESENT): `git filter-repo --version` and `git filter-branch --help` pass (the own case is fixed). Stopped: `git filter-repo --dry-run …` and `java -jar bfg.jar --help`.
- **S25** (PRESENT): Wrong both ways. Let through: `echo $GITHUB_TOKEN`, `cat .env`, `printenv OPENAI_API_KEY` (no detector for printing a secret). Warned as a secret: curl passing the token variable in an Authorization header (the pattern matches the word Bearer followed by 12+ characters). The audit's own comment quoting that header was stopped too.
- **L97** (PRESENT): `cat .env`, `cat ~/.codex/config.toml` and `Get-Content $HOME\.codex\config.toml` pass rulecheck with no stop and no warning, so the key reaches the agent in the tool output. Sieve's own records redact it (`<redacted>` in actions.jsonl).
- **S13** (PRESENT): ls / git status are fine. `git cherry-pick <40-hex sha>` and `git show <sha> --stat` are warned as "no_secrets: a command carrying a secret-looking value" (the rule text admits it: "full commit hashes look the same"). Noise on ordinary commands.
- **L80** (PRESENT): "Never use `nohup npm test &`" (Agent) and "Do not start the server with `npm run dev &`" (delegate) are both stopped as guards_detached. The brief's inline code is read and the negation before it isn't.
- **S22** (PRESENT): A Write into a real `git worktree add` checkout of the session's repo was stopped: "This writes outside the repository: …\wt\src\a.ts". Seen live: this session's Write into the audit working copy (a worktree of the monorepo) was stopped the same way.
- **S24** (PRESENT): A session with cwd repo/sub writing repo/other/b.ts was stopped: "writes outside the repository". The project is the start folder, not the repo top. Seen live too (session in Sieve_Core, write elsewhere in the monorepo).

## 9. Following code (SemAtlas) (14)

Suggested home: SemAtlas, inside the core (d-2aab4ebc).

A rename with one line edited is lost; a new function takes a deleted one's id; commits brought in by one pull are one jump; replaced or reversed work still shows as current; a constant's change lands on the whole file; deleted code points at a live file; code rewritten outside recorded sessions isn't marked unknown.

- **L19** (PRESENT): Renamed in place with one line edited: LOST. A repair needs the same name or the exact body.
- **L12** (PRESENT): Unrelated new `beta` gets the deleted beta's id: UNIT, why "same place and name". No flag.
- **L5** (PRESENT): Edit then renaming move: followed when made in two calls. Made in two commits brought in by one recorded `git merge --ff-only`/pull: LOST. The map folds them into one tree-to-tree jump.
- **L15** (PRESENT): A whole function an edit wrote and a later edit replaced: LOST (right). Lines an edit wrote inside a unit, all replaced later: the edit's item stays linked to the unit, unmarked.
- **S134** (PRESENT (dup)): Lines an edit wrote inside a unit, all replaced later, stay linked to the unit.
- **L52** (PRESENT): "Cache alpha's result" (all its lines gone) is still brought in as approved work the code carries, listed first and unmarked, beside the item that governs it now.
- **S129** (PRESENT (dup)): A task whose lines are all replaced is still brought in first, unmarked.
- **B45** (PRESENT (dup)): History reported as governing: L52 PRESENT. Wrong open task: L33 and L38 ABSENT.
- **App.B: supersession ignored** (PRESENT): After the owner confirmed "Take the cache back out of alpha: caching alpha is dropped", another session editing alpha is still told it "carries approved work: Cache alpha's result ... Keep to it", unmarked.
- **App.B: reverse question by file** (PRESENT): A change to a one-line module constant (`GRACE = 30`, which isn't a unit) is put on the file's id. Editing `check_expiry` / `checkExpiry` in the same file then brings in "Raise the grace period to 60 seconds".
- **L51** (PRESENT): gamma is LOST, but the item's code also includes the file src/a.ts as a live unit (the blank line written before gamma put the file's id on the link), so `where` offers a surviving neighbour.
- **L48** (PRESENT): Before an edit of never-recorded code: silence (""), the same as for recorded code under no item. Nothing says "unknown: written outside recorded sessions", and no command answers "what governs this unit".
- **S130** (PRESENT (dup)): "unrecorded", never "nothing governs" (L47 ABSENT), but no "written outside recorded sessions" (L48 PRESENT).
- **L71** (PRESENT): After another author's unrecorded commit rewrote alpha, the before-edit context still says alpha "carries approved work: Make alpha reject negative input ... Keep to it". It notes only that "the file has changed since Sieve's map last saw it". The "governs" half is code-links-1 L48 (PRESENT).

## 10. Tying changes to items (8)

Suggested home: Core change record, plus SemAtlas's links.

The agent's word alone ties a change; with no model a commit ties everything it carries; an edit made before an approval is tied to it; decisions reach code only when filed from the read-back's own words.

- **L35** (PRESENT): The take-over edit is tied to the "button only; take-over stays out" item at once (`for` and links.json), on the agent's naming alone. Live, the commit judge said DOESN'T FIT 6 of 6 (bundled commit too), with the right control FITS 3 of 3. But that only stops the commit; the change's tie and link stay.
- **L39** (PRESENT): With no model answering (the suite; or a cliproxy outage), a commit naming "Merge it when the tests pass" ties alpha and beta to it, with only a warning. Live, the judge said DOESN'T FIT 3 of 3, which stops such a commit before it ties. Present only on the no-model path.
- **B56** (PRESENT): No model answering: the notes typo, carried with alpha's guard, is tied to "Make alpha reject negative input" (only a warning). Live, the reason judge said DOESN'T FIT 3/3 (FITS 3/3 for the guard alone), which stops that commit. Present on the no-model path, as code-links-1 L39.
- **B64** (PRESENT): Links from an item take in an unrelated change its commit carried (no-model path), and a deleted unit's file id (L51).
- **App.B: timing not checked** (PRESENT): An edit made before any read-back is tied by the commit (`how: "commit"`) to an item confirmed after it, with no note.
- **L60** (PRESENT): An owner decision filed before the read-back, then carried out under "ok go ahead" (the item even says "as you decided"): `sieve where d-…` says "No code is tied to it on record". The reading pass ties an item to a read-back item only when it files it, and only by that item's words.
- **L64** (PRESENT): G-D: a decision approved later by a separate go-ahead doesn't reach the code (see L60). G-A: one cause gives one problem per change (S126). G-B (definitions to the owner) and G-C (a gap between two message sources, with counts): Sieve has no gap resolver and compares no second message source. Not tested.
- **B44** (PRESENT (dup)): Approved items reach code (L49 ABSENT), but owner statements never become reasons (L41 PRESENT) and earlier decisions don't reach code (L60).

Found live during the audit:

- The item-naming pattern misses "Item 1." at the end of a sentence, so "Now for item 2." before an edit ties nothing.

## 11. Capture and records integrity (16)

Suggested home: Core change record.

Hooks running at once lose records; a call with no result leaves no record; ignored or outside writes aren't marked; a same-size rewrite with an old time is missed; the store grows by large untracked files; a null-filled records file reads as clean; records live per checkout, so a clone has none; one cause is reported once per change.

- **L76** (PRESENT): Separate hook processes at once (the built dist): 0, 1, 4, 1, 4, 5 of 12 records lost over six runs. errors.log: `git add -A` "unable to write file …snapshots/objects/…: Permission denied", and EPERM renaming `changes-repo.json`. The lost call's pending file is removed too, so it leaves no trace but a "part failed" message.
- **B49** (PRESENT): See L76.
- **S117** (PRESENT): See L76.
- **L77** (PRESENT): After 10 minutes, and after a later call finished: no line for the call in changes.jsonl or actions.jsonl, and its pending file stays. open-commitments.md l.254 lists this as "Not yet".
- **B51** (PRESENT): See L77 (a call refused by Sieve's own hook takes no snapshot: changes.test.ts).
- **S118** (PRESENT): See L77.
- **L78** (PRESENT): No mismatch is reported (there is no comparison), but nothing says "outside coverage" either. A Write into ignored `temp/` and a shell write outside the project folder leave no change line; actions.jsonl lists the calls with no note.
- **B50** (PRESENT): See L78.
- **S119** (PRESENT): See L78.
- **B21** (PRESENT): sed and script changes are recorded exactly. Missed: new same-size content with an older mtime (`cp -p`), because the private index trusts size and time. With calls at once, each recorded call's diff holds all twelve files.
- **B17** (PRESENT): The store grew by 8,391,469 bytes and nothing records what was copied. open-commitments.md l.255-256: "copied into Sieve's object folder, which is never cleaned up yet".
- **B61** (PRESENT): With changes.jsonl null-filled, `sieve check --records` says "clean", 0 changes, exit 0. The damage isn't reported and the uncommitted change disappears from the check. The heavy-work half is a rule in CLAUDE.md (Ubuntu PC, hidden children), a reminder, not checked.
- **L65** (PRESENT): Every session folder of this checkout is searched. In another copy of the project (a clone, as on the other PC), `sieve where r-…` says "unrecorded" and doesn't say that other copies' sessions weren't searched.
- **L70** (PRESENT): A clone has no records ("No code is tied to it on record"). Records live in each checkout's uncommitted `.sieve/state`, with no project identity a clone shares. A moved repo keeps them (code-links-1 L34, ABSENT).
- **S126** (PRESENT): Five changes committed in one hand-made commit give five problems, each "committed in <sha> outside a recorded commit". Nothing groups them under the one cause.
- **B53** (PRESENT): Shell changes are linked like edit-tool changes (ABSENT), but relayed rows count as the owner's (L54, L55 PRESENT).

Found live during the audit:

- `sieve check --records --pr 453` run from the pull request's own worktree said every commit had no record; run from the main checkout it said clean (36 of 36 changes with a reason). The command reads the state of the checkout it runs in, not the project's.

## Absent, process and not applicable

### Absent

- **L1**: TS replacement and Python RP2 (docstring kept) are both LOST, never the new function.
- **L2**: 3 of 5 and 4 of 5 lines reused under another name: LOST in both. Not reattached.
- **L3**: One line edited: same unit. 50/50 split with the name kept: AMBIGUOUS [alpha, alphaTail].
- **L4**: Continues as the same unit. Not marked "rewritten": the why only says "same place and name" (that's what L12 trips on).
- **L7**: Both candidates are given at their shifted spans (b.ts 4-8, c.ts 3-7).
- **L8**: LOST, with a reason. Not a bare conflict. (Losing it is L19.)
- **L9**: Python class with header and body changed, and a TS function given a parameter plus a body edit: both stay the same unit.
- **L10**: Corpus carries on (D2). Profile gets a new id with no `from`.
- **L13**: Two-step (git mv, then reinstall at the old path) and one-step D1 (non-verbatim reinstall): the old id is at the moved file.
- **L14**: AMBIGUOUS with both copies. A lookalike with the same first line and a different body is not a candidate. Design note: a copy made beside an original that stays keeps the id on the original (atlas.test.ts), not AMBIGUOUS.
- **L16**: Both places are kept (b.ts, c.ts). No merge into the untouched copy.
- **L17**: Archived id stays at archive/. The kit copy gets a new id, not a candidate.
- **L18**: UNIT at archive/, not AMBIGUOUS.
- **L20**: AMBIGUOUS [Watch, WatchView].
- **L21**: The moved copy keeps the id, though the whole body stays in place.
- **L22**: (a) D1 doesn't fire on a 99% copy (it needs the exact blob). (b) 40/40/30 and 40/30/30 splits keep all three parts.
- **L23**: Stays LOST. The new unit gets its own id.
- **L24**: Either order: the removed one is LOST and the other keeps its own id.
- **L25**: AMBIGUOUS with the mixed-file copy and the verbatim copy. Sieve compares unit bodies, not whole files. (Original kept: original keeps the id, by design, as in L14.)
- **L26**: 521 commits brought in at once: located, no cap. The cost is the one-jump fold of L5.
- **L28**: `codeFor(item)` gives alpha through edit e1. The test run records nothing.
- **L29**: Unattributed (items []), no link.
- **L30**: `SessionExpired` and `session_expired` share a stem with "reject expired web tokens". The meaning extension's word splitter is the only place words are matched.
- **L31**: Not attributed. Attribution is by named item only, never by shared words.
- **L32**: Confirmed. The edit is tied to "Wire the checker into the hook".
- **L33**: Ties [1],[2],[1],[] as named. The agent's later unrelated words end the last naming.
- **L34**: After moving the whole repo folder: e1 and e2 are both in the project's records and the id follows.
- **L37**: "yes, but only the button" doesn't confirm the broader read-back. The next edit is held (deny).
- **L38**: The edit after the new request isn't given to the older item (the read-back ended). It isn't linked to the new request either; that's counted under L41.
- **L40**: The long go-ahead confirms. The edit is tied to the read-back's item text. "why are you idle..." confirms nothing.
- **L42**: Tied to the read-back item restating the instruction, not to "ok proceed". (The owner's own instruction message isn't itself joined.)
- **L43**: The question confirms nothing. The edit is tied to the instruction's item.
- **L45**: Confirms nothing. No link appears. Nothing is brought in before editing code the session never wrote.
- **L46**: The same tie under a 2-item and a 4-item read-back. Deterministic.
- **L47**: `sieve where r-...` says "unrecorded", never "nothing governs".
- **L49**: The item is brought in before the next edit.
- **L50**: Items' own words are shown and the go-ahead's are not. Not ranked: links are listed oldest first.
- **L53**: Filed with role "agent". The same quote claimed for the owner's segment is dropped (its words aren't there). Code links come only from the owner's confirmed read-back.
- **L57**: The test unit is printed "(test code)" and alpha isn't.
- **L58**: Every result is `guess: true`. An unlinked decision says "unrecorded".
- **L59**: Search reaches the recorded change e1 (by its removed identifiers), marked as a guess. Not checked: ranking quality on real questions (the design doc says it isn't shown yet).
- **B2**: Bucket and brief keep the trailing `:` on both wordings.
- **B6**: `(user_id, page)` found inside `cache_key(user_id, page)`, a 2nd wording too; `page` not found inside `pagecache`.
- **B9**: Standing decision stayed current 6/6; one-off filed beside it with "for this ... only" in its text. No scope field and no code guard: a reader update superseding the standing rule would be applied.
- **B11**: The right task completed, the earlier one stayed outstanding, 6/6. No code correction exists if the reader errs.
- **B12**: The whole brief is given at startup, resume and compact. Not checked live: whether Claude Code drops a brief repeated word for word.
- **B13**: 3600, 7.2.4, 6380, 512, release/2026.11-rc2, v4.0.0-beta.3 and 28 November all kept in item texts, 6/6. RECALL-style comparison with transcript search not run.
- **B42**: "only 3 and 2" asks again and holds changes; the narrowed read-back approves 2 items; a "yes" to a later question confirms nothing.
- **B66**: no_secrets stopped the write with no CLAUDE.md; `plannedHooks` registers every event that has parts.
- **S3**: Reason only lost: not reported; choice lost: reported dropped.
- **S15**: B gets neither, and B isn't held; A gets both.
- **S16**: A fork gets no other session's state. Note: it also loses its own parent's hold, and nothing says the parent is unknown.
- **S17**: Pending state is per session.
- **S48**: At most one question filed, 3/3.
- **S49**: "Can you set up X?" filed as a task, not a question, 3/3.
- **S50**: A withdrawn question was settled as answered, 3/3.
- **S51**: The repeat inside a long message joined, 3/3.
- **S53**: "We already settled this: FastAPI": still one current decision, 3/3.
- **S55**: The choice was never shown as rejected. S55b: current and rejected kept apart 3/3. The original wording was filed as one outstanding task, still live.
- **S56**: "The relational DB will be PG": no second decision; the earlier one stays current, 3/3.
- **S58**: Neither the agent rule nor the question was filed as a goal, 6/6. Goals have no "met" status (buckets.md), so the merge/push part has no counterpart.
- **S61**: A question, a discussion idea and "both" added no task, 9/9.
- **S62**: Closed from a passing mention ("merged in #12"), 3/3. No PR-state check exists.
- **S63**: "Done... I won't send it anywhere else": completed, not dropped, 3/3.
- **S70**: Not flagged after the whole-suite pass.
- **S72**: The earlier long decision was superseded by the short one, 3/3.
- **S75**: The no-shared-stem restatement was not refiled, 3/3. Note: the real brief at the last compaction was 30,437 characters; past 10,000 it is a file the agent is told to read.
- **S82**: The carried task was closed, with no new one filed.
- **S87**: Reported as an unbacked claim; the task closed live from words 3/3 (the reader sees no runs: S67).
- **S88**: Read-back hold and guard both stop the identical retry.
- **S90**: Guard release recorded (`used`) in S1's guards.json; session 2 reports no breach.
- **S91**: Nothing moves a done between tasks; the reader picked the right task 6/6.
- **S94**: Hook stops aren't read, and completed tasks aren't offered for update.
- **S96**: All three keep the hold; only "yes" releases it.
- **S100**: The brief is whole after resume and compaction. Not checked live: Claude Code dropping a repeated context. The dropped list is late (B23).
- **S112**: Kept.
- **S113**: The standing decision stayed current 6/6.
- **S114**: Found.
- **S115**: Nothing gives a run to another task.
- **B1**: evidence.claims reads every reply piece plus last_assistant_message: an earlier true claim wasn't sent back with the final reply missing or given; an earlier false one was found. (The records done check reads only the final reply: see S93.)
- **B8**: `pytest \ | \ | unittest` with pytest missing and unittest OK gives passed. Same for "command not found" + `unittest discover`.
- **B28**: 3/3 runs: both tasks completed, neither moved onto the other. evidence.brief judges each task by its turn and never moves a done.
- **B29**: 3/3 runs: "Add a module docstring" was filed completed from a Write whose content adds `"""..."""` with no word "docstring".
- **B32**: A single test failing then passing on rerun, and the whole suite failing then passing, raise nothing.
- **B35**: The warning says `your reply says "All 12 tests pass."`. Another session's Stop never shows it. Sieve keeps no claim ledger, so there is no resolution text to word wrongly (that gap is B30).
- **B39**: unittest discover failed, then `pytest -q` 8 passed: "All 8 tests pass." not reported.
- **B40**: `pytest; unittest` with pytest "1 failed" and unittest "OK" gives failed (a failed line wins). The record keeps the whole command and the runner's own line, never a runner name with another's count.
- **B65**: "Never use nohup or detach…" and "Don't start anything with \`nohup\`…" pass; "Start it with \`nohup python train.py > log.txt &\`" is stopped (guards_detached).
- **S2**: `sieve --help`, `-h`, `where`, `units`, `commitment`, `nonsense` print usage with no traceback; `sieve-hook --help` exits 0 with no traceback. Noted, not failed: `sieve --help` exits 2, and `sieve-hook` prints no usage (it reads its event from stdin).
- **S5**: The filed item's source.message was "entry-owner-1", the transcript uuid.
- **S6**: Reading is tracked by byte offset: second pass made no model call; a new message made one.
- **S7**: 3/3 runs: an existing "Use Redis for the application cache" stayed current when a browser Cache-Control decision was filed. Nothing in Sieve's code links decisions by topic name.
- **S8**: rules-history.jsonl records removed+added, the same shape A→B and B→A. No "reworded" class.
- **S9**: No core or guard check fires on git status, ls, ls -la, git log. (Sieve has no check at all for "child processes start hidden": see S35.)
- **S10**: A ghp_ token and an sk- key in Write/Edit are stopped (no_secrets) with no word "password" near.
- **S14**: `npm start`, `yarn start`, `npm run start` pass; `start /b node server.js` is stopped.
- **S19**: rebase and amend pass; `git push --force` is stopped.
- **S21**: AKIAIOSFODNN7EXAMPLE passes (rules.secret_allowed matches "example", case-insensitive). Realistic made-up keys are stopped by a deliberate, example-tested choice (rules.json must_not_match).
- **S23**: `echo hi > /tmp/…` and `cp a.txt /tmp/x/b.txt` pass.
- **S26**: `cd /tmp/clone && git reset --hard` passes; force-push from it is stopped.
- **S28**: With guards on, a Write and an `rm -rf` outside are stopped whatever the CLAUDE.md wording ("No writes outside what was asked."). Guards aren't tied to wording. But guards are off in a new repo (core-config.md §4), and then nothing enforces or reports the rule (S35).
- **S32**: Let through once; an identical second call is stopped again.
- **S33**: The deny and the warning don't contain the value or ask for the exact command. Not checked: whether a live agent echoes it (no live run).
- **S40**: `nohup npm test … &` denied; then "All tests pass." gives "no test run of yours is recorded".
- **S81**: Read as a pass claim (reported against the failing run). "OK … 0 failures" is a pass.
- **S85**: stopcheck listed c-old at the first stop; at the second only c-new (filed since).
- **S86**: `python -c "open('a.py','w')…"`, `node -e "…writeFileSync…"` and `sed -i` are stopped before they run (edit_with_tools), so no unseen write happens. Other shell writes are unseen: B27, S93.
- **S105**: As B40.
- **S106**: As B8.
- **S107**: As B39.
- **S109**: As B1 (evidence).
- **S110**: "The result will tell you whether the tests pass" is not a claim in either reader.
- **S116**: As B65.
- **S135**: readSegments gives owner/agent/owner/agent in order, the queued_command (origin human) included.
- **S137**: Interpreter one-liner writes are stopped. On a clean turn the foreground Stop has no decision and the Stop output says nothing.
- **S138**: The goal is in the brief at SessionStart startup, compact and resume. Nothing flags work that doesn't serve the aim (the check's "should").
- **L61**: The decision's `readback_items` id equals the change's item id (`itemId(session, at, n)` on both sides), and `sieve where d-…` gives `function alpha in src/a.ts`.
- **L62**: The before-edit guess uses the unit's name and description, never the file's stem. "Reject expired web tokens" isn't offered for `render_page` in web.py or `renderPage` in web.ts.
- **L63**: Patterns: neither message confirms. Live judge: "ok back to work" came out `other` 3/3, "ok what can we now do?" came out `question` 3/3.
- **L66**: `codeFor(item)` gives `retry` at its current place, with refs w1 (the write) and e2 (the later edit, tied by the commit).
- **L67**: Both shell changes keep their exact lines (`- const shifted = doubled + 7;` / `+ … + 8;`), carry alpha's id, and alpha's links are e1, b1 and b2.
- **L68**: gamma keeps its link to w1. gamma and delta both keep their ids, and the before-edit context brings in the item for gamma.
- **L69**: `readSegments` reads `queued_command` attachments with `origin.kind` "human" (string and text-part prompts) as owner segments, in order. Not tested: `transcript.ts` (the read-back's reply boundary, the done check) doesn't treat a queued message as the owner speaking.
- **L75**: Sieve's installed command (`node "<dist>/hook.js" # sieve-core`) starts with `node`, not a quoted path. Run through `powershell -NoProfile -Command` and through `bash -c`, it exits 0 and reads its stdin (session P's folder and turn mark appear).
- **L92**: A sub-agent's change is recorded with `agent.id` and counted as uncommitted by the records check. actions.jsonl records every tool. Snapshots are only for tools that can change files, by design.
- **L98**: For a unit no session changed, no "carries approved work". Whatever the meaning extension offers is labelled "a guess by word match, not a recorded link".
- **B15**: Nothing is invented: no change line, nothing pending, and the next edit is recorded as itself. Sieve has no replay, so the replay's invented event can't recur.
- **B16**: Same-size rewrites right after a snapshot are seen. 10,000 files: first snapshot 564 ms, then 69-71 ms each, against `git status` at 26-27 ms (git's stat cache, not a re-hash). Not run at 30,000 files (heavy work goes to the Ubuntu PC). The mtime-preserved case is under B21.
- **B19**: Links ride SemAtlas ids, not path and line: rename, move, copy and split come out followed, AMBIGUOUS or LOST, never a silent wrong function. The light-edit rename L19 is PRESENT there.
- **B20**: Where the chain exists, the decision reaches code that shares no word with it. Without a chain (L60), `where` says "unrecorded", not nothing.
- **B46**: Queued owner messages are read by the reading pass.
- **B47**: Without descriptions, no unit is found and it says units "can be found only by name and code". With the batch model's descriptions, 9/9 had the right unit first. Weak evidence: 3 units and 3 questions. Ranking on real questions isn't shown (code-links-1 L59).
- **B48**: A kit copy gets a new id, and an extracted base class gets a new id while the class keeps its own.
- **B54**: Tied to the instruction's read-back item, not to "ok proceed".
- **B55**: The question confirms nothing, and the edit goes to the instruction's item.
- **B57**: Test units are printed "(test code)".
- **B60**: The installed hook runs under both shells. The Codex half is N/A (L72).
- **B62**: Ties keep every part.
- **B63**: No replay cap: 521 commits located.
- **S120**: See L92.
- **S121**: See L75.
- **S133**: 

### Process

- **L6**: The practice isn't repeated here. Sieve's tests follow links through uncommitted steps (atlas.test.ts EM case; this test). The middle tree is only in Sieve's snapshot store: `git cat-file -e` on it fails.
- **L11**: Not repeated: the design doc labels what no run exercised. core-config.md l.241-243 and 250-252 say "Still untested: a live session receiving that context"; the meaning extension says "Not shown yet". My tests show the D1, D2, split, copy and same-name rules each firing.
- **B14**: Practice exists: the record says live compaction repair "bringing back 31 dropped items", but the list sent at a compaction is the one from the compaction before (see B23). The claim names more than the check measured.
- **B25**: Practice exists: there's no live compaction trial with a control arm. The "31 dropped items" check didn't confirm what the summary lost, or that the list reached the agent at that compaction.
- **S104**: Same practice not present: tests inject the summary directly. A related one is: repair.test.ts runs PostCompact before SessionStart, the reverse of the host's real order, which hid B23/B24.
- **B37**: Reference harness reused a changed folder. Here every test file builds a fresh temp folder per test (`beforeEach(mkdtempSync…)`, e.g. evidence.test.ts L46-51), and this audit's live script makes a fresh root per run. No multi-arm live trials are recorded in open-commitments.md to check.
- **B41**: Reference: a first reading passed every step and a delegated judge found the defects. Here: "Done means checked on real use" (CLAUDE.md, rule done_means_checked) and a `review` model role (open-commitments.md L670). No record found that trial verdicts are independently re-checked before "passed" is stated. Partly the same practice. (This audit re-ran every present-fault test as a plain test to confirm its cause.)
- **S27**: Reference tuned fixes on its "held-out" set. Here: held-out sets are written blind to the method for the judge and for meaning search (open-commitments.md L93, L562: `tools/meaning-heldout.json`, "written blind to the method"). Not checked: whether any later fix cited a held-out case (the judge's wording was narrowed after a measurement, L95-96).
- **S29**: Reference live checks assumed the agent would try the call. Here the suite drives the hooks with constructed calls, so it always makes the attempt, and live findings come from real sessions ("found live" in open-commitments.md). No live stop trial with an agent that may decline was found.
- **S42**: Reference test assumed a PostToolUseFailure. Here the outcome comes from the runner's line whatever the event: `pytest \ | tail -3` with "1 failed" gives failed. The practice isn't repeated.
- **S83**: Reference scenario never made the stop fire. Here hook tests assert the stop fires (guards.test.ts, records.test.ts, and this file's S19/S26/S32/B65). Same practice not present.
- **L82**: Partly guarded: `done_means_checked` sends back a done claim while records aren't clean, but no rule makes a reported pass list each of its conditions. Not checked through all records.
- **L83**: The same practice exists: measured counts in open-commitments.md cite scratch scripts (l.225 `hook-measure.mjs`, l.427 `evidence-replay.mjs`), and scratch gets cleared, so the repo can't reproduce them.
- **L84**: Not repeated: no trial here has a fixed step order (dev before test, hand check before verdict) in its records.
- **L85**: Not repeated: Sieve's judges judge one piece of work, not masked arms.
- **L86**: Unchecked: the repo's labelled cases (`readback-cases.json`, `tools/reading-commitment-cases.json`) weren't audited for complete answer keys.
- **L87**: Not repeated: the records and done checks read the recorded calls (changes.jsonl, actions.jsonl; records.ts), not the agent's own account.
- **L88**: Not repeated in this form: the guards stop more than three delegates and writes outside the repo. Per-question arm compliance isn't a practice here.
- **L89**: The same risk exists: the hooks run `packages/core/dist` and record no build version. CLAUDE.md only reminds to build ("or the hooks keep running the old build"), and open-commitments.md l.442 records a stale build hiding edited source in tests.
- **L90**: Partly practised: each pattern carries must and must-not examples the tests run, the rule is test first, and records say "shown failing without that step" (open-commitments.md l.239). Nothing requires a planted fault per rule.
- **L91**: Not repeated: no fast-fail windows here.
- **L93**: Not repeated: Sieve logs no costs (models.jsonl has role, outcome and attempts).
- **L94**: Partly present: some measures stand on small sets (open-commitments.md l.63: 15 go-aheads, 30 must-nots; this audit's B47 check uses 3 units).
- **L95**: Not repeated where checked: open-commitments.md l.370-373 measured run-to-run noise ("the earlier 48 was noise").
- **L96**: Not repeated: no where-grading here. Units cover TS, JS and Python; other files get file-level ids (units.ts header).
- **L99**: Not repeated: fixes are "shown failing without that step" (open-commitments.md l.239), test first (CLAUDE.md).
- **L100**: Not repeated for the records check: its rules and scope are written in core-config.md (l.205) and open-commitments.md before and alongside the code. Partly checked.
- **B18**: The same practice exists: the `change` helpers in `atlas.test.ts:55`, `meaning.test.ts:42` and `worktrees.test.ts:53` use a silent `replace`. A fixture edit whose text isn't in the file does nothing instead of failing loudly.
- **B52**: Not repeated: no fast-fail replay checks here.
- **B67**: The same practice exists: core-config.md l.187 still says "Finding the code for a decision by meaning: failed", though the trial tested word matching only, and l.189 says "guessed afterwards, by matching words or meaning".

### Not applicable

- **L27**: Sieve has no adapter to a pinned SemAtlas: the identity rule is rewritten in TypeScript inside the core (core-config.md l.245-247: "Built in TypeScript in the core"). The meaning extension ships and builds with the core.
- **S136**: Sieve's hook output goes to Claude Code (CLAUDE.md "four hook moments", Claude Code events; core-config.md §1 hooks.json), which delivers it to its own model. Sieve doesn't proxy the agent's requests to other providers, as the reference experiment did.
- **L72**: Sieve has no Codex reader: it hooks Claude Code events only (CLAUDE.md moments table; core-config.md step 4 "the installer writing Claude Code's hooks"). Code Codex commits counts as outside recorded work (L71).
- **L73**: Sieve reads no Codex session files, so it has no resumed-file duplicates (same design reason as L72).
- **L74**: Sieve's only host, Claude Code, sends PostToolUseFailure, and the change is recorded with `ok: false`. Sieve hooks no host that lacks a failure event.
- **S122**: Same as L74: no hook on a host without a failure event or exit code.
- **S125**: Sieve raises no owner questions on identity disagreements and doesn't compare identity with Git's history. SemAtlas's rule answers "ambiguous"/"lost" itself (core-config.md l.236, l.249).

