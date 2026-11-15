---
name: data-schemas
description: Use before adding or changing anything the owner may want to configure (sizes, layout, colours, docks, panels, options, device state) and before editing a schema, settings file, record contract or catalogue release. Gives the owner's schema-driven rule as it has been enforced (values come from a schema, not code; new parts reuse existing schema records; state the next agent needs is recorded), how to change a published contract (revision, history, order), what evidence a schema limit needs, and where changeable facts live, with real incidents of each mistake. Not for planning what to build (prd-spec).
---

# Data and schemas

The owner wants things schema driven from the start, so a change is a change to data, not to code. Every correction
here was an agent treating one more piece as the exception.

## Values come from the schema

- Anything configurable (a panel's size, a dock, a visual element) reads its values from the schema. No hard-coded
  numbers in a configurable surface, and no element left out because it is "only visual".
- A new part is built from the existing schema records (a new dock uses the dock schema), not as a one-off.
- Where the project's rules say UI is built from schemas and documents, build it that way, not directly in React.
- Prove a schema-driven option on the live path: change a value and see it apply; give an out-of-range value and
  see it refused.

## Record state the next agent needs

When a task keeps rediscovering the same facts (device colours, patterns, controllers), add a schema for them and
record the state, so the next request reads it instead of searching again.

## Changing a contract

- A changed contract bumps its revision and adds a history entry. A published catalogue release is not edited in
  place; the change goes in a new release.
- Bump revisions in the order the validator expects: not ahead of changes that are only under review.
- A limit in a schema (a field cap, a maximum) needs evidence for its value, as the project's rules require.

## Where facts live

Changeable facts (ports, ids, providers, models, environment variables) go in config or `.env`, never in CLAUDE.md,
AGENTS.md or other rules files.

## Always-on rules

Lessons with no moment a hook can tell apart: they hold all the time. Counts are incidents mined from agent session history; the ids name them in that record.

**Configurable layout and values come from the agreed schemas; every new element has one** (4 bad, 1 good)
- Incorrect: panel dimensions hard-coded in an overlay meant to be schema driven from the start; the bell dock shipped as a one-off instead of using the dock schema; a visual element
  treated as outside "schemas everywhere".
- Correct: every option moved into one validated settings schema, then tested live that a change applied and that 5
  was refused against a maximum of 2.0.

**Changeable values and state in config, schema records or the app's database** (3 bad)
- Incorrect: device colours and patterns never recorded, so every lights request searched again; research
  results kept only in local files instead of the database the website reads; ports, ids and models put
  in CLAUDE.md.
- Correct: a schema for the state, config or `.env` for changeable facts.

## Children

This skill has no child of its own: schema-file moments fell short of the bar. Each child is its own skill. The reminder hook names it when its moment comes; a child marked "turn end" is named by the turn-end reply check, and one marked "repeat" once a hook counts repeats. Until that check is live, load the child yourself at that moment.

Shared children named after another skill that also hold this skill's lessons:

- `implementation-review` and `implementation-pr-open`: a review starts, a PR opens. The repo's schema and record
  rules (revisions, history, evidence for limits).
