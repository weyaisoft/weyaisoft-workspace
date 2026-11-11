---
name: housekeeping
description: Inspect scratch, worktrees, branches, session scratch and abandoned processes without losing evidence or other owners' work. Use when finishing a task, after tests or agents, before publication, when the user asks about clutter, or before deleting scratch or stopping a process in a repository using this kit. Start with the read-only report; adoption never authorizes cleanup.
---
<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Housekeeping

Run `scripts/housekeeping.py` with the project's validation interpreter, without `--apply`. The default is a report. Inspect ownership and live state before acting. No cleanup job, retention schedule, process stop or external-directory access is authorized by copying this kit.

The report separates protected, claimed, referenced, fresh, stale, expired and worktree entries. Age is only a signal for review, never permission to delete. Keep anything active, needed by an agent or service, or named as evidence. Promote sole evidence to a durable tracked location and update its record before removing scratch. Claim tools or scratch still in use with a reason.

For an explicitly authorized cleanup, use the helper's quarantine mechanism, not recursive deletion by hand. Its default quarantine is outside the repository in the user's local application data; inspect the resolved destination and obtain authorization for that scope before applying it. Review the script's `--stale-days` and `--purge-days` policy with the owner rather than treating shipped defaults as an adopted retention decision. Purging is destructive and needs authorization. Never purge in the pass that quarantines something uncertain.

Keep current/default/unmerged branches and dirty or active worktrees. A branch marked gone may have unique work or a squash merge: investigate, never force-delete. Respect a desktop app's ownership of its worktrees and session files; use its supported storage tools where available. A PRD adoption is not a migration of those app-owned resources.

A process without its launcher may still be working. Stop only a confirmed stuck process you own, after checking the evidence and authorized scope. Never stop other repos' processes, detached services or booked GPU jobs. Send a reproducible report to the owning repo through the configured coordination channel; if no channel is configured, report it without inventing a team.

After authorized changes, rerun the report and check that only intended targets moved. State what was kept, promoted or removed and any remaining blocker. If nothing is needed, say so. All helper child processes start hidden; do not open terminals or external windows to tidy.
