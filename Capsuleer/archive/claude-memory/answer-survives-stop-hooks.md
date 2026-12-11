---
name: answer-survives-stop-hooks
description: "when a Stop hook forces another reply after an answer, repeat the answer in that last reply"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 5dc25a46-2364-4957-be93-4000ff530193
  modified: 2026-11-11T10:38:16.426Z
---

When a Stop hook (stale task rows, records drift) makes me reply again after I've answered owner, the reply the hook
forces becomes the last message he sees and buries the answer. Repeat the answer (or its short form) in that final
reply, never only "closed the rows".

**Why:** 2026-11-11 he asked "what's left on the slices?", I answered, a stale-task hook forced a one-line reply, and
he never saw the answer and had to ask again.

**How to apply:** clear hook chores (stop task rows, record updates) before writing the answer where possible; if a
hook fires after it, the forced reply restates the answer. See [[keep-building-goals]].
