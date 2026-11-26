# The read-back's judge (owner, 2026-11-21)

The owner found the patterns too rigid ("there has to be a better way than regex word matching"). A model now reads
whether the owner's message **confirms** a read-back, **answers** or approves something, only asks a **question**, or
does none of these (**other**). The read-back acts on that the same way it acts on the patterns' reading
(`patternDecision` in `packages/core/src/parts/readback.ts`).

- **Runs on the owner's subscriptions:** through the cliproxy on the machine itself, never a provider key. The model,
  effort, time limit and fallbacks are the `judge` role in `systems.json`; the instructions are
  `config/instructions/judge-readback.md`.
- **No silent fallback:** each failed model is announced (switching to the next), and when every one fails the
  patterns decide and that is announced too. The owner sees it as a system message, the agent is told to pass it on in
  one line, and it is recorded in `.sieve/state/models.jsonl`. A judge with no model chosen is announced once per
  session.
- **Within the hook's limit:** no model is tried past the hook's time limit less 0.5 s (writing the answer was
  measured at 66–82 ms).
- **Switched on by `settings.readback.judge`**, on in the core since 2026-11-23 (owner, read-back item 3: on wherever
  a model is available, the patterns as the last fallback, announced when used). Until a model is chosen for the
  `judge` role, the patterns decide and that is announced once per session; a layer can switch the judge off.
- **Plain instructions and insistence (2026-11-22, #406):** a plain instruction that takes up something the agent
  offered and changes nothing (start, open, show, run, check) is `other`, so it needs no read-back; anything that
  changes files, commits, publishes, deletes or sends, or adds conditions, is still `answer`. Insisting on a waiting
  read-back ("just do it", "why are you asking again?") is `confirm`. Since 2026-11-24, putting off one thing the
  agent reported or offered ("defer npm for now"), when the last reply isn't a read-back and nothing else is asked
  for, is `other` too; putting off an item of a waiting read-back is still `answer`. These cases are in
  `readback-cases.json` under `judge`; they are scored against the model only, since the patterns aren't held to them
  (`tools/score-judge-cases.mjs`: live, 105 of 105 over three runs; unseen wordings 27 of 27, against 12 of 27 before).
- **A clear order (owner, 2026-11-26, r-92ba77ca, #551):** `order`, a sixth word. A clear, complete order to change
  files, commit, merge or build is acted on with no read-back and filed as the owner's commitment; deleting something
  unnamed, publishing, rewriting history, overruling a decision, or a choice left in doubt stays `answer`. Cases:
  `orders` and `not_orders` in `readback-cases.json`. Live, `claude-sonnet-5-5` low, three runs: 154 of 156, every
  order and non-order right; the one case it split on, "start it, but on port 8000 and add a password", stays a
  read-back case (2 of 6 runs read it as an order).
- **Scored on the owner's real messages (#559, 2026-11-26):** `packages/core/test/owner-messages.json` holds every
  owner message of sessions 5b522841 and c81deee5 (256), each with the end of the reply before it, secrets redacted,
  and the outcome it should have under the owner's rule, labelled by a reader independent of these instructions.
  `tools/score-owner-messages.mjs` counts two errors apart: an extra round (a read-back asked where none should be)
  and a missed read-back. The replay has no session state (what was confirmed earlier), so cases that rely on it
  count against the judge. Baseline after #560, `claude-sonnet-5-5` low, one run: 25 extra rounds, 6 missed, 225
  right. After #552 (a yes the judge reads as confirming, with no read-back in the reply to confirm, is a clear order;
  the instructions take "agreed" to a specific offer, an answer that says what to do instead, and a correction of a
  fact as orders or other), two runs: 24 extra rounds and 13 missed in 512 (12 and 6.5 a run; 5b522841 11 and 9 of
  178, c81deee5 13 and 4 of 334), and the judge cases 104 of 104 over two runs. Every change to the judge, the hold
  or a gate is scored on it; the scorer lists each session apart. `sieve check` also shows, for the latest
  session, after how many owner messages a read-back was asked for and how many clear orders went straight through.
- **A go-ahead on confirmed work (2026-11-22):** the judge's input also says whether the owner confirmed a read-back
  earlier in the session. When it did, and the agent's last reply says the work is already confirmed and only waits
  for the word to start, the owner's go-ahead (plain or impatient, changing nothing) is `confirm`, and Sieve tells
  the agent to do the work with no fresh read-back. A proposal still open is never this. The code takes that
  `confirm` without a read-back in the last reply only from the judge and only while a confirmed read-back is open.
  Cases: `go_ahead_confirms` and `go_ahead_not_confirms` in `readback-cases.json`. Since 2026-11-23 a message that only
  says to resume or carry on ("continue", `readback.resume`) is taken as that go-ahead whatever the judge says, when a
  confirmed read-back is open and no new read-back is shown (found live: after an interrupt, the judge read "continue"
  as an answer to "restart them, or hold?").

## How the model was chosen

`tools/score-judge.mjs` runs candidates over the 51 labelled cases in `packages/core/test/readback-cases.json` plus 9
from this project's own sessions (60 in all). The instructions' examples were reworded so none repeats a case.

| Model, effort | Right (of 60) | Median | Slowest 10% |
|---|---|---|---|
| Patterns | 59 (misses "1 yes 2 yes") | – | – |
| Claude Sonnet 5.5, low | 59, 59 (two runs; misses "only 2?") | 0.7 s | 0.8–1.0 s |
| Claude Opus 5.5, low | 58 | 0.8 s | 1.0 s |
| GPT-6 Luna, low | 58 | 1.2 s | 1.5 s |
| Claude Haiku 5.5, low | 53 | 0.8 s | 1.1 s |

The patterns score high on cases written for them. On 120 real past owner messages the patterns had never been
tuned to (`tools/sample-judge.mjs`; 60 where the patterns fire, 60 where they don't), Sonnet 5.5 differed from the
patterns on 33. Read by hand: the judge was right on most of them, quiet on questions, notifications and fresh
instructions the patterns read back, and catching answers the patterns missed ("10" and "title" picked from a list,
"i meant no dont apply for that type of job", corrections). About 4 were arguable either way.

Deepinfra's model (deepseek) failed every call: its account has no balance, so it isn't on a subscription.

## Effort levels

The cliproxy refuses an effort level it doesn't know by listing the valid ones, without calling the provider.
`sieve setup` asks it for every model this way and records the levels (`efforts_from: "cliproxy"`); the families in
`known_efforts` are used only for models it can't state.
