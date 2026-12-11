---
name: wwtd
description: 'What would they do: decide a course of action from E-Profiles evidence. Pick the option most aligned across researched engineers and offer an alternative when there is no clear choice. Run only when the user invokes /wwtd ($wwtd in Codex).'
argument-hint: "[decision to make, optional constraints]"
disable-model-invocation: true
---

# /wwtd - What would they do

The user ran `/wwtd` with: $ARGUMENTS

If that line still shows a literal placeholder or is empty (Codex does not substitute it), take the decision from the user's message and the current task.

You decide autonomously, based on E-Profiles decision buckets, and then carry the decision out. The user asked you not to stop and ask about the choice itself. Everything you rely on must come from E-Profiles records or from the current repository, not from your memory of what an engineer thinks.

## 1. Frame the decision

- State the decision in one sentence (what is being chosen, for which part of the work).
- Collect real constraints from the user's words, `AGENTS.md`/`CLAUDE.md`, the codebase (languages, providers, infra, CI) and the task. Write each as a short phrase.

## 2. Ask the engine

Prefer the MCP tool `eprofiles_wwtd` with `decision` and `constraints`. Without MCP, run the CLI from the E-Profiles repository (its path is in `$EPROFILES_ROOT`, or the current repo if it contains `tools/eprofiles.py`):

```sh
python "$EPROFILES_ROOT/tools/eprofiles.py" wwtd "<decision>" --constraint "<c1>" --constraint "<c2>"
```

If neither is reachable, say so in one line and decide with normal engineering judgement.

Each plan has `match_strength` (`weak`: reached only through records below the measured relevance cut-off; confirm the question is yours before acting on it) and may carry `recorded_result`, a test that ran without settling the fork; weigh it and its limitations.

## 3. Check fit, then re-ask

For each plan, read every option's `do`, `requires` and `context` against your constraints. If an option cannot work here (missing provider, different platform, contradicts a project rule), call again with `exclude` (CLI: `--exclude <engineer or record id>`). You judge fit; the engine does not.

## 4. Decide by status

| status | what you do |
|---|---|
| `aligned`, `clear-choice`, `tested`, `only-remaining-option` | Adopt the consensus plus the pick. |
| `no-clear-choice` | Adopt the pick unless your constraints or context clearly favour the alternative. Name the alternative, the variable that separates them (`decide_on`) and the test in `settle_with`. If the choice is cheap to probe and hard to reverse, run a scaled-down probe first and let the result decide. |
| `single-source` | Adopt the pick if it fits, flagged as uncompared (one engineer's recorded approach). The alternative is your own baseline approach. State it in one line. |
| `no-viable-option`, or `unmatched` | Decide with normal engineering judgement, say that E-Profiles had no usable evidence, and file `eprofiles_request_gap`. |

Always apply the `consensus` items. Prefer `current` records. Check `volatility.recorded_changes` and `days_since_last_change`: an approach the engineer changed recently is a reason to keep your decision easy to change.

## 5. Act

Carry out the chosen course as part of the user's task without asking about the choice. Ask first only for actions that the user's or project's own rules require approval for, or that are destructive, irreversible or outside the repository. Those rules still apply.

## 6. Log and report

Log with `eprofiles_record_decision` (`decision`, `chosen`, `considered`, `question_ids`, `influenced_by` = record and comparison ids, `rationale`, `agent`), or the CLI `record-decision`. Keep the returned id so an outcome can be added later.

Report briefly:

- **Decision:** one sentence.
- **Did:** the chosen course, and the consensus applied.
- **Why:** status, the decisive evidence (record ids with dates) and the evidence tiers (effectiveness, basis) that decided it. Phrase it as "Theo's recorded approach (theo-dec-0008, 2026-11)", never "Theo recommends".
- **Alternative:** what it is, when to switch, and the test that would settle it.
- **Logged:** decision id.

Evidence tiers measure how well an option is supported by attributable evidence, not that it is better. Do not present an engineer as endorsing your project.
