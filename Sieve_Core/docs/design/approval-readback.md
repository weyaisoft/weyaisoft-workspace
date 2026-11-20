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
   only when a "yes" is vague or covers several questions.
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

- **Questions and Decisions buckets** hold the questions, the decisions and the links between them.
- **Before execution (UserPromptSubmit):** after the owner answers, the agent is told to read back what is being
  approved, before it acts.
- **On stop (Stop):** a check that the agent didn't act on a question the owner never confirmed.
- This replaces guessing who approved what afterwards (core-recheck.md fault 7).

## Status

**First version built (2026-11-20), in CAUSE (`cause.py`), test first; offline suite 38 of 38.** When the owner's
message answers or approves something the agent asked, the agent is told to read back (questions, answers, "still
open", "decided by me, because you said", and "Approving this will:"), and file changes are denied until a plain yes
to the read-back; a correction asks for it again; the confirmed read-back and the owner's yes are kept. Switches:
`SIEVE_READBACK`, `SIEVE_READBACK_IMPACT` (to move into the core's rules file).

Not yet: Sieve's own lookup of what a decision replaces (the agent uses what is in its context); linking confirmed
answers to decision records; the on-stop check; a live run. The scripted live tests answer "yes" and carry on, so
they need a confirmation step.
