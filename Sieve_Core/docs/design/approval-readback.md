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
   something the agent offered and changes nothing needs no read-back, and insisting on a waiting read-back confirms
   it; and once the owner has confirmed a read-back in the session, a go-ahead on work the agent reports already
   confirmed ("say build it when you want it made", then "build it") confirms too, with no fresh read-back; see
   `judge.md`.) **Since 2026-11-22 (owner: "why cant the readback be part of the initial response"), the read-back
   comes first:** at the start of every session Sieve tells the agent to write any proposal or request for approval
   as a finished read-back in that same reply (`instructions/readback-upfront.md`), including the doing itself, so
   the owner's plain yes confirms it in one round. An answer that changes, adds to or only partly approves it is still
   read back after it, as above.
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
  and commits are tied to the approved items (`changes.jsonl`, `links.jsonl`). Linking them to entries in the
  Questions and Decisions buckets is not built.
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

Not yet: Sieve's own lookup of what a decision replaces (the agent uses what is in its context); linking confirmed
answers to decision records.
