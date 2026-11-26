# Open commitments (read at the start of every session)

## The aim: Sieve Core working, used in this repository, then published on npm

- [x] Repository started (2026-11-20); the reference repository frozen (`reference-2026-11-20`).
- [x] Workspace: TypeScript, Node, three packages, tests running fail-fast.
- [x] First piece: the approval read-back and the hold on changes, test first (38 tests), switched on in this
      repository (2026-11-20). Since done: live sessions here, the on-stop check, and the model judge (below). Not
      yet: Sieve's own lookup of what a decision replaces; linking confirmed answers to decisions; a lock for hooks
      running at once (only SemAtlas's map has one).
- [x] Read-back no longer fires on the owner's own questions (owner, 2026-11-20; first live session here showed it:
      "whats in claude.md so far?" was read back as an approval, and every message after a read-back fired another).
      Cause: it looked only at the agent's last reply. Now a message that only asks (question word, every sentence a
      question, no answer words) stays quiet, and a read-back already waiting stays held. Regression check: the 38
      earlier tests unchanged; 51 cases in `packages/core/test/readback-cases.json`; old and new code side by side over
      16,326 past owner messages (319 sessions): none started firing, 161 stopped, all checked by hand as real
      questions; the answers the first version lost (an answer pasted under the question, "move on", "instead",
      a question followed by a statement) became test cases.
- [x] The core's files (`docs/design/core-config.md`): settings, rules with examples, hooks, buckets, instructions;
      three layers; `sieve test`, `sieve check`, `sieve explain`. Owner approved the work, 2026-11-20, in the design's
      order, one pull request per step.
      - [x] 1. Settings in `config/settings.json` (came with the first piece).
      - [x] 2. Patterns and lists with examples in `config/rules.json`; `sieve test` runs them over all three layers and
            names the layer that broke one (`packages/cli`).
      - [x] 3. Model instructions in `config/instructions/` (came with the first piece).
      - [x] 4. `hooks.json` (command, time limit, moments, parts) and `sieve install`, which writes Claude Code's
            hooks from it, keeping other hooks and settings. This repo's own hooks are now written by it.
            Settled in step 6: the hook takes the project from `SIEVE_PROJECT` when set, and this repo's command
            sets it, so a session started one folder above (T3 worktrees) uses `Sieve_Core/.sieve/` too.
      - [x] 5. The buckets' entries: `config/buckets.json` (what each holds, what the brief shows, moments, status
            values, sources), keyed so a layer can add one, and one reader's instructions file each
            (`instructions/bucket-<key>.md`, from `docs/design/buckets.md`). The definitions and which moments use
            which bucket have been in use since and are treated as settled (owner, 2026-11-25). The reading pass (part 3, below)
            now reads each bucket's instructions.
      - [x] 6. `sieve check` (valid JSON; settings of the right type and none Sieve doesn't know; rules, patterns,
            hooks and buckets naming only what exists; a warning when a layer drops items from a list) and
            `sieve explain` (what each layer changed and removed, or every value under a path, with its layer).
- [x] `systems.json` and `sieve setup` (owner, 2026-11-21; `docs/design/core-config.md`, "systems.json"): this PC
      and the Ubuntu PC (specs, GPUs, SSH routes), both cliproxies and their models, where keys are kept (never
      values), and model roles with fallbacks. Filled in this repo's layer, `.sieve/config/systems.json`. Since
      settled: each role's model and effort (approved by the owner), effort levels and subscriptions from the cliproxy;
      `sieve setup questions` has nothing left. Only the `judge` and `batch` roles are called today: `default` and
      `summarise` are set but nothing uses them (the brief and repair use no model).
- [x] The model judge for the read-back (owner, 2026-11-21; `docs/design/judge.md`): through the cliproxy on the
      owner's subscriptions, the `judge` role with its fallbacks, the patterns as the last resort, every switch
      announced and recorded. Scored on 60 cases and 120 real past messages: Claude Sonnet 5.5 at low effort is best
      (59/60, 0.7 s). Effort levels now come from the cliproxy itself.
      - [x] Switched on here (owner, 2026-11-21): Claude Sonnet 5.5 at low effort, fallbacks Opus 5.5 low then GPT-6
            Luna low (`.sieve/config/systems.json`, `settings.json`). Live run: 0.8 s; a dead cliproxy announced all
            three switches and the patterns took over.
      - [x] ~~Check that T3 shows the owner Sieve's announcements (system messages).~~ Closed 2026-11-22: T3 was never
            meant to show them (owner). Sieve's output reaches the agent, and the agent's replies are what T3 shows.
      - [x] Plain instructions need no read-back, and insisting confirms one (2026-11-22, #406). Found live: "start
            it", after the agent offered to start the app, was read back (15 of 15 runs), and annoyed insistence on a
            waiting read-back wasn't taken as a yes (10 of 15 missed). The judge now reads a plain instruction that
            takes up the agent's offer and changes nothing as needing no read-back, and insistence as a yes. Scored
            live: 55 of 55 on the new cases, 40 of 40 on wordings it hadn't seen (was 27 of 40).
      - [x] A go-ahead on work already confirmed needs no fresh read-back (2026-11-22). Found live: the owner
            confirmed a read-back, the agent reported the work settled and waited for "build it", and the owner's
            go-ahead was read as a new approval, so the owner confirmed four times. The judge is now told whether a
            read-back was confirmed earlier in the session, and confirms a go-ahead on work the agent's reply says is
            already confirmed (never on a proposal still open); the code accepts that confirm only after an earlier
            confirmed read-back. Scored live, 5 runs each: 15 of 15 go-aheads, 30 of 30 that must not confirm, and
            no firing case lost apart from the known "only 2?" miss.
      - [x] The read-back in the first reply (owner approved, 2026-11-22: "why cant the readback be part of the initial
            response"). Two rounds (propose, approve, read back, confirm) became one: at the start of every session
            the readback part tells the agent to write any proposal or request for approval as a finished read-back in
            that same reply, the doing included (`instructions/readback-upfront.md`, impact lines as the settings say;
            nothing when the read-back is off). A plain yes to it confirms at once (the existing confirm on a reply
            marked "Read-back:"); an answer that changes it is still read back. Tests in `readback.test.ts`. Found on
            the live check: after a long brief the instruction fell past Claude Code's 10,000 characters and was only
            in the saved file, so the readback part now runs first at SessionStart. Not yet measured: how often the
            agent writes its proposals this way in practice.
      - [x] Faults found by the meaning-search analysis (2026-11-23, owner approved item 1). (a) Asking only for
            analysis after a proposal was read as an answer, so a read-back was asked for and, while it waited, the
            researchers' `ssh` reads of the reference and their notes in the temp folder were held. The judge now has a
            fifth word, `aside` (the proposal set aside for work that changes nothing: no read-back, nothing held);
            `ssh` runs pass when the command they run on the other machine is read-only by the same rules (a login,
            background, forwarding or control stays held), as do `sed` without -i or a write command, `git ls-tree` and
            `git cat-file`, and file tools writing into the temp folder outside the project. Live judge, 5 runs:
            20/20 aside, 20/20 look-alikes not aside, 100/100 on the earlier judge groups; 59/60 on the labelled cases
            (the known "only 2?"). (b) Approvals were tied to the wrong work: a reply holding two read-backs gave every
            numbered line as an item (only the last read-back counts now); a read-back confirmed in the morning kept
            binding unrelated work in the afternoon (now any owner message but a yes or go-ahead ends it: a wrong link
            is worse than none, the reference's C8 lesson); a go-ahead filed the agent's report as the read-back (now
            the read-back it carries on). The before-edit context now names each change once and brings each link
            once per session (it came again at every edit of a file). (c) The code map named a stale commit after a
            pull; a change that brings the tree to HEAD's now names HEAD.
      - [x] A yes with a separate question added confirms (2026-11-23, owner approved item 2 of the follow-up; found
            live: "confirmed. Also has all this been pushed to the monorepo?" asked for a fresh read-back and held every
            change). The judge's instructions now say that after a read-back, a yes with a question about something
            else confirms, and a yes with a question about one of the items is still an answer; the agent is told to
            answer the question too. Live judge, 5 runs each: before, the real case 1/5 and held-out wordings 4/25
            confirmed; after, 35/35 and 25/25 confirm, 25/25 and 25/25 look-alikes (a question about an item) don't,
            175/175 on every judge group, labelled cases 59/60 three times (the known "only 2?"). The first wording
            broke a remark after a status reply (15/20 wrong, from 0/20) and was narrowed to apply only after a
            read-back (back to 20/20).
      - [x] A sub-agent's or background task's notice is not the owner speaking (2026-11-21, 2026-11-22). It asks for no
            read-back and confirms none (`readback.not_owner`), and it no longer ends the agent's reply in the
            transcript, so the owner's next answer is judged against the whole reply, including what came before the
            notice (`transcript.ts`; found live when a sub-agent finished while a read-back waited).
      - [x] The hold holds only changes (2026-11-22). Found live: a read-only command was held because it began with
            `cd`, and every PowerShell command was held whatever it did, so the on-stop note "say which item each change
            was for" also fired on turns that only looked. Bash's list now has `cd`, more looking programs and gh's
            looking commands; PowerShell has its own list (`readback.read_only_powershell`): cmdlets with a reading verb,
            named commands, and the Bash list's programs, with every pipeline part, block and subexpression checked.
            Over the 541 distinct commands recorded here, 72 more now pass, all of them only reading; none held before
            passes that changes anything.
      - [x] Goals can be dropped (owner approved, 2026-11-22). A message meant for another repo was filed here as 7
            goals and 3 tasks; the owner said "wrong repo ignore that", but goals had no status, so they stayed in every
            brief. Goals now take `current` or `dropped` (older goals, with none, count as current), the brief and the
            reading pass leave dropped goals out, and the reading pass drops everything filed from a message the owner
            withdraws. The 10 items were dropped by hand.
- [x] The ten buckets and four hook moments, built against `docs/design/buckets.md` (owner approved seven parts,
      2026-11-20, each test first with its own pull request, switched on here): 1. after-tool record; 2. the Rules
      bucket from CLAUDE.md and the files it loads; 3. the reading pass at Stop into the buckets; 4. the brief at
      SessionStart and UserPromptSubmit; 5. compaction repair; 6. the on-stop check; 7. before-tool rule checks.
      - [x] 1. The after-tool record (2026-11-21): every tool call, what it was asked in brief, what it returned or how
            it failed, tied to the call, in `.sieve/state/<session>/actions.jsonl`; file contents never kept, long
            output keeps its start and end, anything that looks like a secret redacted first. Switched on here.
      - [x] 2. The Rules bucket (2026-11-21): every rule file Claude Code loads (the global CLAUDE.md, each CLAUDE.md and
            CLAUDE.local.md from the root down, and @path imports), one rule per bullet, numbered item, paragraph or
            table row, with its file, line and section, in `.sieve/state/buckets/rules.json`; rebuilt before each owner
            message only when a file changed, each change kept in `rules-history.jsonl`. `sieve rules` lists them
            (this repo: 105 rules in 4 files). When a rule applies and which moment checks it: not filled yet.
      - [x] 3. The reading pass at Stop (2026-11-21): in the background (async hook, no time limit), the batch model (Sonnet 5.5
            medium) reads what was said since the last pass into Goals, Questions, Decisions, Commitments, Knowledge,
            Problems and Current State (`.sieve/state/buckets/`), and settles open items (a question answered...).
            Every item quotes the exact words it came from; one whose words aren't there is dropped. A failed pass is
            announced and the same text read next time. Live trial on this session: 16 items in 23 s, none dropped.
            Still to do: when a rule applies and which moment checks it (Rules bucket) is not yet filled.
            What the owner types while the agent is busy is read (2026-11-22; the old system's link plan found it at C2).
            Claude Code stores it as a `queued_command` attachment, not a user entry, and almost never writes it again as
            one (37 exact repeats in 1,044 across this PC's transcripts), so the reading pass had never read it. Only
            `origin.kind` "human" counts as the owner: task notices, a lead's relayed messages ("peer" or no origin), CI
            events and delegate results are queued too and stay out. On real transcripts: two lost owner messages now
            read in one, 138 more owner messages in a Capsuleer session, and no notice or relay read as the owner that
            wasn't before.
            A report of what isn't done is not a commitment (2026-11-22). Found live: the agent's list of known gaps
            ("I haven't yet measured...") was filed as its promise and reported at Stop as left undone. The reader is
            now told a commitment needs someone to say it will be done or be told to do it. Scored live with
            `tools/score-reading.mjs` on `tools/reading-commitment-cases.json`, 5 runs each: before, 40 of 50 on the
            cases it was shaped on ("Remaining:" 0 of 5, "Not done:" 2 of 5); after, 50 of 50, and 40 of 40 on 8
            wordings written beforehand and not used to shape it (which already passed: they guard real promises).
            Settled from Sieve's own records (2026-11-24, an audit of real use): an outstanding task named in the
            message of a commit merged into the main branch is shown to the reader with those commits (a record segment
            it may settle the task from, never file from), and each item of a read-back the owner confirmed is filed as
            the owner's decision (by the reader, or by Sieve when no decision carries it). Replays on the real records
            are in `docs/design/buckets.md`. A task no commit names is still settled only from what was said and run.
      - [x] 4. The brief (2026-11-21): at SessionStart the agent gets what is still live in the buckets (where things
            stand, goals, open questions, current decisions with reasons, outstanding work, what went wrong), every
            live item; before each owner message only what is new since the last brief. Settled
            items are left out; rules aren't repeated (Claude Code loads the files).
      - [x] 5. Compaction repair (2026-11-21): before a compaction the summary is told which live items must survive,
            by id; after it, the summary is compared with the buckets (by id, or most of an item's words whatever
            punctuation surrounds them: an old fault); when the session starts again the whole brief comes back with
            what the summary dropped, and a reminder of a read-back still waiting.
      - [x] 6. The on-stop check (2026-11-21): after each turn, after the reading pass, Sieve reports (never blocks)
            file changes made while a read-back was waiting for the owner's yes (also filed under Problems &
            Corrections), and work the agent said it would do this turn that is still outstanding when its last reply
            asks the owner nothing. Each is reported once. Since 2026-11-24, work handed to a background agent still
            running (its id or most of its words in the agent's brief, as the guards extension answers the core's
            `stopcheck.delegated`) is said to be with that agent, not left undone. PowerShell commands that can change files are now held
            while a read-back waits (they weren't before; read-only ones run, since 2026-11-22). The reading pass is told not to add conditions or reasons nobody said, and not to
            guess what an unclear remark refers to: re-run twice on the exchange it had misread, both errors were gone.
      - [x] 7. Rule checks before tools (2026-11-21): a rule in `rules.json` may carry checks (the tools, the
            pattern that breaks it, what is allowed anyway, stop or warn); `sieve check` validates them. A repo adds a
            rule with a check without code. First user: no_secrets. A secret-looking value written into a file is
            stopped (`.env` files and values marked as fake are allowed); one in a command is warned about, since full
            commit hashes look the same. Neither ever repeats the value. CLAUDE.md rules aren't enforced: Claude Code
            loads them, and the Rules bucket lists them.
            Rules merge across layers by id (2026-11-21): a layer adds rules or changes a core rule's fields, and
            switches one off only with `"enabled": false`, which `sieve check` reports. Core rules can't be dropped
            by a repo listing its own.
- [x] No caps without proof (owner's rule, 2026-11-21). Removed every limit Sieve set on its own: the hook time
      limits (10 s; the judge's 8 s, which made it fail on the owner's messages; 60 and 300 s on other jobs), the
      answer lengths (the cliproxy answered all four models without one), the brief's 6,000 characters and per-section
      counts, the record's 1,600/2,000 characters, the reading pass's 60,000 characters, 8 MB and 30 open items, the
      read-back's 300/4,000 and the judge's 3,000/4,000 characters, the on-stop report's 10 lines, the transcript's last
      2 MB, ssh's 8-second connect limit and shortened error texts. Kept, with proof in `hooks.json` (`claude_code`):
      Claude Code's own hook limits (30 s before a message, 600 s otherwise, none for background hooks; SessionEnd
      1.5 s unless a hook asks for more, up to 60 s, which the core asks for; 10,000 characters per field). Context past that is given in standalone parts (2026-11-26, r-81f03c01, `staged.ts`:
      SessionStart's part hooks, then the next prompt and tool calls, a change waiting until all have arrived), and a
      record line already given to the agent since the last compaction isn't given again (r-85697f92, `repeats.ts`); other
      fields past it are still saved whole to a file. The hook keeps
      500 ms to answer in time (measured need 66-82 ms).
- [x] Files are edited with the Edit and Write tools, never through shell commands (owner, 2026-11-21): the tool
      halves backslashes on the way to the shell, which corrupted code. Core rule `edit_with_tools` stops such
      commands before they run.
- [x] Make sure everything Sieve is supposed to do works, live and on a sub-agent (owner, 2026-11-21). Every part
      ran end to end through the installed hook (brief, judge and hold, record, reading pass, on-stop check catching
      an edit under a hold and a promise left undone, compaction repair bringing back 31 dropped items). On a
      sub-agent: its calls fire the same hooks, land in the session's record marked with its id, and were stopped by
      the rule checks. The Rules bucket picked up CLAUDE.md changes. Not yet seen live: an on-stop report arriving at
      the agent's next turn (Claude Code's docs say it does).
- [x] The app (React) to display and configure Sieve (owner approved, 2026-11-21): `packages/app`, started with
      `node packages/cli/dist/sieve.js app [--port N]` (port 7341 unless given), on 127.0.0.1 only. It reads the
      project's files through the core's own functions (loadConfig, explainConfig, runExamples, checkConfig, the
      Rules bucket's parser) and shows: the buckets' live items with status, source and quote (settled ones on
      request); core rules with their checks and on/off, every pattern's examples passing or failing, and the Rules
      bucket from CLAUDE.md; settings with the layer each came from, and hooks' parts per event; systems.json roles,
      fallbacks, cliproxies, where keys are kept, and models.jsonl; each session's after-tool record, read-back and
      reading-pass log; and `sieve check`. It changes settings.json and hooks.json values and switches rules by id,
      only in the repo layer, checked first with checkConfig in a copy (a change that leaves any problem is refused,
      with the problems shown); after a hooks change it says `sieve install` must run. Anything secret-looking from
      the state is shown as <redacted>. A request from another site (Host, Origin, or not JSON) is refused.
      Live run on this repo: every endpoint answered; it found the Rules bucket's file has its own shape (fixed, test
      added); a wrong-typed setting was refused and the file left as it was.
      Long pages fold (owner, 2026-11-21): every section, bucket, session, rule, role and list is a fold whose summary
      counts what is inside, with Expand all / Collapse all per page; long texts are clamped with Show all; nothing dropped.
      Not done: editing systems.json (that is `sieve setup`), adding new rules or patterns from the app, a refusal
      while the config already fails the check (the owner fixes that by hand), and a look at the pages in a browser
      by the owner.
      Redesigned (owner approved, 2026-11-23, with the frontend-design skill's method; desktop only, the owner's
      choice: nothing runs on a phone): a sieve analysis rig. Stone, slate and brass colours with a dark mode; one
      font, Recursive, bundled (no outside server), with its fixed-width axis for code and values; the pages in a
      column on the left, grouped (what it keeps, what it enforces, how it runs), with the layers listed bottom to
      top; a health strip at the top of every page (the check's result and each switched-on extension's first,
      most telling number, each opening its page); and the layer stack beside every setting, rule, pattern, skill
      and extension: a tray per layer, core at the bottom, the one the value counts from in brass. Each page has an
      address (`#settings-hooks`), so a reload keeps it. Lists of folds are rows, not boxes; settings columns line
      up across groups; long texts are held to a readable width. Tests: `design.test.tsx` (6) and a skills test for
      the layer that decides each skill. Checked by headless Edge screenshots of five pages, light and dark, at
      1440×1000 on this repo's real data (the preview pane wouldn't take screenshots while hidden).
- [x] Change memory (owner approved, 2026-11-21; `docs/design/core-config.md`, "Change memory (DIFFMEM) as part of
      the core"): the part `changes`, switched on in the core's `hooks.json` (last before a tool, so a call another
      part stops takes no snapshot; after every tool, and after a failed one). Before and after each call that can
      change files (the file tools, and shell commands that aren't read-only, the read-back's own test), the project's
      working tree is snapshotted with git, using Sieve's own index and object folder (`.sieve/state/snapshots/`;
      the repository's objects are only read), so the repository's index and objects are untouched and a shell
      command's real effect is kept. Only the project's folder is snapshotted, also inside the monorepo; Sieve's state
      folder is left out even where git doesn't ignore it. A call that changed something gets a line in the session's
      `changes.jsonl`: the call (and sub-agent), the trees before and after, the files, and the whole diff, secrets
      redacted. Outside a git repository it does nothing but leave one note. Setting `changes.enabled`.
      Measured on windows-host, 2026-11-21 (built hook, a new process per event, 10 runs each; scratch
      `hook-measure.mjs`): the hook alone 59-81 ms; with the snapshot before a tool 134-253 ms (median 140-144) in
      Sieve_Core (its worktree and the shared checkout); after a tool with the snapshot and the diff of one changed file
      225-394 ms (median 252). The first snapshot, with an empty index, 225-301 ms. The whole monorepo as the project
      (5,867 files): first 2.3 s, then 189-412 ms (median 367).
      Worktrees (found live, 2026-11-23, when the owner asked whether SemAtlas works): every edit here is made in a
      git worktree under the project's ignored `temp/` (the monorepo's rule; T3 does the same), and Sieve snapshotted
      only the main checkout. So no edit had been recorded one by one (each pull request arrived as one lump at `git
      pull`, 34 to 65 units), no commit had been linked (`links.jsonl` didn't exist), and the before-edit context had
      never fired (no transcript holds it). Now a call's checkout is found (an edit's file; a command's folder after its
      cd or git -C: `checkout.ts`): a linked worktree of the same repository holding the project's folder is
      snapshotted there with its own index, its line names it (`checkout`), its commits are linked, and SemAtlas keeps
      a map per worktree (`atlas/checkouts/`, started as a copy of the main checkout's). When the work comes back by a
      merge or pull, the main checkout's map keeps the ids the worktree gave new code (same path, kind, name and body),
      so links made in the worktree still hold; shown failing without that step. Tests: `worktrees.test.ts` (9).
      Work thrown away in a worktree (found live, 2026-11-23: the before-edit context and `sieve find` named an
      abandoned meaning attempt as approved work behind the main checkout's search code, because every checkout's map
      shares the ids links are kept by): a link from another checkout's change now counts in a checkout only once some
      line the change added is in its files there (`changes.ts::workIsHere`, used by the before-edit context, the
      meaning extension's before-edit guesses and the items `sieve find` ties to code); a change in a worktree that
      only puts back what earlier changes there took out (an undo, such as `git checkout --`; a line git shows taken
      out and added again is a move, not new) counts in no other checkout (`undoes`). On the real records: 412 refs
      to 388; of the 24 dropped, 22 are the abandoned attempt, one the judge wording rewritten before its merge (#440),
      one a check file never merged; one change in all the records is taken for an undo, the one that was.
      Tests: `worktrees.test.ts` (2), `changes.test.ts` (2).
      Fixed 2026-11-24 (p-4eddc6fa, p-02e22fa2; item 2, r-6a3b5f44): `sieve where` also reads the maps of the
      repository's other live worktrees and names the checkout for code that so far exists only there (or that a
      worktree moved or renamed); an item's code only in a worktree is found there, not called unrecorded. Run in a
      worktree, `sieve where`, `units` and `governs` answer from that worktree's map and the project's one store of
      records; before, they folded the worktree's files into the main checkout's map, and `governs` read an empty
      store. Code changed in both checkouts before a merge keeps the worktree's id: a unit holding more than half of
      the worktree's body takes its id, also an id the main checkout's map lost in that step when the worktree changed
      that unit (a rename or rewrite meeting the main checkout's own edits), and also for the parts of a split; and a
      worktree merging the main checkout's work takes the main checkout's ids. A unit the worktree never changed
      isn't given its id (L12). Tests: `worktrees.test.ts` (4), `packages/cli/test/atlas.test.ts` (5).
      Not yet: maps of removed worktrees are kept (they are what the main checkout adopts from); another worktree's
      map is read as its recorded changes last left it (edits there outside any recorded call show once that
      worktree's map next moves).
      Not yet: calls running at the same time each see the other's changes in
      their diff (each still gets its own before and after); a call the owner refuses at the permission prompt leaves
      its before-snapshot file behind (harmless, never read); big untracked files git doesn't ignore are copied into
      Sieve's object folder, which is never cleaned up yet.
- [x] Decision-to-code linked when the change is made (owner approved, 2026-11-21; "Making decision-to-code
      robust", steps 1-3): after a confirmed read-back each change records the read-back's time and the item(s) it was
      for, with number and text: the only approved item; when several, the item(s) the call's description names
      ("for 2", "items 1 and 2", "#2"; pattern `changes.item_ref`, "for 2 minutes" is not an item, nor a pull request
      number such as "(#454)", "PR #12", "merged as #476" or "#458's worktree", #492), else the last item
      the agent's words before the call name (Edit and Write have no description), else "unnamed"; an item the
      read-back doesn't approve is noted. When the agent runs `git commit` (pattern `changes.git_commit`), each new
      commit goes into `.sieve/state/links.jsonl` with its files, the recorded changes it carries (each counted once,
      in the first commit that has its files) and their items. The command isn't rewritten and no git hook is
      installed. `sieve changes` lists the changes with their items and the linked commits; `sieve changes --item
      <number or words>` shows the diffs and commits for one item.
      Not yet: step 3's item ids in the commit message itself (the owner's brief said record only); step 5 (meaning
      search as a labelled fallback) is built as the extension `meaning` (Extensions, item 6), its value on real
      questions not yet measured (step 4 is SemAtlas, below); `--item 2` matches item 2 of every read-back (each
      line says which read-back); commits made by a script that doesn't say `git commit` aren't linked.
- [x] SemAtlas in the core, in TypeScript (owner approved, 2026-11-21; `docs/design/core-config.md`, "SemAtlas as an
      extension" and "Making decision-to-code robust", step 4). No Python. Switched by `settings.json`
      `atlas.enabled` (on in the core) and the part `atlas` in `hooks.json`.
      - Lasting code ids (`src/atlas/`): every unit and every file gets an id. Units: TypeScript and JavaScript through
        the TypeScript compiler's parser (now a runtime dependency of the core): functions, classes, methods,
        getters/setters, function constants, multi-line constants, interfaces, types, enums, namespaces; Python by a
        small parser of Sieve's own (module functions, classes and their methods); any other language has a file-level
        id only, said plainly by `sieve units`. The identity rule is the reference's contract rewritten
        (`experiment/sematlas44/sa_identity.py`: in place, repair by body or by name and most of the body, copy and
        split ambiguous, the owner's D1 and D2, same-named units, its thresholds unchanged), with methods followed
        under their class's new name. The map is `.sieve/state/atlas/map.json`; `sieve where <id | name>` says where a
        unit is now, or AMBIGUOUS (the units it may be, and why) or LOST (its last place, and why); never a pick.
      - Per change: each line in `changes.jsonl` gets `units`: the ids of the innermost units its changed lines are in
        (the file's id for a line outside any unit, as C10's three module-level edits needed, and for a file added,
        deleted or renamed), with `gone` for a unit the change removed. The map moves forward one step per recorded
        change, reading only the changed files (the reference's M4 showed one jump loses an edit followed by a move;
        tested both ways), and after each `git commit`; edits made outside any call are folded into the next step. A
        file that doesn't parse (mid-edit) waits: its ids stay at their last good place until it parses.
      - Before an Edit, MultiEdit, Write or NotebookEdit: the approved items tied to the units being edited (their
        parents, the file, and an ambiguous id one of them may be) come in as `additionalContext`, each with the
        read-back, the change that made the link and how its item was named. Quiet when there are none.
        Links are kept in `.sieve/state/atlas/links.json` as changes are recorded.
      - First session: the map is built at HEAD in a second, async SessionStart hook (`hooks.json` `background`;
        `sieve install` writes it with `--background`), once. `sieve where` and `sieve units` build it when missing
        and first fold in the working tree.
      - Test code is marked (2026-11-23, item 2 of the approved plan): units and files whose path is test code
        (pattern `atlas.test_path`, with examples) carry `test: true` in the map, set at the first build and at
        every change and commit; `sieve where` says "(test code)". The reference's C10 (Q14) named a test class as
        where the work lives, because nothing told tests from working code.
      - Search by meaning: not in the core (its switch `atlas.search_by_meaning` is gone, 2026-11-23); it is the
        extension `meaning` (Extensions, item 6).
      - Tests (55 new, 421 in all): units of each language; the rule on its own (the one-jump EM loss, RP2, D2, splits,
        twins, methods under a renamed class); through the hooks in a real git repository with the project one folder
        down: rename, move to another file, file renamed by a shell command, class rename with its methods, edit then
        move in two calls, edit and move in one, copy beside the original, a move leaving two copies (ambiguous),
        split (ambiguous), delete (lost), rename and rewrite in one call (lost, not guessed), same-named Python
        functions, D1, a file mid-edit, the owner's own edits folded in, per-change ids, the commit step, the context
        before an edit (and its quiet cases), the switch off, a map that can't be read, the CLI.
      - Measured on windows-host, 2026-11-21 (built hook, a new process per event, 10 runs each after a warm-up; scratch
        `atlas-measure.mjs`, `atlas-first-map.mjs`): first map of Sieve_Core at HEAD 114-224 ms inside the hook
        (406 units, 112 files, a 151 KB map), the background hook's whole process 362 ms. The whole monorepo as the
        project: 813-1,073 ms (14,491 units, 5,896 files, a 6.9 MB map). After a tool that changed a file: 275-475 ms
        (median 315) with SemAtlas, 187-381 ms (median 209) without, so about 106 ms more per change. Before a tool:
        no difference when no item is linked (median 141 against 142); with a link present, 124-149 ms (median 134).
        Loading the TypeScript compiler: 79-81 ms per process, 30-31 ms with Node's compile cache, now switched on in
        the hook (`scratch ts-load.mjs`).
      - Not shown yet: a live Claude Code session here receiving the before-edit context and running the background
        build (the installed background command was run by hand and built the map; Claude Code's docs say PreToolUse
        takes additionalContext); the cost per change with the monorepo as the project (its 6.9 MB map is read and
        written whole each step).
      - The exact chain (2026-11-23, item 2 of the approved plan): every confirmed read-back item has a lasting id
        (`r-` + 8 hex of its session, confirmation time and number; worked out the same way for older records), carried
        on each change's item and in `atlas/links.json`. The reading pass ties a bucket item of any kind to the confirmed
        read-back items its words are (its quote lies in the item's line and covers at least half of it, or holds the
        whole line), as `readback_items`, so `sieve where d-1234abcd` follows decision -> item -> change -> code id to
        where that code is now; with no tie it says "unrecorded", never "nothing governs" (the reference's M7-3). Each
        bucket item also records the transcript message its words came from and when they were said
        (`source.message`, `source.said_at`; `source.at` stays the pass's time). Not done: items filed before this carry
        no ties; work done under a standing rule with no read-back stays unrecorded; who sent a pasted or relayed
        message isn't told apart (the reference's C10 owner-row problems).
      - Not done (before the chain above): decisions and tasks from the reading pass's buckets weren't tied to code ids; changes recorded before SemAtlas carry no ids; tests aren't told apart from the code
        they test (C10's Q14); a unit renamed and rewritten in one call is LOST, and so is a unit under two body lines
        renamed and moved in one call (the rule's own limits); Python syntax errors aren't detected (a broken Python
        file is read as best it can); functions inside functions aren't units; other languages have file ids only.
- [x] Skills, with the owner deciding which run in each repo (owner approved, 2026-11-21, item 1 of three;
      `packages/core/src/skills.ts`, `parts/skills.ts`). Switched on here, every skill allowed until the owner chooses.
      - Built: the Skills bucket (`.sieve/state/buckets/skills.json`, changes in `skills-history.jsonl`), rebuilt before
        an owner message only when a skill's file changed: ~/.claude/skills, the repo's .claude/skills up to the
        repository's root, legacy .claude/commands, and enabled plugins' skills and commands as plugin:name (from
        installed_plugins.json and enabledPlugins), per Claude Code's skills docs ("Choose where skills load"). This
        repo: 19 skills. The setting `skills` (`mode` all_except or only, `list`; the user layer the default, a repo's
        layer changes it; `sieve check` validates it). A skill not allowed is stopped: the agent's Skill call before
        the tool (its input `{"skill", "args"}` checked in real transcripts), and the owner's typed /name at
        UserPromptSubmit, which Claude Code allows ("If the hook blocks the prompt, the command doesn't run", hooks.md,
        "UserPromptSubmit"), before the brief or the judge read it. `sieve install` also sets such a skill to "off" in
        the project's `.claude/settings.json` `skillOverrides` (documented in skills.md, "Override skill visibility
        from settings": hidden, and refused by name), and takes its own entries out again when the skill is allowed,
        restoring what was there. Suggestions ride on the judge's one call (`judge-skills.md`, only when skills are
        offered): it names allowed skills Claude may run that fit, the agent is told to use them; a name not offered is
        dropped. A rule can require a skill (`requires_skill`, with `paths` on a check): core rule `skill_for_pptx`,
        off. Measured per skill in `.sieve/state/skills.jsonl`: suggested, used, ignored, stopped, and problems and
        corrections in turns with and without the skill (an owner's correction counts against the turn before it), as
        a link, not proof. `sieve skills`, `sieve skills on|off <name>`, and the app's Skills page with a switch per
        skill.
      - Measured (windows-host, 2026-11-21, scratch `score-judge-skills.mjs`, Sonnet 5.5 low, the 51 labelled read-back
        cases, 17 skills offered, 7,815 characters): without skills 50, 50, 50 right in three runs; with them 48, 50,
        50 (the first run read two answers as other); median 0.57-0.60 s either way. It named no skill on the 51 cases
        and internal-comms for "draft a status update for the team".
      - Claude Code limits: plugin skills aren't affected by skillOverrides (skills.md, same section), so only Sieve's
        hooks stop them; a whole plugin is switched with /plugin. skillOverrides "off" also hides the skill from
        Claude, so Sieve never sees a call to it.
      - Tested live (owner approved the plan, 2026-11-21): 60 headless Claude Code 2.1.330 sessions, each in a fresh
        Docker container on the Ubuntu PC with Sieve packed from main (scripts in the session's scratch `docker/`).
        A switched-off skill was stopped 12 of 12 times: by Claude Code's skillOverrides (read from the project's
        `.claude/settings.json`) when installed as written, and by Sieve's own hooks with skillOverrides removed (the
        plugin-skill case), both for the agent calling it and the owner typing /name; the 6 controls ran it.
        Suggestions on vs off: the skill was used 40 of 40 either way (two prompts, 10 runs each); the suggestion
        reached the agent in all 20 "on" runs. With two clearly described skills, Opus already picks the right one,
        so whether suggestions help is still unshown; it needs a case the agent misses on its own.
      - Judge with and without skills offered, 10 runs each of the 51 cases (scratch `repeat-judge-skills.mjs`): with
        skills 50, 50, 49, 50 ×7; without 51, 50 ×9. Wrong answers 11 vs 9 of 510 (Fisher exact p = 0.82): no
        difference beyond noise; the earlier 48 was noise. Steady miss on both sides: "only 2?" after a reply listing
        three questions is read as a question (wrong 19 of 20 runs); left as it is, not tuned to one case.
      - Found by those runs and fixed, test first, each in its own PR: the changed-files report counted sub-agents'
        and scratch files (#396); `npx sieve` did nothing on Linux, because npm starts it through a link (#397); the
        no-secrets rule took long setting names such as `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` for keys (#398);
        `claude -p` never starts a background Stop hook (measured with a probe), so on-stop work now happens at
        SessionEnd when Stop didn't finish it (#399, checked live: reading pass 3.0 s at session end); refusals by
        Claude Code's own switch are now counted as stops (#400, checked live). Also fixed: whose task a commitment is
        was taken from who said it (#401, checked live with the batch model on six wordings).
      - Not done: account-synced skills (here `anthropic-skills:*`, under `~/.claude/skills/synced`, and the synced
        `design` and `cowork-plugin-management` plugins) and Claude Code's built-in skills aren't in the bucket, since
        their layout isn't documented: they are still stopped by name when the owner lists them as off, but can't be
        suggested or listed in "only" mode; nested .claude/skills below the project aren't read (Claude Code loads them
        lazily); the user-layer default isn't written for every repo at once (each repo's `sieve install` applies it);
        numbers are per repo only; the Rules page doesn't show a check's `paths` and `requires_skill` yet.
- [x] Skills mechanisms for any skill in any repo, the documents check first (owner, 2026-11-22: available to any
      skill in any repo; every skill check starts off in a new repo except the documents check, which warns).
      - Built: a rule's check can name the work a skill covers (`changed`: files changed in the work; before a command,
        its git repo's branch against the default branch, committed or not, following the command's `cd` or `git -C`),
        what satisfies it (`unless_changed`, or `requires_skill` used in the session), and a reminder at the end of a
        turn whose file tools changed covered files (`at_stop`); `sieve check` validates them. Core rule `docs_current`:
        a commit or pull request (`skills.commit_or_pr`) whose work changes code (`docs.code`: source, scripts and
        config, not tests, lock files or Sieve's state) but no document (`docs.documents`) is warned about, and so is
        any publish (`skills.publish`), until the `keep-docs-current` skill has been used; the end of such a turn says
        so too. Sieve ships the skill (`config/skills/keep-docs-current/SKILL.md`: after a change, find the documents
        that name what changed and fix them in the same work; before a publish, check every document whole), and
        `sieve install` copies it into the repo's `.claude/skills`, leaving a copy without Sieve's mark alone and
        skipping it where the repo doesn't allow it. A repo switches the rule off, or makes it stop, in its own
        `rules.json`. Tests: `skill-checks.test.ts` (17, against real git repos).
      - Fixed on the live check (2026-11-22): a rule's warning before a tool went only into `systemMessage`, which
        Claude Code shows the user and not Claude (hooks.md, "systemMessage: Warning message shown to the user"), so
        no warning of any rule had reached the agent; it now goes into `additionalContext` too, which reaches Claude
        next to the tool's result. The end-of-turn reminder already reached the agent: the Stop hook runs in the
        background, and a background hook's `systemMessage` is delivered to Claude on the next turn (hooks.md, "How
        async hooks execute").
      - Not done: a per-repo map of which document follows which code (the skill searches the documents for what
        changed instead, and uses a map a repo keeps in its CLAUDE.md); changes made by shell commands aren't in the
        end-of-turn reminder (only file tools carry paths; the commit check sees them through git); the app's Rules
        page doesn't show the new fields.
- [x] Extensions: the old system's missing checks, outside the core, switched on or off per repo (owner approved,
      2026-11-22: "we should do those 2 first but as extensions not part of core and can be toggled on or off"; read
      back as three items, built in order, each test first in its own PR). Found by comparing with the reference
      repository (its stage docs, plans and code).
      - [x] 1. The extension slot (`src/extensions.ts`; `docs/design/core-config.md`, "4. Extending it"). A folder with
            `extension.json`, its code and its own settings, rules and instructions; shipped in `packages/core/extensions/`
            or named by `path`; switched by `settings.extensions.<name>.enabled`, every one off in a new repo. While on,
            its config is a layer after the core's and its parts run after the core's (the change memory stays last
            before a tool). `sieve check` checks every extension, on or off; `sieve extensions [on|off <name>]` and the
            app's Extensions page list and switch, installing the hooks at once. Tests: `extensions.test.ts` in core,
            cli and app (16). The "SemAtlas as an extension" design wording was never this: SemAtlas stays a core part.
      - [x] 2. Extension `evidence` (`packages/core/extensions/evidence/`, `src/extensions/evidence/`; design in
            core-config.md). Runs judged by the runner's own summary line; "tests pass", "builds" and "done" claims at
            Stop checked against them and reported, never blocking; tasks and run facts with no passing run behind them
            listed once as claimed. Switched on here. Tests: `evidence.test.ts` (14), with the old system's faults 1, 3,
            5 and 8 and the trailing-command exit status as cases. Replayed on this repo's records (scratch
            `evidence-replay.mjs`): 198 recorded test and build runs; 58 failing test runs whose exit status said ok
            (output piped through grep or tail) read as failed; the unknown ones are runs whose summary was hidden. Two
            false runs (`cat vitest.config.ts`, a grep for 'vitest|pytest') and two false claims ("11 passes", "to
            confirm … now works") found there are fixed and kept as examples. Over 446 agent replies: 62 tests-pass
            claims, 1 build, 12 done, read by hand: the rest are real claims. Live through the built hook, one process
            per event: a claim after a failing run piped through tail reported with its summary line, the same after a
            passing run quiet, "Done." with nothing run after a change reported, a refusal quiet.
            Fixed after its first live turn, on the agent's own session (2026-11-22): it was switched on mid-turn and
            reported ten true claims ("All 581 pass" and the like) and listed a finished task as claimed. Causes, each
            test first: every claim in the turn was judged by the session's latest runs, not those before it was
            written (now by each piece's transcript timestamp); turns that began before it kept evidence were judged
            (now only turns whose start it saw, for claims and for the claimed list, which used the reading pass's
            filing time); a sub-agent's runs and changes in another checkout counted as the agent's (now only the
            agent's own); earlier turns' text was judged again after a sub-agent's notice started a new turn (now only
            what this turn wrote); and a quoted "tests pass" was read as a claim (quotes are taken out). Also in the
            slot: a stale build hid edited source in tests (the source now loads when it is newer than the build).
            Replayed on this session after the fix: no report and nothing listed.
            Fixed 2026-11-23 (found live; test first): a test run started in the background answers the tool with only
            its task id, so two passing runs (717 of 717) were reported as unreadable. Its result is now recorded when
            the task's notice is in the transcript (at each owner message and at Stop), from the output file the notice
            names, judged by the summary line as any run is; a claim written before the notice came is reported as
            made while the run was still running. The claimed list and the numbers use the recorded result too.
            Also fixed (same day, test first): a file written outside the project (a pull request's text in scratch)
            counted as a change to the code after the last run; only the project's files count now.
            Not done: changes made by shell commands aren't counted (only file tools); a sub-agent's own claims aren't
            checked (no SubagentStop part); claims outside the patterns pass; how often reports are right in real
            sessions is not yet measured.
      - [x] 3. Extension `guards` (`packages/core/extensions/guards/`, `src/extensions/guards/`; design in
            core-config.md). Force-push, history rewrite, writes outside the repo (temp, Claude Code's memory and plans,
            and `guards.allowed_paths` allowed; this repo lists `D:\scratch` and `/tmp/claude-1000`), more than three
            sub-agents or delegates at once, and detached runs, stopped before the tool, each with its own switch; a
            stopped call goes through once after the owner confirms a read-back naming its `guard-` id. Rebase, amend
            and `reset --hard` pass (decided: they move only this checkout's branch; publishing needs a force-push,
            which is stopped). Running sub-agents and delegates: read from the session's transcript and its
            sub-agents' (launch result, then Claude Code's `<task-notification>` or T3's "Delegated task ... [status]"),
            plus the calls the guard let through with no result yet, kept in `guards.json`. Switched on here. Tests:
            `guards.test.ts` (24), on the real transcript shapes of this session's three background agents and of
            three T3 delegates (fixtures cut from them). Measured (scratch `replay.mjs`, `detached.mjs`, `timing.mjs`):
            over 252,091 Bash, PowerShell and file-tool calls in every project's transcripts on windows-host, 3
            force-pushes and 10 history rewrites stopped, all real (an 11th, `git filter-repo --version`, now passes);
            the detached check first stopped 1,431, where every PowerShell `&` hit was the call operator at a line's
            start, plus an escaped `\&`, `( ... ) & done; wait` and `Start-Process` as a grep word; fixed and kept as
            examples, it stops 782, read by sample as real (`... > log 2>&1 &`, `Start-Process ... -PassThru` left
            running, `nohup`), with a few left from PowerShell's backtick-escaped quotes. On this repo's 1,420 calls,
            9 detached runs stopped, all real, and one false outside-write stop (a later `git -C` taken
            as the `Remove-Item`'s folder) found and fixed: `cd` is now followed segment by segment. Counting
            delegates: 16 ms on this session's 4.9 MB transcript, 1.4 s on the largest here (678 MB, read in chunks:
            Node can't hold it as one string), only on Agent and delegate calls. Live through the built hook, one
            process per call: each kind stopped and its ordinary twin allowed; a fourth agent stopped on this session's
            real transcript cut where three ran, allowed on the whole one (one running); the one-call exception went
            through once, then stopped again.
            Not done: shell writes by programs it doesn't know and relative paths it can't resolve; PowerShell's
            backtick-escaped quotes; agents resumed with SendMessage or started by the Workflow tool aren't counted;
            two parallel calls whose hooks run at once can both pass; outside-write stops in other repos not measured.
      - [x] 4. Extensions' own numbers in the app (owner approved, 2026-11-22, after asking whether the web UI takes new
            settings and metrics: settings already did, any setting in any layer; numbers didn't). `extension.json`
            `metrics` names a function in the code's `metrics` export, `(config, stateRoot) => [{ name, value, what }]`;
            `extensionMetrics` asks each switched-on extension, and one that fails or gives a non-number is a problem
            shown beside the rest. The app's Extensions page shows them, with no app change for a new number. evidence
            counts runs (failed, unreadable), end-of-turn checks and the claims they flagged (a `judged` event, new), and
            tasks and facts shown as claimed; guards counts stops by rule (a repeat of the same call each time: new
            `times`) and calls let through after the owner's yes. Tests: extensions (2), evidence (1 and a line),
            guards (1), app (`extensions-api.test.ts`, 4, in Node: the page tests' jsdom environment can't load an
            extension's code from a temporary folder; `extensions.test.tsx`, 2). Live on this repo's records through the
            built API: evidence 42 runs, 16 failed, 10 unreadable, 1 shown as claimed; end-of-turn checks start at 0
            (counted from this change on); guards 0 stops, true (no session here has a `guards.json` yet). 30 ms.
            Not done: `sieve extensions` in the CLI doesn't print them; numbers are totals, not per day or per session.
      - [x] 5. The slot widened (owner approved, 2026-11-23, item 3 of the meaning-search plan). `extension.json`
            `commands` adds CLI words (`sieve <word> ...` runs the function in the code's `commands` while the extension
            is on; `sieve extensions` lists them); `answers` names the questions it answers, its own (named after it,
            for other parts to ask with `askExtensions`) or the core's (`CORE_QUESTIONS`). The first core question is
            the reading pass's `reading.filed`: after filing, the new items are offered to the extensions, and an
            answer saying which earlier items one may be the same as is kept on it as `related`, labelled with the
            extension (a guess, never a replacement; only between items that exist). One that fails changes nothing.
            Tests: extensions (3), reading (1), CLI (1).
      - [x] 6. Extension `meaning` (owner approved, 2026-11-23, item 4 of the meaning-search plan;
            `packages/core/extensions/meaning/`, `src/extensions/meaning/`; design in core-config.md, "4. Extending
            it"). SemAtlas's search by meaning on Sieve's ids, with the reference's lessons: word search (BM25) over
            model-written per-unit descriptions, no embeddings (exp 04); every result a pointer marked as a guess, never
            an answer or a link (SemAtlas: right unit first 3/11, top five 9/11); tests rank lower (C10); an empty
            result is unknown, never "nothing governs". Built: descriptions by the batch model, one call per file, by
            code id with the file's blob (re-described when the file changes; a garbled or missing unit waits; a failed
            call stops the build and that file goes last next time; one build at a time), in the background at
            SessionStart and Stop; one BM25 index over units, bucket items (with their recorded code), changes (added and
            removed lines) and commits; `sieve find "<question>" [--all]`; before an edit, for a touched unit SemAtlas's
            exact links give nothing for (a link on the file alone doesn't count: 38 of 93 files holding units here carry
            one, often from unrelated work), bucket items the unit's words cover, offered once per unit per session as
            "possibly related (a guess by word match, not a recorded link)"; answers `meaning.search` and `reading.filed`; four
            numbers. Every number that is a choice is a setting with its `what` (k1, b, test_weight 0.5, related_ratio
            0.6, show 10, the buckets offered before an edit, the stop words). The core lost `atlas.search_by_meaning`
            (setting, type, the check's refusal); its before-edit unit finding is exported (`touchedBy`) and reused; a
            SessionStart part may now be async (a background one calls a model); an extension's command now receives its
            own flags. Switched on here (`sieve install` added its background Stop hook to `.claude/settings.json`).
            Tests: `meaning.test.ts` (24, in real git repositories with a fake cliproxy),
            atlas (1 changed), CLI (1 line). Tried on a copy of this repo's records with no descriptions yet (scratch
            `try-find.mjs`, `try-before-edit.mjs`): 155-360 ms per search; questions about guards, the read-back hold and
            skills found the matching decisions, tasks and code first; the before-edit part took 2-8 ms per edit (median
            4) and was quiet on the 43 units tried (without descriptions, a unit's words are only its name).
            First real build (2026-11-23, through the cliproxy, batch role): 931 units described, none waiting, 98
            calls (one per file), 21 minutes. Measured on the fixed question set (`tools/meaning-questions.json`, merged
            first as #435; scorer `tools/score-meaning.mjs`), deterministic grading: plain word search over the code
            right first 3/24, wrong first 21, right in the top five 11/24; the meaning extension right first 7/24, wrong
            first 17, top five 9/24. The pass rule (more right first, no more wrong first) is met, but the top five got
            worse and 7/24 is low. What the misses show (`--show`): the first result is often a small type, constant or
            CLI word whose few words all match (`SkillRow`, `COUNTED`, `USAGE`, `BUCKET_WORD`), ranked over the function
            that does the work; all seven questions about decisions and past changes missed, since the records they
            need are mostly from before the exact chain (items carry no ties yet, and most past work came as merge
            lumps); and the extension's own code now competes in the index.
            Ranking fixed (owner approved, 2026-11-23, item 1 of the follow-up; test first): a definition (a type, an
            interface, a constant: `definition_kinds`) scores `definition_weight` 0.5 of a unit that does work, chosen
            as test_weight and not tuned to the questions; and a change or an item found by the question's words now
            lists the code it links to best first for the question (then the other units, then the whole file or gone
            code), so a past change points at the code it is about rather than whatever it touched first. Re-measured
            on the same 24 questions and pass rule (`--dist` scores a worktree's build): right first 9/24 (was 7),
            wrong first 15 (was 17), right in the top five 17/24 (was 9); questions about decisions and past changes in
            the top five 5/7 (was 0/7), still none first. Still wrong first: CLI command handlers that call into the
            core (`sieve.ts::install`, `sieve.ts::test`) outrank the core function that does the work, because a
            handler's code holds the callee's name and words; the fix for that needs the calls between units, not a
            weight.
            Tried and not merged (owner approved, 2026-11-23; test first, measured on the same 24 questions against
            main's build on the same code and records: right first 9, wrong first 15, top five 17). (a) A callee that
            holds at least half the question's words its caller holds takes the caller's score and goes first
            (`call_share` 0.5, chosen before measuring): right first 7, wrong first 17, top five 17, worse. The right
            function lost to small helpers it calls (`guards::settings`, `identity::inPlace`: with two to four words
            matched, half is easy to hold), and a handler calling several core functions lifted the wrong one. (b)
            A call's name left out of the caller's words: 9, 15, 16, no better. The handlers still win on their own
            names and help text ("install", "test"), and for one question (q08) the handler doesn't call the right
            function at all. So calls between units don't fix it on this data.
            Why it missed, question by question (scratch `why-meaning.mjs`, 2026-11-23): (1) a merge recorded as one
            change, with a pull request's whole text and 13-57 units, outranked the right unit and pointed at another
            (2 misses where the right unit was first among units); (2) the question's words weren't in the right
            unit ("password or token" against "secret"; 6); (3) nearby code held more of the words without doing the
            work (handlers saying "Sieve" and "Claude Code", comments in a type; 5); (4) questions about past fixes
            use words that live in records, not code. Word counting can't tell "does the work" from "mentions the
            words", so weights couldn't fix it; but the words did find the right unit: among the first 15 units for
            21 of 24, and 30 of 30 on a second set written blind to the method (`tools/meaning-heldout.json`, 30
            questions over 27 files). The agent running `sieve find` is itself a model, so the pick needs no extra
            model call. Built (owner approved, 2026-11-23; test first): results list code first
            (`meaning.candidates` 15 units), then the changes, decisions and commits, then the rest; `sieve find`
            prints each unit with its first line, description and other names, asks the agent to pick the one that
            does the work, and puts the records under "Background" (`meaning.show` of them). Measured: right first
            11/24 (was 9), wrong first 13 (was 15), top five 16 (was 17); second set 23/30 first (as before), top
            five 29 (was 27); the right unit in the printed code for 22/24 and 30/30; a fresh agent given only those
            lists picked it first for 22/24 and 30/30 (the batch model rewriting and picking, tried in scratch, gave
            the same 22 and 30 with two extra calls per search, so it wasn't built). Its misses: q21's answer is a
            rule in `rules.json`, which search doesn't read, and q24 needs "ids" to match "id" (the stemmer leaves
            three-letter plurals) and "approved" to match "confirmed". The stemmer fault was fixed the same day (#444:
            second set right first 24/30). Description scored apart from code (owner approved, 2026-11-23, item 1;
            `meaning.fields`, BM25F with a field for name, path and description and one for code, each against its own
            average length): of the questions whose rank moved, 10 rose (q10 and q22 by four places, q05 by two) and 3
            fell (q09 from first to second, q02 by one, q24 by three) on the first set; on the second, 3 rose and none
            fell. Right first 10/24 (was 11) and 25/30 (was 24); the right unit in the printed code still 22/24 and
            30/30, so what the agent picks from is unchanged. The config searched too (owner approved, 2026-11-23,
            item 2): each rule (id, what, its checks' words), pattern, list and described setting is a result, after
            the code, carrying the code that names its compound names (a rule id like docs_current, a pattern like
            skills.commit_or_pr, a check's field like requires_skill, a setting like test_weight; plain words would tie
            half the code); `sieve find` prints them under "Config". q21's first config entry is now the docs_current
            rule with `rulecheck.ts::covered` among its code: the right unit is printed for 23/24 (was 22) and 30/30.
            Not measured: how often an agent picks through a config entry. Not done: the chain filled for past work; descriptions of units in other checkouts (git
            worktrees) than the main one; a unit new since the map last moved waits until the map gives it an id.
            The two faults the analysis left open (owner confirmed fixing them, 2026-11-24, item 2 of r-6a3b5f44).
            Measured on a frozen corpus: a checkout at 0ef1695e with a copy of the main checkout's state taken then
            (`tools/score-meaning.mjs --state` scores on such a copy: search notes each question in its state folder).
            Main's build: first set right first 9/24, wrong first 15, top five 16, the right unit among the first 15
            code units 19, in the printed code 22; second set 21/30, 9, 27, 27, 27 (below the numbers above: more code
            and records since). (a) The search's own code competed (p-dbf4bc64): this extension's source and its scorer
            hold the words every question about code shares (token, documents, commit, changes, stored), and were among
            the first 15 code units for 8 of 24 and 10 of 30 questions, above the right unit for 4 and 3. Fixed (test
            first): they rank like tests, by the pattern `meaning.own_code` and `meaning.own_weight` 0.5 (as
            test_weight; not tuned). None of them is among the first 15 now; first set 9, 15, 16, 20 (was 19; q03's right
            unit from 16th to 12th), 22; second set unchanged. (b) Questions about decisions and past changes never come
            first (p-f24d9498): their records are older than the exact chain. Tried and not merged (branch
            `sieve/meaning-history`, test first): each unit carries the words of the git commits that changed it (the
            message without trailers, and the lines the commit added to documents) as a third BM25F field, a commit's
            words counting 1/n for each of its n units, and a word held only through history counting its share in df
            (counted whole, every unit held nearly every word of a question: first set 8 right first, second 17). With
            that: first set 9, 15, top five 20, first 15 code units 22, printed 23, the decision and past-change
            questions in the top five 4/7 (was 2/7) but still none first; the second set fell to 19 right first, 11
            wrong (h06 and h16 lost to units many commits touched), top five 26. With messages only: first set 10, 14,
            17; second set 19, 11, 26. The second set gets worse either way, so it stays unmerged, as the call-based
            ranking did (d-0cd7a94a), and p-f24d9498 stays open. Found on the way: each `sieve find` here took 13-20 s
            at 0ef1695e, nearly all in `liveLinks` (a link whose change came from another checkout reads its files again
            for every ref); fixed in #505 (each change checked once, each file read once: 7.1-7.4 s to 1.1 s on main's
            records, same output). Also found by that agent: a switch to a branch that doesn't descend from the one
            before was recorded as work, and the next commit carried main's changes; fixed in #506 (any move of HEAD
            with no work committed, the files as the two HEADs have them, is no one's work; a reset too). Measured
            again 2026-11-24 on a copy of the records after #506: first set right first 8/24, top five 14, the right
            unit among the first 15 code units 20, printed 22; second set 18/30, top five 27. Decision questions 0/4
            right first (1 in the top five), past-change questions 0/3: p-f24d9498 still open. Code is listed before
            the records by design, so a recorded decision can only help through the code's own ranking.
- [x] Rules and enforcement against work called done that wasn't (owner, 2026-11-23: "there needs to be new rules and
      enforcement to prevent these failings"; confirmed read-back items 1-3). Found that day: of 329 changes since noon,
      about 250 were tied to no approved item (a change was tied only when the agent named its item before each edit,
      and it mostly didn't; faults fixed without asking had nothing to tie to), and work was reported done once its
      tests passed, without its records being checked. Built (`parts/records.ts`, test first, `records.test.ts` 14):
      1. A commit's changes with no item take what the commit names (its command or the agent's words before it): an
         approved item's number or an open commitment's id (`changes.ts::namedReasons`), kept in its line of
         links.jsonl (`tied`), given to the change by readChanges, and added to SemAtlas's links. `sieve commitment
         add "<what>"` files an open commitment for a fault found along the way.
      2. `sieve check --records [--since <time> | --pr <number>]`: of committed changes, each has a reason and, where
         SemAtlas took code ids, its links; each commit in scope has its record; nothing is left uncommitted or committed
         outside a recorded commit. Work before the rules went live (`records-baseline.json`), undos, work put back and
         worktrees thrown away are left out. On the real records: pull request #447, 28 of its 29 changes have no reason;
         the changes since noon, 241 problems. Both are the failing the rules now stop.
      3. Core rules: `reason_per_commit` stops a commit whose session changes would stay without a reason;
         `merge_when_clean` stops `gh pr merge` until the pull request's commits are clean (gh pr view for the commits,
         else the checkout's own); `done_means_checked` sends back a reply that says work is done while the session's
         records since the last clean check aren't clean, from a new foreground Stop hook (`hooks.json` "foreground",
         installed with `--foreground`; the rest of Stop stays in the background), once per reply (Claude Code's
         stop_hook_active), then reported. CLAUDE.md gains "done means checked on real use" and "no mechanism may rely
         on the agent remembering". Each rule is switched off by its id in a layer's rules.json.
      This pull request's own changes were recorded before the rules went live here, so they carry no reasons; the
      next piece of work is the live check of all three on the agent's own session.
      Live check, the same day, on the agent's own session (the report's "touched code" label was wrong for documents,
      filed as c-4f3750d9): a commit naming nothing was stopped, listing its four changes. It found two faults, filed
      as c-774902a2 and fixed test first: (1) a command that committed in a worktree and then cd'd back to the main
      checkout was recorded in the main checkout, so the commit got no record (the folder was the command's last cd;
      now it is the one in effect where git commit runs: `rulecheck.ts::commandMatch`); (2) the merge rule stopped
      `sieve commitment add "... gh pr merge ..."`, reading words in quotes as the command (quotes, heredoc and
      here-string bodies are now blanked before matching: `maskQuoted`; a heredoc commit message still names the
      reason). The commit that went unrecorded was undone before it was pushed and made again: all 14 of its changes
      took both commitments, and `sieve check --records --pr 449` was clean. The merge rule then stopped the merge
      for a third fault (filed as c-421c6e79): it read "2" from `2>&1` as the pull request's number and
      checked another project's pull request; the first argument that isn't an option, an option's value or a
      redirection is now taken (`prTarget`).
      The three left open (owner confirmed, 2026-11-23): (2) the done check fires on its own: a headless Claude Code
      session in a throwaway worktree edited a file, left it uncommitted and replied "Done"; the foreground Stop hook
      sent it back ("work left uncommitted ... docs/open-commitments.md") and the agent corrected its reply (session
      4be1b4fd, the worktree deleted). (1) `sieve tie-old` ties the untied changes of commits recorded before commits
      tied anything to what each commit's whole message names, of the read-back open in its session when it was made
      (`ties.jsonl`, how "commit message, tied later", and SemAtlas's links): on the real records 117 changes of 5
      commits, each checked against its message (#448's commit took its items 1-3 and is clean, 58 of 58); what no
      message names stays untied (173 changes today), listed by the check. Doing it found two faults, fixed test
      first: a commit carried every session change to the same files from any checkout, so main-checkout pulls were
      carried by worktree commits and tied to their reasons (c-126403c4: 42 such changes in 18 commit records, and the
      78 SemAtlas links one of those ties made, were taken out of the records once, by a script kept in the session's
      scratch with backups; a commit now carries only its own checkout's changes); and the check called pulls
      "committed outside a recorded commit" because a later merge touched the same files (c-a2de2188: a commit now has
      to hold more than half of a change's lines in its own diff; the later merge held 3 of a pull's 223).
      (3) Wrong reasons: a read-back's only item no longer ties every change made after it (it had tied unrelated work,
      such as hook code to "Create the .env for the npm token"); a change is tied when something names its item, and
      every commit names its reason (`reason_per_commit`), even with one item approved. At each commit the judge role
      checks that the named reason fits the changes (`judge-reason.md`, settings `records.check_reason`, on); a reason
      that doesn't fit stops the commit with the judge's sentence; no answer lets it through with a warning. Measured
      before it could stop anything, on this repo's real commits: 8 commits with their true reasons, the same 8 with a
      reason from unrelated work, and the real wrong tie above: 17 of 17 right, then 34 of 34 over two more runs (Sonnet
      5.5, low effort): every wrong reason caught, no right one stopped (scratch measure-reason.mjs). A before-tool part
      may now wait on a model call (the hook awaits it). Live, the same day: committing the next piece under item 2 of
      the read-back (a reason it doesn't fit) was stopped, the judge naming what the work really was; committed again
      under its commitment. That piece (c-696500ec): `sieve tie-old` also takes old silent ties to a read-back's only
      item off changes no commit carried (pulls and the like), from the record (`ties.jsonl`, how "untied: ...") and
      from SemAtlas's links; a pull of #430 had been shown as the "Redesign the app" item behind unrelated code.
- [x] Approving the work isn't approving its content, and the agent can't put words in the owner's mouth (owner
      confirmed, 2026-11-25, items 1 and 2: `r-f4d1eec9`, `r-b1eb37b6`). Found live: the visual atlas design (#527) was
      written under "write the design" and never had its content read back, and the agent told the owner they had
      asked for it to stay unmerged until they'd read it, which they never said.
      1. `content_readback` (`parts/content.ts`, `judge-content.md`): work done under an item or commitment that
         approves writing a design, plan, proposal, research and the like (pattern `content.writes_proposal`) is open
         until a read-back confirmed after its last change, naming its file or pull request, sets out its main choices
         (the judge: CONTENT, not WORK). The end of a turn that wrote it is sent back once per version to put its
         content to the owner; `gh pr merge` of a pull request carrying it is stopped. No model, no pass. Live, 3 runs
         each: #527 and #524 open (#524's only read-back settled one point), #525 clean; the nine-item design
         read-back judged CONTENT 3 of 3. Its first live Stop (c-3319ff91) sent back two days of this session's work,
         including a guard's test ("run ... brief") and the code of this very rule (its item talks about designs). Fixed
         test first: only the turn's own changes are sent back at Stop (the rest waits for the merge check), "run" left
         the pattern, and the judge decides whether a matched item asks for such a document (`judge-proposal-item.md`:
         27 of 27 over 3 runs on the real items and new wordings). Replayed on the session's real records: the turn goes
         through, and only the research (#524) and the visual design (#527) stay unreviewed.
      2. `no_false_attribution` (`parts/attributed.ts`, `judge-attribution.md`): a reply's sentences saying the owner
         said, asked, wanted, decided or approved something (pattern `attributed.claim`) are checked by the judge
         against the owner's own messages in the session, with confirmed read-backs shown as the agent's wording; one
         they don't support sends the turn back, once per sentence. Live, 3 runs each: the real false claim caught 3 of
         3, another false claim 3 of 3, a true approval passed 3 of 3. Items filed from a confirmation carry `wording:
         "agent"` and the brief lists them as "approved by the owner in a read-back; the wording is the agent's", with
         the owner's own words beside each.
- [x] The visual add-on (owner, 2026-11-25/26: design accepted `r-fb1802f6`, ordered built with no further read-backs
      `r-c49587e2`, c-38842f78): built in six parts (#532, #537, #538, #541, #539, #542), with the five core changes
      (#535), experiments V0 to V10 run and written up in `docs/design/visual-atlas.md` §9. Automatic capture went on here after V10 passed.
      Faults found building it were fixed along the way (#540, #544, #546, #547). Not built: other kinds of capture
      (§10: Blender renders, animation, games), in scope, not first.
- [x] The nine confirmation issues (#551 to #559; owner's order r-92ba77ca item 1: each test first, in its own pull
      request, merged when clean, no further read-backs): a clear order is acted on straight away (#560); the hold
      measures commands it can't tell instead of holding them (#561); the owner's real messages are the read-back
      judge's regression set (#563); a deferred question stays deferred (#565); a yes with nothing left to confirm is
      acted on as an order (#566); a reply asking for approval of what needs a read-back, with none in it, is sent back
      (`readback_same_reply`, #567), and a read-back buried under later text is shown again (#568); a waiting
      read-back holds only its own work (#569); one record of the owner's approvals, where an order to merge or build
      written work accepts its content (#570).
- [x] Faults found after them, each fixed test first in its own pull request: T3's restart notices aren't the owner's
      messages (#571); the commit check shows the judge the whole confirmed read-back an item comes from (#572); a
      command naming a path in another checkout is recorded there (#573); the fix-faults rule is enforced: an open
      fault the agent filed or recorded in the session sends the turn back (#574); `sieve commitment done` checks that
      the work named does the commitment (#575); an item number the latest read-back leaves open names nothing (#576);
      "you decided X" is supported by an item of a read-back the owner confirmed (#577).
- [x] Package and publish on npm (owner approved, 2026-11-21). Published 2026-11-21: sieve-core, sieve-app and
      sieve-core-cli 0.1.0, UNLICENSED: the owner chose no licence (2026-11-22) (npm answered 202 Accepted; it showed a
      placeholder "0.0.0-stage" while processing). npm refused `sieve-cli` as too close to `sirv-cli`, so the CLI is
      `sieve-core-cli` (the command is still `sieve`). A fresh project installed from the registry ran `sieve install`,
      `check` and `test`. 0.1.1 published 2026-11-22 (owner approved; #403), carrying #396 to #401 and the README
      naming `sieve-core-cli`. The first token had stopped working (npm: 401), so the owner gave a new one through the
      secure prompt. Installed from the registry into fresh projects on Windows and in a Linux container: `npx sieve
      install`, `check` and `test` all run (on 0.1.0 they did nothing on Linux). 0.2.0 published 2026-11-25
      (owner approved, d-d417fbe5) and 0.2.1 the same day (d-d30dcd20). 0.3.0 published 2026-11-26 (owner
      confirmed, r-4a9137a3; #579), carrying the visual add-on and #560 to #578; the registry listed it about five
      minutes after npm accepted it. Installed from the registry into fresh projects on Windows and on the Ubuntu PC
      (WSL hung that day, so Linux was checked there): `sieve install`, `check`, `test` and `extensions` (visual
      listed) all run.

## Open questions for the owner (one at a time)

- ~~When more than one approved item is open, may the agent be required to say which item each change is for?~~ Yes
  (decided by the agent, owner: "do them all", 2026-11-21): a confirmed read-back approving several items tells the
  agent to say which item each change is for, and the on-stop check reports changes whose report names none, unless
  the change record already ties each change of the turn to an item or a commitment (as it happened, or by the commit
  that carried it; a file added and removed again in the turn isn't counted; p-42365b12, 2026-11-26).
- ~~Do core rules apply by default in a repo whose CLAUDE.md doesn't state them?~~ Yes (owner, 2026-11-21).
- ~~In `sieve setup`: which subscriptions are behind the cliproxy.~~ Not asked (owner, 2026-11-21): the cliproxy's
  management interface says which models are on a subscription or API and which are available; plans and tiers
  don't matter. There is one cliproxy, on Windows; the Ubuntu PC reaches it through an SSH tunnel (18317 to 8317,
  the Windows task "CLIProxyAPI Ubuntu Tunnel"). (Effort levels come from the cliproxy too. Roles chosen by the
  owner, 2026-11-21: judge Sonnet 5.5 low; default and batch Sonnet 5.5 medium;
  summarise Sonnet 5.5 low; each falling back to Opus 5.5 then GPT-6.1 Sol, except the judge, which falls back to
  Opus 5.5 then GPT-6 Luna; and a `review` role for code reviews, GPT-6.2 Sol high, falling back to Opus 5.5 high then
  Sonnet 5.5 high.)

- ~~Should SemAtlas be kept as a separate component, or left inside the core?~~ Inside the core (owner, 2026-11-23,
  d-2aab4ebc): "left inside but it needs to be scalable, and able to be corrected with a clear seperation of concerns.
  schema'd, structured and easily evaluated". Read back and confirmed as: one job (code identity) behind one
  interface; a versioned schema for everything it stores, checked on read and write; corrections recorded with who
  and why, respected by later answers; one command scoring it on a labelled case set, run with the tests; no caps,
  measured on a large repo. It replaces the plan to move SemAtlas out as an extension (`docs/design/core-config.md`,
  rewritten when the fixes are made).
- ~~Where does each other group of faults below get fixed: the core, SemAtlas, an extension, or a combination?~~ As
  suggested (owner confirmed the fix plan, 2026-11-23); see the audit below.
- ~~Should a reader's answers be checked for variance across runs (S59)?~~ Yes, as part of fixing every fault (owner,
  2026-11-24): each piece is read twice by default (#470).
- [x] The tie-break reading on disputed items (owner confirmed, 2026-11-24, read-back item 2, `r-a655753a`; it refines
      #470 without replacing it; `docs/design/buckets.md`, "The tie-break reading on disputed items"). When the two
      readings disagree, one more reading (the batch role) is asked about just the disputed items and status changes;
      what more than half of the votes give decides (two of three): filed or left out, the change made or not. What is
      still split stays filed, marked unsure, shown in the app and left out of the brief (and of compaction repair).
      No disagreement, no extra call. Settings `reading.tiebreak` (true). Logged in `reading.jsonl` (`tiebreak`),
      counted by `sieve check`. Tests: `reading.test.ts` (12 new: agreement with no call, a two-of-three file and leave
      out, a status, votes compared as filed, a still-split item out of the brief, status changes made and not made, a failing tie-break, a
      refused answer, switched off, the check's count), `api.test.ts` (the app keeps an unsure item); the S59 fault
      test's brief line changed with the owner's decision. Measured on #470's 8 real turns: before, 15 of 25 items
      disputed, all filed unsure in the brief; after, 24 of 31 disputed, 18 settled by the third reading (11 filed, 7
      left out), 6 still split; 22 calls against 16; 133 s against 94 s. Found while measuring and fixed, test first:
      shown the readings' answers, the third reading agreed with them (21 of 22 filed; 12 of 21 without them; a blind
      majority of three readings, 7 of 22), so it is no longer shown them; and votes are compared as the item would be
      filed (an agent's fact with no tool result is an assumption either way).
      Not done: whether the third reading's choices are right is not scored against labels (no labelled set of real
      disputed items exists yet); items marked unsure before this are out of the brief too, without a tie-break.
- [x] The tie-break joins the same thing in other words (found on the first live tie-break, 2026-11-24, fixed without
      asking under d-491c8f28). Each reading filed one fact from a different line of the agent's report; their words
      didn't overlap, so they stayed two disputed items, and the tie-break reading filed both: the fact was filed
      twice. The tie-break reading now names disputed items that are the same thing (`same`); one from another reading,
      in the same bucket, is joined before the vote. Tests: `reading.test.ts` (2 new: a join; joins within one reading
      or across buckets not made). Replayed on that pass with the real model: second copy filed 2 of 3 runs before, 0
      of 5 after (joined 5 of 5). Not handled: the same thing filed in two buckets.
- [x] The tie-break joins the same thing filed in two buckets (found on the next live pass, 2026-11-24: two things
      one reading filed as facts and the other as problems were filed in both). A join is made whatever the buckets;
      each vote is a bucket and a status, two of three decide both, and the item is filed once. Tests: `reading.test.ts`
      (2 new, 1 changed: a cross-bucket join filed in the first bucket, and in the other when the tie-break reading
      files only that one; joins within one reading still not made). Replayed on both live passes, 5 runs each, with
      the real model: filed twice in 2 of 10 runs before, none after.
- [x] A resumed session reuses its compaction's comparison (found by the audit of 2026-11-24): PostCompact hashed the
      summary it is given and a resume the transcript's copy, which carries Claude Code's framing, so they never
      matched and each resume compared again (27 s at 03:38:05, 33 s at 14:12:44). The comparison counts as that
      summary's when the summary came after the last PreCompact and the comparison too (`repair.ts`, onStart). Tests:
      `repair.test.ts` (2 new: a framed summary not compared again, twice; a later compaction's summary still is).
      Checked on this session's real record: summary 14:14:00.663 after PreCompact 14:12:45, comparison 14:14:01.

## Faults the old system hit: the audit (2026-11-23)

This section used to list seven faults from the reference's recheck "to become test examples here"; they never did,
and the reference's faults recurred. The owner confirmed an audit: every fault recorded in the reference becomes a test
against Sieve as it is now, before anything new is built, with nothing fixed in the same step. Done:

- [x] Three readers extracted every recorded fault from the reference (`stages/link-plan.md`; the rechecks, gap notes,
      read-back, SemAtlas outbox and status records; the stage records, CLAUDE.md, SCHEMA.md, the experiments and the
      old tests): 306 faults, L, B and S ids.
- [x] Four agents wrote one test per fault in `packages/core/test/reference-faults/` (218 tests, through Sieve's real
      functions and hook entry, each naming its ids) and ran the model judgements live through Sieve's own judge and
      reading pass, three runs per case. A test marked `it.fails` is a fault Sieve still has: each was also run
      unmarked to show it fails on its own assertion, not on its setup. The whole suite runs: 980 tests.
- [x] Result, in `docs/reference-faults.md`, every fault under one of eleven shared causes with its evidence: of 310
      rows, **119 present and 12 needing a part Sieve doesn't have**, 142 absent, 30 faults of the reference's way of
      working, 7 not applicable. Seven more faults were found live while the audit ran (listed there under their
      groups), among them the done check reading descriptions and proposals as claims of done (three times), and the
      hold and the done check locking each other.
- [x] The owner decided where each group is fixed and confirmed the fix plan (2026-11-23, read-back items 1-5): the
      homes as suggested, one claim reader shared by the core and the evidence extension, three waves, the model judge
      on by default wherever a model is available (patterns as the announced fallback), a known-faults gate, and build
      it now.
- [x] Every group fixed at its cause (#454-#466), each fault's `it.fails` taken off with tests on other wordings and
      cases, each checked on this repo's real records before merging; the table is in `docs/reference-faults.md`
      ("Where the fixes stand"). The last two, S73 and S59, fixed in #470: no marks are left. The suite: 1350 tests;
      the records since the rules went live: 1152 changes, all with a reason.
- [x] The known-faults gate (item 4, #468): `sieve check` reports the fault tests still marked (here: none since #470), and a
      reply saying the whole system works or all its faults are fixed is sent back while any remain (rule
      `known_faults`; the claim reader's kind "whole": live judge 48 of 48 on its examples).
