# Goal brief: build the framework

Build Synapse_HUD's framework (the core) until it is fully working and tested on the owner's PC. Do nothing else in
Synapse_HUD until it is done. The owner asked for this on 2026-11-14.

Repo: `D:\Projects\Synapse_HUD`, local branch `main`. On GitHub it is the `Synapse_HUD/` folder of
`weyaisoft/weyaisoft-workspace`. Push, pull requests, merges and pulls go only through `scripts/workspace_sync.py`, never
plain git push.

## Read first, in this order

1. `CLAUDE.md` and `agents.json`.
2. Project memory: `C:/Users/owner/.fleet/python/Scripts/python.exe C:/Users/owner/.fleet/memory/memory.py context --task "build the framework"`.
3. `PRD/README.md`, then the spec: `python scripts/spec.py render`.
4. `docs/reference/synapse-overlay.md` and `docs/reference/synapse-overlay-features.md`.
5. These skills, each before the work it covers: workflow, testing, debugging, prd-spec, workspace-sync, fleet-memory,
   owner-agents, owner-machine, owner-testing, owner-ui, fleet-ui, frontend-design, impeccable, fleet-vm, wwud. Name the
   skills each sub-agent needs in its brief and tell it to read them first.

## Scope: the framework (don't narrow it or widen it)

- The accepted rules BRN-0005 to BRN-0017.
- Requirements REQ-0002 to REQ-0016:
  - node, kind, dock (every window-like surface is a dock), button, menu, behaviour, permission, tool, provider
  - stores and assets, content elements, marks
  - the approved dock and button look (REQ-0014, mockup `PRD/mockups/REQ-0014.html`)
  - the render tool (REQ-0015)
  - all 21 themes with every token group (REQ-0016)
- The features in REQ-0017 to REQ-0064 are not built now. Build only the capabilities the framework itself needs, and
  make sure the framework can express those features later.

## Step 1: architecture and plan (the one checkpoint with the owner)

Write the architecture items, and the implementation items (tasks plus `automated_test` and `user_check` items), into
`PRD/architecture.json` and `PRD/implementation.json` as `PRD/README.md` describes. Cover:

- the stack: prd-spec's TypeScript default, or another choice with a one-line reason. The old overlay is Python +
  pywebview/WebView2 on Windows.
- the node and record store
- the schemas for kinds
- the cascade and permission engine
- the drawing engine: windows are drawn as web pages, so the live HUD and the render tool share one drawing path
- the window host on Windows: never takes focus, stays out of screen captures, supports click-through
- the UTCP manual generated from tool records, and the `@utcp/mcp-bridge` setup
- the providers for T3 and herdr
- the render tool and its layers
- the theme store, with all 21 themes imported from Synapse_Overlay's theme files
- the generated element/tool matrix

Validate with `scripts/validate_records.py`. Read the architecture and the build order back to the owner as plain numbered
points. Wait for his yes and record it. Everything after this runs on its own.

## Step 2: build, task by task (workflow skill)

- The orchestrator briefs and an implementor builds with proof. Roles and models come only from `agents.json`, with at
  most 3 sub-agents at once.
- Review follows `CLAUDE.md`:
  - Reviewer A reviews and fixes its own findings. Reviewer B reviews A's fixes and fixes what it finds.
  - Up to 3 rounds for normal changes, and 5 when security fixes are involved.
  - Critical and security findings are fixed now. Edge cases become GitHub issues labelled triage.
- Tests are scoped to the task: the fewest that prove it, run fail-fast. No full runs unless the owner asks.
- Anything that can change is schema or data, never code, with one structurally identical schema per kind. Adding to
  the HUD means adding a kind.
- Visual work: render it with the framework's own render tool (asset sheets with IDs, bounds, problem highlights, and
  before and after). Inspect it and fix it before anything reaches the owner. Run Impeccable's detector on changed UI files.
- Like-for-like comparisons with Synapse_Overlay run in a Windows VM where possible (BRN-0020). fleet-vm only makes
  Ubuntu VMs, while Cua on linux-host offers a `windows` image. If that can't be made to work, report it.
- Commit each finished unit on a feature branch. Send it, merge it (merge commit only) and land it with
  `scripts/workspace_sync.py`. After each merge, clean up worktrees, branches, VMs and scratch.
- After each merge, record decisions, failed attempts and a hand-off in project memory.

## Done means (all must hold, shown with fresh evidence on the owner's PC)

1. The HUD runs hidden on his PC, from records only:
   - the control dock, the Notifications dock (as a dock with its buttons) and a program dock
   - drawn in the approved look
   - no window takes focus unless he clicks, and every window stays out of screen captures
2. Changing a record changes the screen with no code change:
   - moving a button by changing its parent ID moves it with its function, and it picks up its new dock's behaviour
   - a move that would create a loop is refused
   - all 21 themes switch and redraw everything
3. Permissions cascade and only tighten. An ask goes to the trusted surface and gives a single-use grant.
4. The UTCP manual is generated from tool records. An agent in Claude Code or Codex, through the MCP bridge, can
   describe, find, act on, create, move and delete elements, and the answers are for that agent. The element/tool
   matrix is generated from the data.
5. The render tool renders any element, state and theme, and asset sheets with the agreed layers. Renders can be saved
   with labels and comments.
6. Every `user_check` item in `PRD/implementation.json` has passed, done by the owner or shown to him on screen. The
   framework's requirements are marked implemented, with evidence.

## Machine rules

- Synapse_Overlay is running on port 8840 and holds its hotkeys. Never stop, restart or edit it, never take its port,
  and never take its hotkeys without the owner's yes.
- Every child process starts hidden. Nothing opens a visible window or steals focus without asking first.
- Writes stay inside the repo, apart from scratch and temp. No secrets in code, commits or logs.

## Talking to the owner

- Plain English, short, answer first. UK time, and no time framing.
- Ask one question at a time, inline, with your suggested default.
- Speak up when something finishes, stalls, fails or needs him, saying what's done, running and left.
- If you see a better way, push back, but build it only after he approves.
