---
name: long-work-in-background
description: "Test suites, cargo test, builds, live CAS runs, PR-check waits and CI watches always run with run_in_background, never in the foreground"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 3bbbe582-d99a-4428-b85c-64040c182237
  modified: 2026-11-11T08:16:23.097Z
---

Anything longer than a quick command runs as a background task (Bash run_in_background: true): whole test suites, cargo test, builds, live CAS runs, `gh pr checks --watch`, `gh run watch`. Then carry on with other work and act on the completion notification.

**Why:** owner, 2026-11-08 ~13:00 GMT, after I ran the 5-minute script suite, cargo tests and a push-run watch in the foreground (he had to background the watch himself): "why do you keep starting stuff in the foreground when theres a fuckign rule about it". His global rule: long or ongoing work (servers, watchers, long tests, builds, agents) runs as a background task.

**How to apply:** Before each Bash call, ask whether it can take more than a few seconds; if so, background it. Quick reads, greps, git commands and edits stay in the foreground. A background Bash task is stopped at its
`timeout`, 30 minutes by default: give every gate (`scripts/ci.py --event pr`) `timeout: 7200000`. On 2026-11-11 goal
26a's gate (cargo test 647 s, then the app tests) was killed partway through at the default. Related: [[keep-building-goals]].
