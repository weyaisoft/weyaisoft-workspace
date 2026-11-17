# The quickstart harness

The timed runs of TST-0255: an agent given only a quickstart page follows it in a clean VM, and the harness records how long the commands took, how many steps it reports, every command it ran that the page does not give, and the signed-in page's screenshot. It builds on `scripts/registry-harness` (the VM registry of IMP-0130). Nothing here runs on the Windows PC except the two `host-` scripts, which only call the fleet-vm skill.

## Run one

From `Evo_Auth/` of a clean checkout of the commit to test (the script archives `HEAD`), for one of `tanstack-server`, `tanstack-convex`, `nextjs-server`:

1. `bash scripts/quickstart-harness/host-start.sh <stack> <out folder>`, with `<out folder>` an absolute path outside the repository and outside any git worktree, such as `C:/Users/<you>/quickstart-runs/<stack>-<n>`. A run folder inside a worktree is lost when Fleet removes the worktree after a merge. Both host scripts take an absolute path (they resolve it with `cd` and `pwd`).
   - forks the prepared base VM `t3-9a590638-1`, puts this commit's `Evo_Auth/` in it, installs and builds it;
   - packs the five packages, starts Verdaccio (`scripts/registry-harness/config.yaml`: no proxy for `@evo-auth/*`), publishes the tarballs to it and makes it the VM's registry;
   - deletes the repository from the VM, so the agent cannot read it;
   - writes `<out folder>/prompt.md` and prints the VM's name.
2. Give an agent `prompt.md` and nothing else. It holds the page's text and how to drive the VM (`qs`). Start a fresh agent for each run.
3. When the agent has finished: `bash scripts/quickstart-harness/host-finish.sh <stack> <vm name> <the same out folder>`. It writes the record, copies the logs out and removes the VM. It exits 1 if Verdaccio's log shows an uplink request for an `@evo-auth` name, or shows no uplink request at all.

Each run gets its own VM. Run the same three steps three times per stack. When the three records exist:

`node scripts/quickstart-harness/summarize.mjs verdict <record1> <record2> <record3>` prints the median and every problem against the target of REQ-0238, and exits 1 if any.

## What each run leaves, in the out folder

- `record.json`: `commandSeconds` (the time commands were running, first command to the last screenshot, the agent's thinking left out), `spanSeconds` (the same span with thinking), `steps` (reported by the agent), `guesses`, `neverReady`, `shot`.
- `log/signed-in.png`: the screenshot of the signed-in page.
- `log/commands.tsv`: every command line, with its start and end time and exit status.
- `log/T1.out`, `T2.out`, `T3.out`: everything each terminal printed, so every prompt it met.
- `log/verdaccio.log`: the registry's log; `finish.txt` holds the uplink check.
- `log/report.json`: the agent's step count and note.

## How the numbers are made

- **Command time** is the union of the intervals in which a command ran. A server that never ends counts from its start to the time `qs wait` saw its ready line, so the agent has to wait for each server. A run where it did not is listed in `neverReady`, and the verdict rejects it. The browser's calls count too, so the sign-up is inside the time.
- **A guess** is a command line the agent typed that is not a line of a shell block on the page (the fenced blocks with no language), compared with spaces collapsed. `qs` calls are not guesses. A prompt the page names, such as Convex's choice of a local deployment, is answered with `qs keys` and is not a guess.
- **Steps** are what the agent reports with `qs report`. The target is 9 for the server stacks and 10 for Convex.
- **Each paste a single block** is read from the agent's transcript: it edits a file once per paste the page gives. The harness does not count it.

## Files

- `host-start.sh`, `host-finish.sh`: the PC side.
- `prepare.sh`, `finish.sh`, `qs`, `shell.bashrc`, `qs-browser.mjs`, `summarize.mjs`: the VM side, copied to `~/qs/bin`.
- `prompt-template.md`: the agent's brief, before the page is added.
