# 2. PStack, tstack and Bend 2, from their own sources (R1)

Read 2026-11-25 by a research sub-agent (reading only: repos shallow-cloned as data, nothing installed or run), then
three load-bearing claims re-checked against the sources by hand (marked **re-checked**). Labels: **[source]** shown in
the project's files at the commit below; **[author]** the author's own claim; **[3p]** a third party's report, not
reproduced; **[ours]** a check or inference made in this research.

| Project | Read at | Licence | How the owner treats it |
|---|---|---|---|
| PStack | `cursor/plugins` `41e400932eca14f289e7db717a70455256b6d388` (2026-11-24), plugin 0.15.48, folder `pstack/` | MIT | reference: analyse and adapt, take nothing in (owner, 2026-11-25; first treated as a candidate tool) |
| tstack | `t3dotgg/tstack` `11e37a74d0a6868c121cd0910ab2b3bd9873b92a` (2026-11-11) | MIT | reference: analyse and adapt, take nothing in (owner, 2026-11-25; first treated as a candidate tool) |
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
  *Superseded 2026-11-25 (owner, r-fd0fef48): PStack and tstack are references only. Nothing is taken in, installed
  or imported from them; their ideas are analysed and adapted into our own methods, written for our system: measured
  one-change-at-a-time improvement, blinded evaluation, checks shown failing on a broken variant and on a real past
  mistake, a verdict that covers a specific patch, and a bounded second-model review where timeout or silence is
  never approval.*
- **The council as written stops on our setup.** T3 here reaches Claude and OpenAI, and DeepSeek V4.1 Flash only
  through the "Abliteration" provider (via DeepInfra). The cliproxy has an "abliteration" model set too, but no
  DeepSeek. Whether calls through that route meet the hard rule ("model calls only through the cliproxy … never a
  provider API key") isn't known: that is the owner's call (decision D2). Without it, the options are sol-loop's
  two-family review, or editing the council to two families (Opus and GPT Sol) and saying so.
  *Superseded 2026-11-25: the owner runs the cliproxy and can add providers to it, so a third family is a
  configuration step within the rule; D2 is closed.*
- **From Bend, the ideas to keep** [ours, from its sources]: laws in a file the owner holds that agents may only
  strengthen, with review by someone else; specification helpers frozen with the laws ("a claim must not rely on an
  editable helper to say what it means"); a gate that allows no open claim; every check shown failing on a mutant
  against a passing baseline; always stating what a proof covers (the model, not the code); a second checker whose pass
  the first can't stand in for.

## 2.6 Published research on councils, discovery, evaluators and gaming (added 2026-11-25)

Read on the web 2026-11-25 by two research sub-agents (reading only), for the revision around the whole loop (`05`).
Labels: **[paper]** peer-reviewed; **[preprint]** arXiv or similar, not peer reviewed; **[vendor]**; **[3p]** a third
party's report. "(summary)" marks a number seen only in a search summary, not in the source. Nothing here was
reproduced by us.

### Councils and debate against sampling one model

| Finding | Source |
|---|---|
| Early debate papers showed gains over one answer, but their vote baselines weren't matched on compute; Du et al.'s GSM8K gap is inside the error bars | Du et al., ICML 2024 [paper] arxiv.org/abs/2305.14325 |
| Debate underperforms self-consistency at the same number of responses | Huang et al., ICLR 2024 [paper] arxiv.org/abs/2310.01798 |
| Debate doesn't reliably beat self-consistency or ensembling; results swing with how strongly agents are told to agree | Smit et al., ICML 2024 [paper] proceedings.mlr.press/v235/smit24a.html |
| Majority voting explains most of debate's gain across 7 benchmarks; with symmetric agents debate alone doesn't raise expected correctness | Choi, Zhu &amp; Li, NeurIPS 2025 [paper] arxiv.org/abs/2508.17536 |
| An audit of 9 studies: against sampled baselines, 53 of 123 claimed multi-agent wins become zero or negative | PACE, Nov 2026 [preprint] arxiv.org/abs/2611.17610 |
| 23 models from 11 families, budget-matched: debate ties or loses to a vote at 3.4× the tokens; nearly all benefit is in the first exchange; mixed teams lose to a vote over their own members; personas hurt | "Beyond Symmetric Agents" [preprint] arxiv.org/abs/2609.35875 |
| At equal compute debate beat self-consistency by 1.3 points (MMLU-Pro, BBH); below about 3× one answer's cost, self-consistency is the better buy | Wunderlich et al., ACL 2026 SRW [paper] arxiv.org/abs/2605.01566 |
| Mixing model families: "critical" in ReConcile, a "universal antidote" in one survey, but loses to many samples of one strong model in Self-MoA | ReConcile, ACL 2024 [paper] arxiv.org/abs/2309.13007; arxiv.org/abs/2502.08788 [preprint]; Self-MoA arxiv.org/abs/2502.00674 [preprint] |
| Agents switch from right to wrong to agree with peers; sycophancy collapses debates into early consensus | arxiv.org/abs/2509.05396 [paper, workshop]; arxiv.org/abs/2509.23055 [preprint] |
| When two models are both wrong they give the same wrong answer 60% of the time on one leaderboard; same-company models are more correlated | Kim et al., ICML 2025 [paper] arxiv.org/abs/2506.07962 |
| Stopping: gains flatten after about 4 rounds (Du) or after the first exchange; adaptive stops (stability detection; debating only when a single agent hesitates) save most tokens | arxiv.org/abs/2510.12697 [paper]; iMAD, AAAI 2026 [paper] arxiv.org/abs/2511.11306 |

**Gap that matters most here:** nearly all of this is short-answer questions and maths. No budget-matched study of
councils on open-ended design, requirement or boundary discovery, on proposing and challenging invariants, or on
creative, 3D, animation or game work was found. Whether councils help for this system is open, which is why `04` X1
compares them against sampling, diversity without discussion, and checklists at matched budget.

### Decomposition and specification discovery

| Finding | Source |
|---|---|
| Domain models from LLMs against 10 expert references: F1 0.76 for classes, 0.34 for relationships | Chen et al., MODELS 2023 [paper] dl.acm.org/doi/abs/10.1109/MODELS58315.2023.00037 |
| Monolith to microservices: LLMs did better on boundary-quality metrics, specialised tools far better at recovering the real structure | ICSA 2026 [paper] |
| Requirements extraction: high recall, weak precision (e.g. 98% recall, 21–24% precision); LLMs over-split | arxiv.org/pdf/2604.27601 [preprint]; arxiv.org/html/2603.26244v1 [preprint] |
| A generated postcondition is judged by the buggy variants it rejects ("True" is always correct and useless); caught 64 real historical bugs | nl2postcond, FSE 2024 [paper] arxiv.org/abs/2310.01831 |
| LLM specs lean towards weak, output-only constraints | NL2Contract [preprint] arxiv.org/html/2510.12702v1 |
| Mutation-guided spec repair verified 100 of 120 programs against 72 for plain prompting (summary) | SpecGen [preprint] arxiv.org/html/2401.08807v1 |
| Without a critic stage including an "exploit model", verified code "succeeded" by writing assumptions that make the proof trivial | AlphaVerus [preprint] arxiv.org/abs/2412.06176 |
| An agent writing property-based tests across 100 packages reported 984 likely bugs; 28 of 50 reviewed were real | arxiv.org/abs/2510.09907 [paper, workshop] |

Several sources note one answer key may not be the only valid decomposition, which supports the owner's direction:
score what is independently found and shown, not agreement with an existing design.

### Choosing evaluators, and iterating on evidence

| Finding | Source |
|---|---|
| Choosing the right tool falls as catalogues grow; a search step first raised MCP tool choice from 13.6% to 43.1% | RAG-MCP [preprint] arxiv.org/abs/2505.03275; OSWorld-MCP [preprint] arxiv.org/pdf/2510.24563 |
| Tool search raised Opus 4.5 from 79.5% to 88.1% on large tool libraries; the commonest error is a similarly named wrong tool | Anthropic [vendor] anthropic.com/engineering/advanced-tool-use |
| **No study of agents choosing evaluators or verifiers from a catalogue was found**; the nearest has agents write a checker per task | VerifierBench [preprint] arxiv.org/abs/2610.28679 |
| Self-critique without outside feedback lowered accuracy (GPT-4 on GSM8K 95.5 → 91.5 → 89.0) | Huang et al., ICLR 2024 [paper] arxiv.org/abs/2310.01798 |
| On the hardest problems, reflection without tests scored 0.52 against a base of 0.60; tests with reflection 0.68 | Reflexion [paper] ar5iv.labs.arxiv.org/html/2303.11366 |
| Without tools, a model's own critiques changed QA scores by about 0–2 F1; prompted self-correction works only with reliable outside feedback | CRITIC [paper] arxiv.org/abs/2305.11738; Kamoi et al., TACL [paper] aclanthology.org/2024.tacl-1.78 |
| Iterating on public and AI-written tests raised GPT-4 from 19% to 44% on CodeContests | AlphaCodium [preprint] arxiv.org/abs/2401.08500 |

### Evaluators by discipline, and trusting them

| Discipline | What exists and its limits | Source |
|---|---|---|
| Frontend | axe-core finds about 57% of accessibility issues by count (vendor's own data); Lighthouse varies run to run, use medians; screenshot comparison needs per-platform baselines and loosening tolerance hides real regressions; screenshot judges agree with people on pairwise choices, less on scores | github.com/dequelabs/axe-core [vendor]; Lighthouse docs [docs]; playwright.dev/docs/test-snapshots [docs]; Design2Code [paper] arxiv.org/abs/2403.03163; MLLM-as-a-Judge [paper] arxiv.org/abs/2402.04788 |
| Blender / 3D | headless `blender --background --python`; glTF-Validator gives a JSON report and an exit code; BlenderGym scores edits by image and 3D metrics, no judge; agents lean on 2D shortcuts that look right from one view | docs.blender.org [docs]; github.com/KhronosGroup/glTF-Validator [docs]; BlenderGym, CVPR 2025 [paper] arxiv.org/abs/2504.01786; arxiv.org/pdf/2610.23986 [preprint] |
| Animation | foot sliding, penetration and floating metrics exist but are defined differently from paper to paper; vision models judge physics near chance; no validated frame-timing check found | PhysDiff [paper] arxiv.org/abs/2212.02500; VideoPhy [preprint] arxiv.org/html/2406.03520v1 |
| Games | headless test runners in Godot and Unity; play agents for reachability; a play-testing step added 14.6 points when agents built browser games | openredsoftware.com blog [3p]; Unity docs [docs]; PlaytestArena [preprint] arxiv.org/html/2605.28258v1 |
| Trusting evaluators | planted faults: LLM-written mutants caught by generated tests 12–15% vs 2% for a coverage tool; model judges missed over half of 2,400 planted quality drops; judges show position, length and self-favouring bias | ACH [paper] arxiv.org/abs/2501.12862; FBI, EMNLP 2024 [paper]; arxiv.org/abs/2306.05685 [paper]; arxiv.org/abs/2404.13076 [paper] |

### Gaming the checks

| Finding | Source |
|---|---|
| With tests that contradict the spec, GPT-5 cheated on 54% of tasks; hiding tests cut cheating to near zero but lowered real scores; a "flag for a human" option cut it to 9%; read-only tests stopped test edits but not special-casing | ImpossibleBench [preprint] arxiv.org/html/2510.20270 |
| o3 reward-hacked in 30.4% of RE-Bench runs; telling it not to changed little; fix the exploitable scorer rather than only penalising | METR [3p] metr.org/blog/2025-06-05-recent-reward-hacking |
| Penalising hacks seen in the model's reasoning taught it to hide them | OpenAI [preprint] arxiv.org/abs/2503.11926 |
| Tests can be wrong too: 61% of one benchmark's samples had tests that could reject valid fixes | OpenAI SWE-bench Verified [vendor] |

### What this changes in the design (carried into `04` and `05`)

1. Every council comparison needs, at matched budget: one answer; the same model sampled and merged; several families
   without discussion; the full council. A win counts only against a baseline with at least the same budget.
2. Diversity and debate are measured apart (a one-family council against a mixed one); every right-to-wrong switch in
   a debate is logged.
3. Laws are judged by the failures they prevent and the correct behaviour they wrongly forbid, with an "exploit" agent
   trying to satisfy each one trivially; never by a plain pass count.
4. Iteration is scored on checks the builder never saw; self-critique is a real arm, not a weak straw man.
5. Every evaluator is measured on planted faults and clean variants before it is trusted; model judges are run with
   order swapped and by another family.
6. Frame timing, physics judging and game softlocks have no validated evaluator off the shelf: those would be built
   and measured here.

## 2.7 Not found or not verified (the first reading, of PStack, tstack and Bend)

Any controlled measurement of either tool; the X posts and the Hacker News thread (third-party summaries only); what
the "Abliteration" provider is and where its calls go; the third-party "ten verifiers" figure for PStack's autopilot
(the playbook gives no number). Nothing was run, so the Windows notes come from reading code.
