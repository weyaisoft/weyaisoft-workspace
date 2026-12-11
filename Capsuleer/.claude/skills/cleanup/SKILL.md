---
name: cleanup
description: Use after merging a branch, when sub-agents, background tasks or loaded models finish, before handing work back, when you create scratch files, captures, builds, backups or test scenes, when a disk is filling up, and before deleting anything. Gives what to remove (merged branches and worktrees, finished agents and tasks, models you loaded, your own scratch, captures and builds, experiment leftovers), where files belong, and the limits (only what you started, nothing unasked, check the deletion is complete), with operational examples. Not for servers and VMs, which fleet-server and fleet-vm stop and remove.
---

# Cleanup

Clean up what you start, when you finish with it. Prevent accumulation of temporary resources, including worktrees, captures, builds and running tasks.

## After each merge

Remove the merged branch and its worktree. Remove only your own: check the branch is fully merged and the worktree
has no uncommitted changes first. `python scripts/housekeeping.py` reports what is left, and `--apply git` removes
clean merged worktrees and merged branches.

## When something finishes

- Close finished sub-agents and background tasks as soon as they are done.
- Unload models you loaded on a GPU once nothing is using them.

## Your own files

- Delete scratch, captures, builds, old backups and debug recordings once the work no longer needs them, on every
  machine you used, not only this one.
- Keep a short report as evidence, not bulky artefacts. Keep the few files the result needs and say what you kept.
- Put project files, build output and caches in the folder the owner set up for them; never duplicate them across
  drives.
- Remove test scenes and objects from earlier experiments before you move on, so they don't stay in the product.

## Limits

- Delete nothing you did not create unless the owner asks, least of all history such as transcripts.
- Before a deletion the owner asked for, say what will go; afterwards, list the folder again and confirm what
  remains.

## Operational examples

- Remove merged worktrees only after confirming they are clean and fully merged.
- Stop completed tasks and unload unused models.
- Retain concise evidence rather than unnecessary bulk artefacts.
- Keep build outputs in their designated locations and remove temporary test objects.
- Obtain approval before removing resources outside your ownership and verify the result.

## Children

None. The proposed child `cleanup-step` (removing worktrees, branches or files) held every cleanup lesson but one and
fired on the same commands as this skill, so it is merged into this skill rather than kept as a duplicate. Its
commands are this skill's triggers.
