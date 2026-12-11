---
name: research
description: Use before stating a fact you have not checked this session (what hardware, software, a model or a product can do, a setting's name, a price, a limit, a plan, a date), before giving the owner steps to follow in an app or a portal, before asking the owner anything you could find out yourself, before calling something a limit, risk, blocker or unknown, and when a problem stays unsolved and nobody has looked for published answers. Gives the order for finding out (live state and the owner's own setup, then the code and records, then primary sources online), sized to the question, with real incidents of each mistake. Not for finding the cause of a fault in your own work (debugging) or looking up past decisions and tried approaches (fleet-memory).
---

# Research

Check, then say. Most owner corrections here were a confident statement that one look would have disproved: a
setting that was already on, a key already in the env file, a capability the product has, a limit that can be
changed.

## Before you state it

1. **Check the live state.** Before telling the owner something is off, missing or not set up, or asking them to
   turn it on, look: the setting, the env file (`.env`, the Fleet repo's `master.env`), the app's own records, the
   account's plan and current limits, the hardware in the machine.
2. **Check facts against a primary source:** the device's real modes, the model card, the product's settings, the
   mod's own page, the live model list in this session, the file or commit date. Training knowledge is not a
   source.
3. **Steps for an app or portal are checked against the version installed,** the real menus or its docs. Money
   transfers get the network and route checked before you advise.
4. **What you have not checked is marked unverified,** or left unsaid.

## Before you ask the owner

Look first. Read the code and records, probe the hardware or device, run a small throwaway probe to settle how a
tool behaves. Ask only what the system cannot tell you, and say what you found.

## Before you call it a limit, risk or unknown

Investigate each one. For a limit, check whether it can be changed (open-source code, settings, self-hosting) and
say which it is. For an unknown, look it up, including the owner's earlier projects, before calling it unknown. A
confidence figure rests only on risks you have checked.

## Use what is already here

Before reaching for something new, check what the owner already has: this session's own tools, connected devices,
connectors and skills, the owner's own stack and services, the engine's or tool's native features. Check native and
free options before spending the owner's paid credits.

## Search early, at the right size

- When a problem resists the first attempts, search online for how others solved it and for published reports,
  before more guessing.
- Pick a method in proportion to the question: fetch only the data it needs, and read before you bulk-download.

## Always-on rules

Lessons with no moment a hook can tell apart: they hold all the time. Counts are incidents mined from agent session history; the ids name them in that record.

**Check a limit or risk is real, and whether it can be changed, before reporting it** (8 bad)
- Incorrect: presented Convex hosted-plan limits as hard blockers without checking the open-source backend could
  change them; gave a confidence level on risks it had not looked at; called a
  reranker unknown though the owner had used it in an earlier project.
- Correct: investigate each one, and say whether a limit can be changed.

**Check facts against the live system or a primary source before stating them** (15 bad, 2 good)
- Incorrect: said Haiku 5.5 did not exist though it was in the session; said the Qwen3.8 models lacked
  image understanding; insisted the monitor could not do 75 Hz; named a Moonlight setting
  the owner could not find; had him send BNB by a route that did not work.
- Correct: checked the setting's exact name in the installed Moonlight 6.1.0 source; declined to name the
  cheapest network upgrade without current prices.

**Search primary sources online early, and the obvious places first** (5 bad)
- Incorrect: kept guessing about a GPU fault without published information; fixed game systems for
  hours without looking at how other games solve them; a slow disk-wide search before checking the
  existing connector.
- Correct: search once the first attempts fail.

**The owner's own systems and free options first** (3 bad)
- Incorrect: proposed GPT to drive a browser instead of the session's own browser tools; spent PixelLab
  credits before checking whether the engine could make the assets.
- Correct: this session's tools, his stack, native and free options.

**Research sized to the question** (3 bad, 1 good)
- Incorrect: set out to download and transcribe 252 videos; started downloading ten years of market
  history for a quick check.
- Correct: a one-minute probe child settled whether tools work in a T3 worktree.

## Children

This skill has no child of its own: most research lessons sit in replies that state a fact or a limit, which have
no marker a hook can tell apart. Each child is its own skill. The reminder hook names it when its moment comes; a child marked "turn end" is named by the turn-end reply check, and one marked "repeat" once a hook counts repeats. Until that check is live, load the child yourself at that moment.

Shared children named after another skill that also hold this skill's lessons:

- `core-question` (turn end): the reply asks the owner something. Look in code, records, config and live state first.
