---
name: features-first-bugs-later
description: "Land visible features first; fix a bug now only if it blocks normal use of a feature, breaks main or loses or exposes data; edge cases, flakes and Codex notes go to triage (restated 2026-11-10: features and critical bugs over edge cases)"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 3bbbe582-d99a-4428-b85c-64040c182237
  modified: 2026-11-04T22:41:58.080Z
---

owner, 2026-11-04 ~23:00 UK: "shouldnt you be landing features and fixing bugs that arent critical later." He'd seen a week of tickets with no visible change: the screen on 4 Nov matched 31 Oct except the move grips, while 110 merges went mostly to invisible behaviour, test flakes, records/audits and Codex findings.

**Why:** the lead's own audit -> gap -> sign-off-bug -> Codex loop was choosing the work, not the PRD or owner, so polish crowded out features.

**How to apply:** every change names one goal from owner's goal page (REQ + acceptance line it advances) and lands something he can see and use. A bug is fixed now only if it blocks using a feature, breaks main or loses data; everything else (edge cases, flaky tests, Codex non-P1s, polish, audits) goes on PRD/triage.md. "The IDs the file already cites" is not a reason for work. Related: [[cas-is-the-app-shell]], [[solo-lead-internal-subagents]].

owner, 2026-11-10 ~23:40 GMT, again: "focus more on features and critical bugs than edge cases". I had spent three review rounds on goal 24e fixing edge cases (reopen gaps, whole-second reads). From now on: a review finding blocks only when the feature does not work for its normal use, main breaks, or data is lost or exposed. Edge cases go straight to PRD/triage.md and the slice lands. Review briefs say this, and the live check covers the main flow, not every corner.
