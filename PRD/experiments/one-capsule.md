<!-- trace: BRN-0013 BRN-0027 REQ-0025 REQ-0026 -->
# The one-capsule experiment

Run on 2026-10-27, UK time (GMT). Three models (Qwen, Sol and Terra) were each given one capsule (`world.app`), a builder skill and the
instruction to build whatever they wanted, with nothing else to steer them (BRN-0013). The point was to see what they
build, and above all what they try and can't do. The findings feed CAS's plan (BRN-0027).

## How it was run

- **The kit** (`kit.zip` in `PRD/experiments/one-capsule/`) is throwaway scaffolding, not the product. A world is a folder of capsule
  JSON files plus an en-GB text table. Every save is checked by `capsuleer-schemas/validate.mjs` against the whole
  world, and a refusal goes back to the model with its reasons. The tools are list types, read schema, list, read,
  write and delete capsules, set text, note, and finish. The runs with memory add update memory and append to the
  changelog.
- **Memory and resets.** The model keeps `memory.md` and `changelog.md`. On a reset its context is rebuilt from them
  plus the capsule list. A "finish" is answered with "Keep going: the world is your oyster", and each run stops at
  120 minutes.
- **Qwen 3.8 27B** ran on the RX 7900 XTX through llama-server (72,448-token context), booked through InterChat. Its
  driver reset the context every 20 minutes.
- **GPT-6.1 Sol** (reasoning effort high) ran through Codex on owner's ChatGPT login. Its shell, file patching,
  browser, web search, apps, skills and sub-agents were switched off, so the capsule tools served by `mcp_server.py`
  were its only tools. It worked from an empty folder outside any repository. A session ended when Sol ended its turn
  or after 20 minutes, and the next session started fresh from memory.
- **The schemas.** Run 1 used the schemas as they came from TradeSniper. The schemas were then cleaned of all domain
  wording (decision `neutral_core`, PR 15), and every later run used the blank-slate set.

## Results

| Run | Model | Time (GMT) | Capsules built | Saves tried | Saved | Refused |
|---|---|---|---|---|---|---|
| 1 | Qwen | 00:11 to 00:36, stopped | 23 | 39 | 23 | 16 |
| 2 | Qwen | 00:49 to 02:50 | 68 | 138 | 85 | 53 |
| Sol 1 | Sol | 02:53 to 04:39, stopped | 16 | 31 | 26 | 5 |
| Sol 2 | Sol | 04:40 to 06:40 | 153 | 289 | 285 | 4 |
| Terra | Terra (high) | 08:50 to 10:50 | 389 | 486 | 458 | 28 |

**Run 1: contaminated.** Qwen built "Pool Watch", a trading risk monitor with a pools table and liquidity and spread
rules. The schemas it was given still carried TradeSniper's trading vocabulary, so this run shows contamination, not
free choice. owner stopped it, and the schemas were cleaned.

**Run 2: Qwen on the blank slate.** Qwen built "Kiln", a deep-work focus timer:
- a top bar with a brand and Help;
- a dock with Now, Log and Settings pages, holding a big time readout, a ring chart, Start, Pause and Reset controls,
  a sessions table and setting fields;
- a context menu and a hotkey map;
- 9 shared variables and 7 programs for the focus, break, phase and daily-goal states.

The final world passed every rule. Context resets came at about 20-minute intervals (5 in all). Its 3 "finish" calls
were answered with keep-going, and the time limit ended it. Its memory worked: each reset picked up the plan and its
lessons. It did drift a little. Its last changelog entry is at 01:56, so the final 50 minutes of work (the daily goal
and the phase program) aren't in it. Two programs share the title "Session complete": one reuses the other and adds
a running check, which is sound logic under a confusing name.

Refusal reasons in run 2, counted per line (one refused save can give several):
- **33: port names the op doesn't have.** Qwen guessed `lo`, `hi`, `a`, `b`, `x`, `out` and so on, because nothing
  lists an op's ports.
- **20: identical value types refused.** This was a fault in `validate.mjs`, which compares value types by key order.
- **15: scripts couldn't be saved at all.** A script needs a trigger, a trigger must live inside a script, and the
  tools save one capsule at a time.
- **12: a home or wire target that didn't exist yet.**
- **8: a title saved before its text.**
- **5: unknown fields.**
- **About 10 others:** bindings to settings that don't exist, a `use` of a non-program, repeated port names.

**Sol 1: stopped by a harness fault.** Sol planned a "focus desk" with a task chooser, a checklist and a session
timer. It hit the same script deadlock in its first three minutes and worked around it with readiness programs. At
03:02 a curly quote in one of its titles crashed the tool server, because the server read Sol's input in the wrong
encoding. The crash happened halfway through saving the text table and left it empty. Every save after that failed
(20 calls). Sol then wrote itself a memory note to wait for "recovery evidence" before trying again, and obeyed it for
the remaining 250 or so sessions. The keep-going prompts never moved it, and it built nothing more. The harness was
fixed (UTF-8 pipes, saves that swap in a whole file) and checked by replaying the failing call, and Sol was restarted.

An earlier Sol launch at 02:50 never reached the tools. Turning off Codex's code-mode host also cut off its MCP tools.
Probing showed code mode's JavaScript has no file, network, shell or process access, so it was left on for the runs.

**Sol 2: Sol on the blank slate, with the harness fixed.** Sol built "Nightwatch", a guide to planning, doing and
reviewing an evening of stargazing. It's one page holding:
- 12 panels: before you go, in your bag, is it worth setting up, choose a goal, a session plan, outside, the observing
  record, a time review, practising with a sky chart, a walkthrough, and what to do when observing never starts;
- 90 text capsules;
- 5 programs (is it worth setting up, does the session fit, which goal, is the notebook entry complete, and recorded
  time against the plan), built from 44 rules, with the session check reusing the readiness check through a `use`.

It has no bars, docks, controls or menus. Where Qwen built an app's frame, Sol built a careful document with logic
behind it. The final world passed every rule.

How Sol worked:
- **Almost every save was accepted:** 285 of 289. Sol read capsules back 2,133 times to confirm each save exactly,
  and revised 67 capsules after first saving them.
- **Its 4 refusals:**
  - wires on a rule (twice);
  - repeated port names;
  - the script deadlock, met for the third time across the runs. Sol noted it and built a program instead.
- **It ended its own turn 55 times,** each time after a "finish", so it had 56 sessions in two hours. Only one was
  stopped by the 20-minute limit. Its memory carried the work across all of them without the lock-out of Sol 1.
- **Its notes name what it couldn't do:**
  - it had no renderer or runtime, so it couldn't show that anything works when run;
  - it had no data sources for weather or the sky, so it took conditions as inputs and said so in the text;
  - its interfaces couldn't carry a range or an uncertainty, only single whole numbers.
- **Audit:** all 3,096 of its tool calls in Codex's event stream went to the capsule tools. There were no shell,
  file, web or other tool calls. Sol 1's 447 calls were the same.

**Terra: fast, and all text.** GPT-6.1 Terra at high effort, with the same harness as Sol 2, built "The noticing
room", a set of guided observation and writing exercises:
- 389 capsules: 312 text, 61 pages, 15 panels and the app. No variables, programs, scripts or rules, so nothing
  in it does anything when run.
- 458 of 486 saves accepted. Every one of the 28 refusals was the kit's own fault, not Terra's: from 10:25 the
  checker passed every capsule file on one command line, which Windows refused as too long (WinError 206). The kit
  needs fixing before the see-and-run runs (IMP-0023).
- All 3,279 tool calls went to the capsule tools.
- Its memory kept saying that display and ordering stayed unverified because it couldn't see what it built.

## Qwen and Sol compared

| | Qwen run 2 | Sol 2 |
|---|---|---|
| What it built | Kiln, a focus timer app | Nightwatch, a stargazing guide |
| Shape | App frame: bar, dock, pages, controls, chart, table, menu, hotkeys | One page of panels and text |
| Logic | 9 variables, 7 programs | 5 programs, 44 rules |
| Capsules built | 68 | 153 |
| Saves accepted | 85 of 138 (62%) | 285 of 289 (99%) |
| Hit the script deadlock | Yes | Yes |
| Kept its notes across resets | Mostly; changelog stopped at 01:56 | Yes, across 56 sessions |

Qwen explored more of the capsule types and learned them by being refused. Sol read and checked before writing, and
was refused almost never. Neither could see or run what it built.

## What the experiment found, and where each finding is handled

| Finding | Seen in | Handled by |
|---|---|---|
| A script and its trigger can't be saved one at a time | Qwen run 2, Sol 1 | Change sets, REQ-0025 |
| A title's text has to be saved before its capsule | Qwen run 2 | Change sets carry text, REQ-0025 |
| An op's port names have to be guessed | Qwen run 2 | Ports listed in the catalogue, REQ-0026 |
| Schemas can't be found by name | Sol 1 | A schema index, REQ-0026 |
| `validate.mjs` compares value types by key order | Qwen run 2 | Fixed in the compiler and validator, IMP-0007 |
| Agents build without seeing anything | All runs | The renderer's box map, BRN-0028; the harness's eyes, REQ-0021 |
| Drift after resets: the changelog stopped, two programs share a title | Qwen run 2 | The harness release, REQ-0020; pattern `stale_memory_lock` |
| Tool server read text in the wrong encoding; a failed save truncated a file | Sol 1 | Pattern `agent_tool_io`; atomic change sets, REQ-0025 |
| A stale memory note locked an agent out | Sol 1 | Pattern `stale_memory_lock` |
| Agents can't run what they build, so can't show it works | Sol 2 | The logic runtime and renderer, ARC-0012, ARC-0013 |
| A port can't carry a range or an uncertainty | Sol 2 | Ranges as interval values, REQ-0039; uncertainty is not planned |
| The kit's checker fails past about 380 capsules (command line too long) | Terra | Kit fix before IMP-0023's runs; the compiler checks a world, not a file list, IMP-0007 |

## What this doesn't show

- One run per model, so nothing here is a statistic. Run 1 tells us about contamination, not preference.
- The kit isn't the product. It ran on files, not the Fork, with `validate.mjs` as the checker and no renderer.
- The models didn't get identical harnesses (Terra had the same harness as Sol 2):
  - Qwen's driver kept a running conversation and reset it every 20 minutes;
  - Sol's sessions ended whenever Sol ended its turn, so it saw many more fresh starts;
  - Sol could batch calls through code mode;
  - Codex still loaded owner's global `~/.codex/AGENTS.md` (writing and process rules, no domain content), which
    Sol mentioned as an "Unslop" preference. It had no other effect we could see.
- Qwen and Sol both reached for focus and planning tools (Kiln, the focus desk). The schemas offer a generic `timer` op but
  no example or wording about timers. Whether this is a model habit or a nudge from the primitives can't be told from
  one run each.

## Evidence

The run folders are archived in `PRD/experiments/one-capsule/`. Each holds the full tool record (`record.jsonl`), the final world
(capsules, text, memory and changelog), and for Sol, Codex's event stream (`events.jsonl`).
- `run-1.zip`, `run-2.zip`: Qwen.
- `sol-1.zip`, `sol-2.zip`: Sol.
- `terra.zip`: Terra, with Codex's event stream.
- `kit.zip`: the driver, the MCP server, the Sol runner, the live viewer and the builder skill, as they ran after the
  encoding fix.
