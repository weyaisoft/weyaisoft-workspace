---
name: ops
description: Use before stopping, restarting or killing any process, service or job; before starting a long job, a model server or GPU work; before changing system, app or device settings on the owner's machines; before downloading or installing something, using an outside model service or renting a machine; and before choosing where outputs, credentials or builds are saved. Says what the owner's running work, screens, settings, GPUs and paid machines need from you, with operational examples. Server and VM commands are in fleet-server and fleet-vm; hidden process starts and which PC runs what are in owner-machine.
---

# Ops on the owner's machines

Treat shared compute hosts as production resources. Avoid disrupting unrelated workloads, displays, settings or GPU allocations.

## Running work

- Never stop, kill or restart a process you did not start or were not asked to stop. That holds for reviewers
  too. If something running is in your way, ask, saying what you want to stop and why.
- When a change needs an app restart, finish every change first so one restart covers them.
- Stop a GPU model server through its own stop command or endpoint, never a force-kill.
- Before moving data a running service uses, ask, copy it, check the copy, then switch.

## Screens and windows

- Open nothing on the owner's screen: no editor, browser or app window, and nothing that brings itself to the
  front. Ask before putting anything on a display he may be using.

## Settings and devices

- Change only the setting of the thing you are working on. Never change the desktop resolution, the display or
  another app's config to make yours fit.
- Before changing an app's or device's config, save the old values. Check the app still works afterwards; if it
  broke, put the old values back yourself.
- After changing a device (a phone over ADB, a TV, a headset), check for effects beyond the one you meant and undo
  them.
- Before giving the owner steps for a browser or device, check which machine it is on.
- A test that needs a machine changed or driven runs in a VM through fleet-vm. Don't hand it to the owner as steps.

## GPUs

- Follow the owner's layout of which model runs on which card. After starting a server, check which card it
  landed on (nvidia-smi, rocm-smi or the server's log).
- Put each job on a card with enough free memory for it. Split a long job across both cards when it can run in
  parallel. Use an idle GPU, not the CPU the owner is working on.
- Guard GPU work so it cannot take the PC down: one job per card, memory caps set, graceful stops.
- Start training or extra model servers only when the owner asks for them, and only the ones he named.

## Use what the owner already has

- Before downloading, installing or paying for something, check what he has: his other PC, existing installs,
  local models, free GPUs.
- Model calls run on the subscription through agents (T3 sub-agents inside T3), never on a provider API key from a
  `.env`.

## Paid and rented machines

- Prepare before the rented time starts: the address checked, the model build checked against the GPUs it will run
  on, the weights already downloaded or small enough to fetch in the window.
- Keep a paid machine busy on the task or release it. Never leave one idle.

## Long jobs

- Start long jobs (servers, watchers, builds, embedding, indexing) as a background task, never in the foreground.
  If the project has a launch skill or script, use it.
- Before starting, tell the owner how big the job is (item count, measured rate) and skip work already done.

## Where things are kept

- Lasting outputs such as reports and analyses go in the repo or another folder that is not cleaned. Temp and
  scratch are for throwaway files.
- Credentials go in the project's secret store (its `.env` or the system keyring), never in temp.
- Builds and caches go where the owner said (the drive or folder he named).

## Always-on rules

- Obtain approval before using an interactive display or interrupting another workload.
- Verify GPU assignments, memory limits and graceful shutdown procedures.
- Prepare rented compute before use and release idle capacity.
- Use isolated VMs for machine-level testing.
- Check existing resources before installing software or incurring costs.
- Verify the target host before giving operational instructions.
- Keep durable outputs and credentials in approved locations.
- Use the designated launcher for long-running jobs and start only authorised workloads.

## Children

Each child is its own skill. The reminder hook names it when its moment comes; a child marked "turn end" is named by the turn-end reply check, and one marked "repeat" once a hook counts repeats. Until that check is live, load the child yourself at that moment.

- `ops-restart`: stopping, killing or restarting a process, service, container or task (kill, pkill, taskkill,
  Stop-Process, systemctl, docker stop or restart, TaskStop, T3's task cancel). Whose it is, one restart, his config.

Shared children named after another skill that also hold this skill's lessons:

- `prd-spec-plan` (turn end): the reply proposes a plan. Only the app's own setting, a backup, one restart.
