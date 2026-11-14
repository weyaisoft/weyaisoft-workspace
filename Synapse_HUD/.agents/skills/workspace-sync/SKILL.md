---
name: workspace-sync
description: Use before pushing, opening or merging a pull request, or pulling main, in Synapse_HUD. This checkout keeps its own layout, while GitHub holds it as the Synapse_HUD/ folder of the weyaisoft/weyaisoft-workspace monorepo. Plain git push, gh pr create and gh pr merge do not work here; scripts/workspace_sync.py does all three. Not for other projects in the monorepo.
---

# Workspace sync

Synapse_HUD lives on GitHub as `Synapse_HUD/` in the private monorepo
[weyaisoft/weyaisoft-workspace](https://github.com/weyaisoft/weyaisoft-workspace) (default branch `main`). The owner
keeps his local folder as it is: `D:\Projects\Synapse_HUD`, project files at the root, local branch `main` (not `master`: Fleet's session-start clean-up deletes a local `master`, because all its commits are already in `origin/main`). Git subtree
links the two; `scripts/workspace_sync.py` runs it through a hidden monorepo clone in `temp/workspace`.

| Step | Command (`py` is any Python 3.11+) |
|---|---|
| Open or update the pull request for a branch | `py scripts/workspace_sync.py send [BRANCH] --title "..." --body "..."` (default: the current branch; the PR's head is `sync/BRANCH`) |
| Merge it after review | `py scripts/workspace_sync.py merge BRANCH` (merge commit, deletes `sync/BRANCH`, then lands) |
| Bring the monorepo's main back into local main | `py scripts/workspace_sync.py land` (on local `main`, fast-forward only; deletes local branches already merged) |

Rules:

- Merge only with a merge commit (the script's `merge` does). A squash or rebase merge on GitHub breaks `land`.
- Commit before `send`; `send` refuses uncommitted changes. Sending a branch again adds the new commits to the same
  pull request.
- After merging, run `land` so local main matches GitHub, before starting the next branch.
- If `land` says local main has commits the monorepo does not, send them; never force anything.
- Leave `temp/workspace` alone; the script creates and updates it. Do not commit from it by hand.
- The token is `GITHUB_TOKEN` in `.env`; the script passes it to git and gh through the environment only.
