# 2. PStack, tstack and Bend 2, from their own sources (R1)

Read 2026-11-25 by a research sub-agent (reading only: repos shallow-cloned as data, nothing installed or run), then
three load-bearing claims re-checked against the sources by hand (marked **re-checked**). Labels: **[source]** shown in
the project's files at the commit below; **[author]** the author's own claim; **[3p]** a third party's report, not
reproduced; **[ours]** a check or inference made in this research.

| Project | Read at | Licence | How the owner treats it |
|---|---|---|---|
| PStack | `cursor/plugins` `41e400932eca14f289e7db717a70455256b6d388` (2026-11-24), plugin 0.15.48, folder `pstack/` | MIT | candidate tool |
| tstack | `t3dotgg/tstack` `11e37a74d0a6868c121cd0910ab2b3bd9873b92a` (2026-11-11) | MIT | candidate tool |
| Bend 2 | `bendlang/bend` `6180be5b21c4af6895395b27ad3cde026909364e` (2026-11-24) | Apache-2.0 | reference for ideas only |
| roundup PR #634 (proofs with Bend) | `roundup-app/roundup`, PR merged 2026-10-10, `proofs/` at main 2026-11-25 | — | reference |

## 2.1 What each one is

**PStack** [source]: prompt content plus a few helper scripts; **no hooks, settings or MCP server**, so nothing in it
enforces anything: every rule is an instruction to the model. 59 skills (24 principles, 35 workflows; the brief's "21
principles" comes from write-ups of an older release), 22 playbooks, 2 subagents (`poteto-agent`, `comment-sicko`).
Entry point `/pstack:poteto-mode`: matches the task to a playbook and copies its steps into the todo list. Installed in
Claude Code as a plugin (`/plugin marketplace add cursor/plugins`, `/plugin install pstack@cursor-plugins`).

**tstack** [source]: nine skills and one Python script; no hooks or settings. Installed by copying the skills into
`~/.claude/skills/` (a user-wide copy). `council` and `sol-loop` need sub-agents on other providers' models, through
T3's `delegate_task`.

**Bend 2** [source]: the owner writes laws in `LAWS.bend`; the agent writes the code and `PROOF.bend`; `bend PROOF.bend`
passes only when every law is proved. The only rule the tool enforces about ownership is that `PROOF.bend` imports
`LAWS.bend` (`bend2/main.ts:1060-1063`); nothing stops an agent editing the laws. Laws are proved about Bend's own
semantics: no floating point, no effects, liveness only through a fuel counter; the parser and translation into the
proved kernel aren't proved.

## 2.2 The methods worth having (all [source], PStack unless named)

| Method | Where | What it adds over Sieve today |
|---|---|---|
| **hillclimb**: baseline and a green regression gate first; a harness proven to tell cases apart, then frozen; one change, one measurement, keep or revert; a stop rule that pairs a target with a minimum number of attempts; "don't relax the predicate to meet it" | `playbooks/hillclimb.md` | Sieve has no experiment discipline of its own; this is the method for E1–E6 and for tuning Sieve's judges |
| **blinded eval**: candidates never see the words eval/judge/rubric; a judge from another model family; following instructions **graded from the transcript, not from what the agent says it did** | `playbooks/eval.md` | the shape for E4 and for measuring any evaluator (V25, V26) |
| **interrogate**: a finding counts only with an exact command and its output; the parent reruns it | `skills/interrogate/SKILL.md` | complements the evidence extension; its author now calls adversarial review "mostly a waste of tokens" [author, via 3p] while the skill still ships |
| **correct**: a mistake class (seen twice) is fixed at the highest level that works: architecture, types, lint, test, docs last; **"prove each new check fails on a real past mistake"** | `skills/correct/SKILL.md` | Sieve turns faults into tests by practice; this makes "the check must fail on the real mistake" a rule |
| **formal-verification skill**: "show each property failing on a broken variant of the code it guards"; "findings stay findings"; a commit that records when the model last matched the code | `skills/create-formal-verification-skill/SKILL.md` | the nearest thing in either tool to law-driven engineering |
| **verdict per patch**: only an agent that didn't write the code gives a verdict; the verdict covers a patch, re-checked by `git patch-id` after a rebase | `playbooks/shipping.md` | a concrete rule for when evidence still covers the code (V27) |
| **sol-loop** (tstack): one GPT Sol reviewer; budget of 3 rounds (5 for security, auth, data loss, concurrency); severities; a ledger; "Budget end is not approval"; "Timeout, error, or no reply is not approval"; no substitute model | `skills/sol-loop/SKILL.md` | a bounded second-family review that fits our two providers and the three-agent limit |
| **mutants against a passing baseline** (roundup): each law has a broken copy of the model that must fail **at the expected place**, after the clean baseline passes; a law may only be made stronger, through review by someone other than its author; every verdict states that the proofs cover the model, not the code | `proofs/messages/mutants/run.sh`, `scenarios/proofs.md` | how to evaluate an evaluator (V26) and how to keep laws from being weakened (V11) |

## 2.3 Where they clash with Sieve

| Piece | Clash | Source |
|---|---|---|
| PStack's worker rules: "Never call a tool that shows a person a question." "Add no check, gate, sign-off or review round above it." | against the read-back and the hold (**re-checked**) | `skills/poteto-mode/worker.md` |
| PStack's shipping and autopilot playbooks push with `--force-with-lease` as routine | Sieve's guard stops every force-push | `playbooks/shipping.md`, `playbooks/autopilot-full.md` |
| PStack panels: arena is 3 runners + 1 judge; interrogate 3; autopilot a verifier swarm | over the three sub-agent limit | `skills/arena/SKILL.md` |
| PStack setup writes `~/.claude/rules/pstack-models.md`, which loads into every session on the PC (**re-checked**) | a write outside the repo, affecting every project | `docs/harness/claude-code.md` |
| PStack's model independence in Claude Code: a non-Claude seat "runs on the session model, and say so"; the arena's other-vendor judge is skipped (**re-checked**); it never uses T3's `delegate_task` | its independent reviews are Claude-only here unless the skills are edited | `docs/harness/claude-code.md`, `skills/arena/SKILL.md` |
| tstack `full-send` / `full-stop`: "this request replaces that rule for this task" for ask-first test rules; grant merge and `--force-with-lease` | override project rules on purpose | `skills/full-send/SKILL.md` |
| tstack `council`: "If you cannot reach three providers, or a named member is unavailable, report it instead of substituting." No round limit, no pass score; stops "until all delegates are satisfied" (**re-checked**) | won't run on two providers; nothing bounds the loop | `skills/council/SKILL.md` |
| tstack install by copying into `~/.claude/skills/` | outside write; Sieve's skills import (owner chooses per repo) is the in-policy route | `README.md` |
| tstack `pr-wait` imports `fcntl` | not available on Windows (would run on the Ubuntu PC) | `skills/babysit-pr/scripts/pr-wait` |
| tstack open issues: #5 Sol runs at its default `low` effort (T3 here shows `low` as the default for both Sol models [ours]); #8 sol-loop's async round has no deadline (a reporter waited 9–10 hours); #7 babysit-pr waits for two hard-coded review bots | known faults to fix before use | GitHub issues |

## 2.4 What has been measured

Nothing controlled, for either tool. PStack: one video comparison, one run each way: about twice as long, "much more
hardened" by the reviewer's judgement, three false claims caught [3p, video not watched]. tstack: no published
measurement of the council's effect, rounds or cost; a cost issue a summary cites (#13) doesn't exist. Bend: checker
speed figures from its author on M4 Max [author]; roundup measured its proof gate at 12.8–32.9 s and its proofs at about
2,240 lines for 8–10 laws [source, their machine]. A third party's comparison: 68 lines of law and 484 of proof for
Bend's demo against an SPARK version with no proof file [3p].

So adopting either tool as it is would be a judgement, not a measured gain; E3 and E4 are where we'd measure.

## 2.5 What this means for us

- **Neither tool fits as it is.** Both are instructions with nothing enforcing them, and both conflict with Sieve's
  read-back, force-push guard, sub-agent limit or outside-write rule in places. Sieve is the enforcement layer they
  lack.
- **Their methods fit Sieve well, taken in through its skills system** (owner allows per repo; use measured): hillclimb,
  blinded eval, `correct`'s "the check must fail on the real mistake", the formal-verification skill's "show each
  property failing on a broken variant", the verdict-per-patch rule, and sol-loop.
- **The council as written stops on our setup.** T3 here reaches Claude and OpenAI, and DeepSeek V4.1 Flash only
  through the "Abliteration" provider (via DeepInfra). The cliproxy has an "abliteration" model set too, but no
  DeepSeek. Whether calls through that route meet the hard rule ("model calls only through the cliproxy … never a
  provider API key") isn't known: that is the owner's call (decision D2). Without it, the options are sol-loop's
  two-family review, or editing the council to two families (Opus and GPT Sol) and saying so.
- **From Bend, the ideas to keep** [ours, from its sources]: laws in a file the owner holds that agents may only
  strengthen, with review by someone else; specification helpers frozen with the laws ("a claim must not rely on an
  editable helper to say what it means"); a gate that allows no open claim; every check shown failing on a mutant
  against a passing baseline; always stating what a proof covers (the model, not the code); a second checker whose pass
  the first can't stand in for.

## 2.6 Not found or not verified

Any controlled measurement of either tool; the X posts and the Hacker News thread (third-party summaries only); what
the "Abliteration" provider is and where its calls go; the third-party "ten verifiers" figure for PStack's autopilot
(the playbook gives no number). Nothing was run, so the Windows notes come from reading code.
