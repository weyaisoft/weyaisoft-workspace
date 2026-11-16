# Linked hosts: final run on the merged build

Build: branch final/linked-hosts at 48eaa689, which is feat/linked-hosts (beeb8992) with main (2959cc43) merged in:
bell and Mute, Lights, the dated rolling logs and crash log, Move to dock, the Docks list, a running script's Close
warning and the tooltip fixes. Every row of [the first run](../README.md) that ran in a VM was run again on this build.

## How it ran

Two throwaway VMs on linux-host, both removed afterwards:

- **Windows**: `synhud-lhfinal`, a disk fork of the project's base `synhud-win150` (150% scaling, Windows text size
  110, 1280 x 800) made with `tests/vm_host/host/fork.sh`; the merged build went in with `fresh.sh` (fresh database).
  Every click and key is hardware input through QEMU (`qclick.py`), every picture a QEMU screendump (`qshot.py`).
  The first run used a VM made at 100%; this one is at the owner's 150% and text size 110.
- **Linux**: an Ubuntu 24.04 `--kind vm` made with fleet_vm.py (systemd, OpenSSH with keys only, ffmpeg, a
  v4l2loopback "Test Camera" fed a test pattern). The merged build's own `core/linked.py`, cameras and monitor
  reader ran there against the machine itself over real ssh (`cua@localhost`). Stand-ins as before: creationflags
  (Windows-only, so 0) and DPAPI (a dict). Full run: [linux-host-run.txt](linux-host-run.txt).

As before, the two VMs cannot reach each other, so the Windows half runs up to the network (with the real ssh.exe
failing for real) and the Linux half from the network on.

## Steps

| # | Step | Result on the merged build | Evidence |
|---|---|---|---|
| S1 | Settings has the Linked hosts group (beside Attention and Voice from main) and list; a new row's form has Name, SSH target, Agent port, Token | PASS | [group](f03-group.png), [form](f05-filled.png) |
| S2 | Add: the row is stored without the token; the token is sealed under its name; the line says "Token: set" | PASS: store.settings holds `{"agent_port": 33830, "name": "linux-vm", "ssh_target": "cua@10.0.2.2"}`; `runtime/secrets/setting.linked_hosts_linux-vm_token.bin` unseals to what was typed; the typed token is in neither hud.db nor any log (0 hits) | [saved](f07-tunnel.png) |
| S3 | A row with no link yet: "Not connected" and its Set up | PASS (the renamed row, before its first round) | [renamed](f14-renamed.png) |
| S4 | Edit: the token field says "Set: leave empty to keep it", with its own clear | PASS | [edit](f12-edit.png) |
| S5 | Rename with the token left empty: the sealed token follows the name | PASS: the file became `setting.linked_hosts_linux-box_token.bin` and unseals to the same token; line still "Token: set" | [renamed](f14-renamed.png) |
| S6 | Clear the token (asked once): deleted; the row says "no token yet (Set up, or enter the host's token)" | PASS: "Clear Token? Click again to confirm", then the secrets folder was empty and the line "Token: not set"; the no-token words show on a row with no failed Set up (a row whose last Set up failed keeps that failure line, as row_view orders it) | [ask](f22-clearask.png), [no token](f25-notoken.png) |
| S7 | Remove a row (asked once): row, token and link go | PASS on Windows: "Remove lab-pc? Click again to confirm"; then a row holding a sealed token removed: store value `[]`, secrets folder empty, no ssh.exe left. On Linux its tunnel ended and its token went | [ask](f20-removeask.png), [removed](f26-removed.png), linux-host-run.txt |
| W1 | The worker starts Windows' ssh.exe hidden with BatchMode, ConnectTimeout, ServerAlive, ExitOnForwardFailure, `-N -L 127.0.0.1:<free>:127.0.0.1:<port> -- <target>` | PASS: `C:\Windows\System32\OpenSSH\ssh.exe -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=2 -o ExitOnForwardFailure=yes -N -L 127.0.0.1:49815:127.0.0.1:33830 -- cua@10.0.2.2`, parent pythonw.exe, main window handle 0; no window in any screendump | [tunnel](f07-tunnel.png) |
| W2 | A tunnel that cannot start or is down says why, from ssh's last line | PASS: "the SSH tunnel could not start: kex_exchange_identification: write: Connection refused", then "the SSH tunnel is down: …" | [tunnel](f07-tunnel.png), [card](f11-resources.png) |
| W3 | A tunnel that ends is said, and started again after retry_s | PASS (Linux): "the SSH tunnel ended: it said nothing", "the SSH tunnel is down" until retry_s, then answering again | linux-host-run.txt |
| W4 | /status and /cameras read with the token and checked against host-status.v2 and host-cameras.v1 | PASS (Linux): `{"state": "ok", "version": "1.1.0", …, "why": {"t3": "T3 is not set up here"}}` | linux-host-run.txt |
| U1 | Set up: the row says "Setting up" and offers no control meanwhile | PASS (a target that times out, so the state lasts long enough to see) | [setting up](f15-settingup.png) |
| U2 | Set up writes token, port, agent and unit over ssh (BatchMode), enables and starts the user unit; a token made here is sealed after the token step | PASS (Linux): "Set up; synapse-host is running", unit active, `token` and `env` mode 600, token file equals the sealed token | linux-host-run.txt |
| U3 | A failed Set up names the step and ssh's last line, never the token | PASS: "Setup failed: token: kex_exchange_identification: write: Connection refused", "Setup failed: token: ssh: connect to host 192.0.2.1 port 22: Connection timed out", "Setup failed: token: ssh: Could not resolve hostname lab-pc: No such host is known."; all three in linked.log, now dated lines (main's rolling logs); the token is in no log | [failed](f16-setupfailed.png), [lab-pc](f19-labpc.png) |
| U4 | After Set up: "Connected (ok)" | PASS (Linux) | linux-host-run.txt |
| M1 | The stack monitor's Resources tab ends with a Linked hosts card | PASS | [resources](f11-resources.png) |
| M2 | A host with no reply: "unknown", warning, the reason | PASS | [resources](f11-resources.png) |
| M3 | A host that replied: its state and "CPU 19% · RAM 0.6 of 3.8 GB · / 14.2 of 19.5 GB free · t3 unknown (T3 is not set up here)" | PASS (Linux, the card's reader) | linux-host-run.txt |
| C1 | The host's cameras join the cameras list as "<camera> on <host>", id `<host>.<camera id>`, position usb | PASS (Linux): "Test Camera on linux-vm", `linux-vm.v4l-ab7aa16c` | linux-host-run.txt |
| C2 | Listing opens no camera | PASS: no ffmpeg on the host after listing | linux-host-run.txt |
| C3 | A camera streams through the tunnel only while viewed; when the viewer goes the reader stops and ffmpeg there ends | PASS (Linux): 119 JPEG frames in 4 s, ffmpeg running on the host while viewed, none after | [frame](linux-stream-frame.jpg), linux-host-run.txt |
| A1 | The agent refuses a wrong token | PASS (Linux): HTTP 401 | linux-host-run.txt |
| T1 | linked_host_set asks first, in the overlay's words | PASS: 202 ask on `config.linked_hosts`; "Link a machine: Link lab-pc (cua@lab-pc, port 8852)? Set up installs synapse-host there over your SSH config and starts it as your user service." | [ask](f17-ask.png) |
| T2 | On the owner's Approve (a hardware click) the row is added and its Set up runs | PASS: `{"answer": "allow", "status": "done", "row": "added", "outcome": "setting up", "host": "lab-pc"}` | [lab-pc](f19-labpc.png) |

## The other panels, with the Linked hosts group present

Each opened from its key with a hardware click and shut by the same key: [Settings](p-settings.png),
[Services](p-services.png), [Stack monitor](p-monitor.png) (its Linked hosts card says "No linked hosts. Add one in
Settings, Linked hosts." once the rows are gone), [Cameras](p-cameras.png), [Layout](p-layout.png),
[Screens](p-screens.png), [Lights](p-lights.png) and the bell's [Attention](p-bell.png) panel. host.log had no
error or seed-upgrade line, there was no service.log (no start-up failure), and crash.log held only its start line.

## Not run, and why

- A Windows HUD linked to the Linux VM end to end (Connected row, card line and camera in the Windows panels): the
  VM host still keeps VMs from reaching each other, as in the first run.
- A real PS3 Eye: no USB camera can be passed to these VMs; the v4l2loopback camera took the agent's non-USB path.
- During T2 a second linked_host_set call raised a second ask, which was refused with a hardware click; only the first
  ask's grant was used.
