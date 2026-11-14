---
name: workspace-sync
description: Use before pushing, opening or merging a pull request, or pulling main, in Evo_Auth. This checkout keeps its own layout, while GitHub holds it as the Evo_Auth/ folder of the weyaisoft/weyaisoft-workspace monorepo. Plain git push, gh pr create and gh pr merge do not work here; scripts/workspace_sync.py does all three. Not for other projects in the monorepo.
---

# Workspace sync

Evo_Auth lives on GitHub as `Evo_Auth/` in the private monorepo
[weyaisoft/weyaisoft-workspace](https://github.com/weyaisoft/weyaisoft-workspace) (default branch `main`). The owner
keeps his local folder as it is: `D:\Projects\Evo_Auth`, project files at the root, local branch `main` (the line the monorepo's `main` is synced with). Git subtree
links the two; `scripts/workspace_sync.py` runs it through a hidden monorepo clone in `temp/workspace`.

| Step | Command |
|---|---|
| Open or update the pull request for a branch | `C:/Users/owner/.fleet/python/Scripts/python.exe scripts/workspace_sync.py send [BRANCH] --title "..." --body "..."` (default: the current branch; the PR's head is `sync/BRANCH`) |
| Merge it after review | `C:/Users/owner/.fleet/python/Scripts/python.exe scripts/workspace_sync.py merge BRANCH` (merge commit, deletes `sync/BRANCH`, then lands) |
| Bring the monorepo's main back into the local main | `C:/Users/owner/.fleet/python/Scripts/python.exe scripts/workspace_sync.py land` (on the local `main`, fast-forward only; deletes local branches already merged) |

Rules:

- The local line is `main`, not `master`, because Fleet's session-start clean-up deletes a local `master` once `origin` exists.
- Merge only with a merge commit (the script's `merge` does). A squash or rebase merge on GitHub breaks `land`.
- Commit before `send`; `send` refuses uncommitted changes. Sending a branch again adds the new commits to the same
  pull request.
- After merging, run `land` so the local main matches GitHub, before starting the next branch.
- If `land` says the local main has commits the monorepo does not, send them; never force anything.
- Leave `temp/workspace` alone; the script creates and updates it. Do not commit from it by hand.
- The token is `GITHUB_TOKEN` in `.env`; the script passes it to git and gh through the environment only.
- Fleet's memory names the project from the `origin` remote unless `FLEET_MEMORY_PROJECT` is set, and the script adds `origin` (the shared monorepo), so the memory project is pinned to `evo-auth` in `.claude/settings.json` (for worktrees, which have no `.env`) and in the main checkout's `.env`. Keep both pins.
