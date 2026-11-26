> Carried over from the reference repository `memory-like-a-sieve` (`stages/approval-readback.md`, tag `reference-2026-11-20`, commit 6ce9ee6). A written design only: no code came with it. Where it describes "today" or the old code, that is the old system.

# Approval read-back (owner's design, 2026-11-20)

## The problem (owner's words, paraphrased)

The owner has often approved something higher up the chat without seeing a question further down. Sieve then tied the
approval to the later question, not the one the owner actually read. Sieve's current way of linking questions to
decisions guesses afterwards, from the conversation, what a "yes" covered. In the core re-check (core-recheck.md,
fault 7), "Now implement it" was read as approving a choice the owner had left to the agent.

## The owner's decisions

1. **After every approval or answer, the agent reads back what it takes the owner to be approving.** It lists each
   question with the answer it will act on, and asks the owner to confirm before acting. This happens every time, not
   only when a "yes" is vague or covers several questions. (Since 2026-11-22: a plain instruction that takes up
   something the agent offered and changes nothing needs no read-back, nor (since 2026-11-24) putting off something
   the agent reported or offered when no read-back waits, and insisting on a waiting read-back confirms
   it; and once the owner has confirmed a read-back in the session, a go-ahead on work the agent reports already
   confirmed ("say build it when you want it made", then "build it") confirms too, with no fresh read-back; see
   `judge.md`.) **Since 2026-11-22 (owner: "why cant the readback be part of the initial response"), the read-back
   comes first:** at the start of every session Sieve tells the agent to write any proposal or request for approval
   as a finished read-back in that same reply (`instructions/readback-upfront.md`), including the doing itself, so
   the owner's plain yes confirms it in one round. Since 2026-11-26 (#553) that isn't left to the agent remembering:
   at Stop (the foreground hook), a reply that waits for the owner with no read-back goes to the judge
   (`instructions/judge-upfront.md`, rule `readback_same_reply`); when it asks the owner to approve what still needs a
   read-back under their rule (deleting, publishing, rewriting history, overruling a decision, a choice left open), the
   turn is sent back once to write it. A plain offer a yes would order clearly needs none. Live, `claude-sonnet-5-5`
   low, three runs on `tools/upfront-cases.json`: 36/36 tuned, 24/24 held out. A read-back buried under later text in
   the same turn (#557: other Stop send-backs made the agent write on after it; the owner couldn't find it, and their
   yes was judged against a last reply without it) sends the turn back once to show it again, whole, last; on this
   repo's two longest sessions that is 4 of 236 spans between owner messages, each one a real buried read-back. The
   claim reader also keeps a read-back's later items, apart by blank lines, as read-back lines, never claims of work
   done. An answer that changes, adds to or only partly approves it is still
   read back after it, as above. When the owner only asks about it first ("wwud", "why item 2?") and the agent's
   answer doesn't repeat it, the judge is shown that read-back too (still unconfirmed, the owner's messages since it
   judged only questions, asides, or about something else), so a yes to it as it stands confirms it (found live,
   2026-11-25: "yes to all 3" was read back again; and "accept all", after a message meant for another chat and an
   instruction to fix two faults, was taken as a go-ahead on older work and the read-back never recorded); a yes after a reply that proposes or asks something new is still an answer. The patterns, the last
   fallback, judge against the last reply alone. After a read-back, a message the judge reads as about something else
   (a message meant for another chat, thanks, pasted output) holds changes as an answer would, but the agent is told it
   doesn't answer the read-back, which still waits, rather than to read it back as the owner's answer (found live,
   2026-11-25). Putting off or parking all or part of a read-back, approving nothing else, is set aside: no read-back,
   nothing held, nothing approved; and a complaint about being asked again that changes nothing ("this has to stop, we
   can't keep going like this") confirms, while one about what was proposed is an answer (owner, 2026-11-26, r-43b46971).
   **Since 2026-11-26 (owner, r-92ba77ca, #551), a clear order is acted on straight away.** The judge's `order`: the
   owner orders work that changes files, commits, merges or builds, and what to do is clear and complete from their
   words and the agent's last reply (a plain instruction, a yes to a specific offer or question, a yes to every one of
   several options, clear conditions, a clear change to a read-back). Nothing is held, no read-back is asked for, and
   Sieve files the order as the owner's open commitment (`c-` id, with the end of the reply it answers) for the work's
   commits to name. An order that deletes something unnamed, publishes, rewrites history or overrules a decision, or
   leaves a choice in doubt, is still an answer and read back. A read-back already waiting stays held. Only the judge
   gives `order`; the patterns, the last fallback, still read every answer back. Found by the confirmations audit: 34
   of 68 read-backs asked for followed a reply with no read-back, the owner's own orders.
2. **A partial answer stays partial.** "No, I meant only questions 3 and 2" approves those two. The rest stay open
   and still need a decision.
3. **Each confirmed question is linked directly to its decision,** with who decided and the owner's exact words.
4. **When the owner hands a choice to the agent** ("you decide for me", or a workflow such as the owner's WWUD skill),
   the decision is marked as made by the agent, citing the owner's words or the workflow that allowed it.

5. **Impact in the read-back (owner, 2026-11-20; on by default, can be switched off):** under each question,
   "approving this will do the following": what it changes, and anything already on record it would replace or
   override (an earlier decision, a rule, an open task). The owner: showing what a decision replaces, beside what the
   change would do, helps them judge whether it is the right decision.

## Where it sits in the core

- **The session's `readback.json`** holds the waiting read-back and each confirmed one with the owner's yes; changes
  and commits are tied to the approved items (`changes.jsonl`, `links.jsonl`). Items the reading pass files in the
  buckets link to the approved read-back items they carry out (`readback_items`, `buckets.md`). Each confirmed item
  becomes the owner's decision (decision 3 above): the reading pass shows the items beside the owner's yes, and files
  any that no decision carries as the owner's decision in the item's words (2026-11-24; `buckets.md`). The owner's
  yes approves the item; the wording stays the agent's: such items carry `wording: "agent"` and the brief lists them
  as approved in a read-back, with the owner's own words beside each (2026-11-25). A reply saying the owner said or
  asked something their own messages don't say is sent back (`no_false_attribution`, `core-config.md`).
- **Approving the work isn't approving its content (2026-11-25):** an item that approves writing a design, plan,
  proposal or research approves the writing only. What the work proposes comes back as its own read-back before it is
  merged or acted on (`content_readback`, `core-config.md`). The owner's clear order to merge or build it, given after
  its last change, accepts it too (#554): one yes per piece of work.
- **Before execution (UserPromptSubmit):** after the owner answers, the agent is told to read back what is being
  approved, before it acts.
- **On stop (Stop):** a check that the agent didn't act on a question the owner never confirmed.
- This replaces guessing who approved what afterwards (core-recheck.md fault 7).

## Status

(Old system: a first version was built in CAUSE, `cause.py`, with switches `SIEVE_READBACK` and
`SIEVE_READBACK_IMPACT`.)

**Built in Sieve Core (2026-11-20 on), test first, switched on in this repository:** `packages/core/src/parts/readback.ts`.
When the owner's message answers or approves something the agent asked, the agent is told to read back (questions,
answers, "still open", "decided by me, because you said", and "Approving this will:"), and changes are held until a
plain yes to the read-back; commands that only read, in Bash or PowerShell, still run. A correction asks for it again;
the confirmed read-back and the owner's yes are kept. Whether a message answers is read by a model (`judge.md`), with
the patterns as the last resort. Switches: `settings.readback.enabled`, `impact` and `judge`. The on-stop check
(`parts/stopcheck.ts`) reports changes made while a read-back waited, and asks the agent to name which approved item
each change was for when several were approved. Since 2026-11-23 that is enforced at the commit: a commit whose changes
have no item is stopped until it names one (or an open commitment), and what it names ties them (`reason_per_commit`,
`parts/records.ts`). Checked live in this repository's own sessions. Only the owner's own words are judged
(2026-11-23, `src/author.ts`): a message another agent or session relayed in (Claude Code's notices and peer messages,
T3's "From <name>: …" and delegate results, `readback.not_owner`), or text the owner only pasted, asks for no
read-back, confirms none and ends none, so a relayed "yes" can't approve anything.

**How long an approval lasts (owner, 2026-11-23).** A confirmed read-back's items stay approved until a later
confirmed read-back replaces it (it says it replaces it, `readback.replaces`, or repeats all its items), or the owner
withdraws it ("scrap the plan") or some of its items ("drop item 2", `readback.owner_withdraws`). A question, thanks or
any other owner message ends nothing (until then, any message that wasn't a yes ended it: a question after a five-item
plan made every later commit naming "item 5" unreasoned). Several confirmed read-backs can be open at once. A commit or
change naming "item N" takes the latest open read-back that has an item N, and the record says so when more than one
has; an item's lasting id (`r-` and 8 hex digits, given to the agent when a new read-back shares numbers with an open
one) names exactly one. A new request from the owner is recorded: after it, the agent's words tie a change only to
items confirmed since, and an earlier item is tied by a commit naming it (the reference's L38). Whether an item is done
is not tracked: it stays approved until replaced or withdrawn. Records from before this carry an `ended` with no
`ended_why`; such a read-back is open.

- **An item taken back (2026-11-24, the reference's Appendix B, supersession):** a newly confirmed item worded as
  taking something back (drops, undoes, reverts, replaces it: `readback.item_reverses`) that names an earlier approved
  item (at least two of its content words, and at least half of them) marks that item replaced by it: no longer
  approved, and where its code is, the before-edit context shows it as history naming the item that replaced it. The
  reading pass can do the same from the owner's own words ("forget the cache after all": the approved item updated
  "dropped" or "replaced"). Each item's status is kept in the read-back record (`readback.itemStatuses`: approved,
  dropped or replaced), so no reading pass is needed for it.
- **A decision carried out under a later go-ahead (the reference's L60):** a confirmed item that says it carries out an
  earlier decision ("with backoff as you decided", "as agreed": `readback.refers_back`) is tied to the current decision
  on record sharing the most content words with it (two at least), so the decision reaches the code the item's work
  builds. The reading pass is shown the session's approved items with their ids and ties the items it files, or ones
  already on record, to the item they carry out (`carries`).
- **A step of an item:** an item that says it is a step or part of another item of the same read-back ("(a step of
  item 1)", "part of 2", `readback.item_parent`) brings that item with it: a change or commit for the step is tied to
  both.
- **A go-ahead to resume:** with a confirmed read-back open and no new read-back shown, a message that only says to
  carry on ("continue", "keep going", "resume", `readback.resume`) goes straight through, whatever the judge or the
  patterns read it as (found live, 2026-11-23: after an interrupt, "continue" was held for a second confirm). It
  approves nothing new.
- **An owner's statement that prompts work** ("the keys are now in my .env", `readback.owner_reports`) is read back like
  an answer, so the work after it is tied to the read-back's items (the reference's L41 and S132).
- **The hold measures what it can't tell (#555, 2026-11-26):** with the change record on, a shell command that is
  neither on the read-only list nor known to write, publish or push (a script, `node -e`, `ssh` running one, a
  PowerShell loop calling a program) is let through while a read-back waits; the change record, which snapshots every
  call, measures it, and whatever it changed in the project is put back from the snapshot, the record noting it and
  the agent told. Known writers stay held up front: redirection into a file, git and gh writes, `rm`, `mv`, `cp`,
  `sed -i`, package managers (`npm`, `npx` outside test runs), `curl` sending data or writing a file, and PowerShell
  verbs that write or start things (`Set-`, `Remove-`, `Out-File`, ...). Found by the confirmations audit: 19 of 23
  holds stopped commands that only read. The end-of-turn report of changes made while a read-back waited reads the
  change record, so a let-through read is no longer named as a change.
- **What the hold lets through:** work the owner already confirmed: a call whose description names the lasting id
  (`r-…`) of an item of a confirmed read-back that still stands, when the waiting answer doesn't name that item (owner,
  2026-11-26, r-43b46971: while "524 confirmed parked" waited, merging the visual build's confirmed pull requests was
  held too); and, since #556, with no id named: a call the hold would stop goes to the judge (`judge-hold.md`,
  `holdscope.ts`) with the waiting answer, the reply it answers, and the earlier approved work (open items of
  confirmed read-backs and open commitments, by id); "EARLIER <id>" for an id on that list lets it through and is
  recorded in `hold-scope.jsonl`; anything else, the judge off, or no model, and it waits. Live, `claude-sonnet-5-5`
  low, three runs on `tools/hold-scope-cases.json`: 24/24 tuned, 9/12 held out, the three misses one case held
  (the cautious way: a placeholder edit that shows no tie to the work); `git fetch`; commands that only read, also inside a loop or a condition, through `awk` that only
  prints, and with input read from a file; and test runs (`test_runs` in `readback.read_only`), until a run since the
  read-back began is on record as having changed files. Test runs still count as changes for the change record. A
  command substitution (`$(...)`, backticks) or process substitution (`<(...)`, `>(...)`) is checked as a command of
  its own, so `f=$(ls -t | head -1); wc -l $f` passes and `echo $(rm -rf x)` is held (found live, 2026-11-24: any
  substitution was held).
- **Sub-agents:** a sub-agent already at work before the read-back began (Sieve notes when each is first seen, in the
  session's `agents-seen.json`) carries earlier work and isn't held; one first seen after it is, and it is told that
  the change waits for the owner's yes in the main conversation, which it can't give, and to say so in its report
  (found live, 2026-11-24: a sub-agent building confirmed work was held and told to write a read-back).
- **The log:** each owner message's decision is kept in the session's `judged.jsonl`: what decided it (the judge or
  the patterns), its category, whether a read-back then waits, and the start of what the agent was told.
- **The pattern fallback** reads "ok, add retries to fetch()" as no yes to a read-back about something else (a yes is
  plain only when what follows carries it on or is about the read-back's items: `readback.yes_continues`), an opening
  "ok" or "thanks" before a question as a question (`readback.owner_ack`), and "ok back to work" as approving nothing.

Not yet: Sieve's own lookup of what a decision replaces (the agent uses what is in its context). Linking confirmed
answers to decision records is done by the reading pass (above, and `buckets.md`).
