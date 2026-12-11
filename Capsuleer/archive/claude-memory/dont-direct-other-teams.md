---
name: dont-direct-other-teams
description: "Never tell another repo/team what to do with its work or owner's shared resources; bring the conflict to owner"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 3bbbe582-d99a-4428-b85c-64040c182237
  modified: 2026-10-30T17:30:13.387Z
---

Don't message another team (Fork, InterChat or anyone else) telling them to change, shrink, move or stop their work, even on hardware Capsuleer is using. That covers owner's own resources, such as the cloud GPU cluster. If their use gets in the way of my work, say so to owner with the numbers and let him decide. Questions and factual answers to other teams are fine, and so is passing on a request owner explicitly asks me to pass on.

**Why:** On 2026-10-30 I twice told Fork to cut their qwen3-embed container on the GPU cluster down to one card. I used owner's words ("i didnt ask for multiple copes") as backing, but he'd meant my own two GLM copies, and he had asked Fork for all eight cards. He asked why I message other repos without his permission.

**How to apply:** Before posting to another team, check: am I asking or answering, or am I directing? If I'm directing, ask owner instead. Never put words in his mouth to another team without confirming what he meant. Related: [[check-owner-decisions-before-changing]], [[do-it-directly-when-asked]].
