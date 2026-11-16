# Linked hosts: VM evidence

Build: branch feat/linked-hosts at 8d63978b, checked step by step against
[linked-hosts.md](../../reference/overlay-buttons/linked-hosts.md). Overlay paths are Synapse_Overlay at 4323ca0.

## How it ran

Two throwaway VMs on linux-host, made, used and removed with fleet_vm.py only:

- **Windows** (Windows Server 2022, 1280 x 800 at 100%, made the long way: WebView2, the HUD's packages, this build):
  the HUD as the owner uses it. Every click and key is hardware input through QEMU's QMP (the project's
  `tests/vm_host/host/qclick.py`); every picture here is a QEMU screendump (`qshot.py`), not an in-guest capture.
- **Linux** (Ubuntu 24.04 `--kind vm`, systemd, OpenSSH with keys only, ffmpeg, a v4l2loopback "Test Camera" fed a
  test pattern): the linked host. The HUD's own `core/linked.py`, cameras and monitor reader were run there from this
  build against the machine itself over real ssh (`cua@localhost`), so Set up, the tunnel, the reads and the stream
  are the real ones. Stand-ins: the process start (creationflags is Windows-only, so 0) and DPAPI (a dict). Full run:
  [linux-host-run.txt](linux-host-run.txt).

The two VMs could not reach each other: the VM host gives each VM its own network namespace (pasta with
`--no-map-gw` and no TCP forwards) and lets guests out only to the internet on some ports, so a Windows VM cannot
open SSH to the Linux VM. So the Windows half proves everything on Windows up to the network (with the real ssh.exe
failing for real), and the Linux half proves everything from the network on. Not run end to end: a Windows HUD
showing "Connected", the Linux host's card line, and its camera in the Windows Cameras panel.

## Steps

| # | Step (linked-hosts.md) | Overlay | Result | Evidence |
|---|---|---|---|---|
| S1 | Settings has the Linked hosts group and list; a new row's form has Name, SSH target, Agent port, Token | `schemas/overlay-settings.v1.schema.json:23`, `:258-268`, `:434`; `host/panel.html:2066-2117` | PASS | [w03](w03-group.png), [w05](w05-filled.png) |
| S2 | Add: the row is stored without the token; the token is sealed (DPAPI) under its name; the line says "Token: set" | `settings.py:2552-2579`, `:2638-2652` | PASS: row in store.settings has name, ssh_target, agent_port only; `runtime/secrets/setting.linked_hosts_linux-vm_token.bin` unseals to what was typed; the token is in neither hud.db nor any log | [w06](w06-saved.png) |
| S3 | A row with no link yet: "Not connected" and its Set up | `link.py:287-293` | PASS | [w06](w06-saved.png) |
| S4 | Edit: token field says "Set: leave empty to keep it", with its own clear | `panel.html:2085-2097` | PASS | [w13](w13-edit.png) |
| S5 | Rename with the token left empty: the sealed token follows the name | `settings.py:2664-2670` | PASS: the file became `..._linux-box_token.bin`, line still "Token: set" | [w14](w14-renamed.png) |
| S6 | Clear the token (asked once): deleted; row says "no token yet (Set up, or enter the host's token)" | `settings.py:2518-2539`; `link.py:190-193` | PASS: secrets folder empty | [w21](w21-cleared.png) |
| S7 | Remove a row (asked once): row, token and link go | `settings.py:2673-2680`; `link.py:169-181` | PASS on Windows ([w19](w19-removed.png)); on Linux its ssh tunnel ended and its token went | linux-host-run.txt |
| W1 | The worker starts Windows' ssh.exe hidden: BatchMode, ConnectTimeout, ServerAlive, ExitOnForwardFailure, `-N -L 127.0.0.1:<free>:127.0.0.1:<port> -- <target>` | `link.py:35-39`, `:63-65`, `:218-222` | PASS: `ssh.exe -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=2 -o ExitOnForwardFailure=yes -N -L 127.0.0.1:49924:127.0.0.1:33678 -- linuxvm`; no window in any screendump | [w07](w07-tunnel.png) |
| W2 | A tunnel that cannot start or is down says why, from ssh's last line | `link.py:205-242`, `:103-105` | PASS: "the SSH tunnel is down: kex_exchange_identification: write: Connection refused" | [w07](w07-tunnel.png) |
| W3 | A tunnel that ends is said, and started again after retry_s | `link.py:213-217` | PASS (Linux): "the SSH tunnel ended: it said nothing", then answering again | linux-host-run.txt |
| W4 | /status and /cameras read with the token and checked against host-status.v2 and host-cameras.v1 | `link.py:198-200`, `:244-252` | PASS (Linux): `{"state": "ok", "version": "1.1.0", ..., "resources": {"cpu_pct", "ram", "disks", "gpus": [], "why": {"t3": "T3 is not set up here"}}}` | linux-host-run.txt |
| U1 | Set up: row says "Setting up" and offers no control meanwhile | `link.py:294-295`, `:304-322` | PASS | [w09](w09-setupfailed.png) |
| U2 | Set up writes token, port, agent and unit over ssh (BatchMode), enables and starts the user unit; a token made here is sealed after the token step | `link.py:44-53`, `:342-364`; `synapse-host.service` | PASS (Linux): "Set up; synapse-host is running", unit active, `~/.config/synapse-host/token` and `env` mode 600, token file equals the sealed token | linux-host-run.txt |
| U3 | A failed Set up names the step and ssh's last line, never the token | `link.py:331-332`, `:357-362` | PASS: "Setup failed: token: kex_exchange_identification: write: Connection refused"; "Setup failed: token: ssh: Could not resolve hostname lab-pc: No such host is known." in linked.log; the token is not in it | [w10](w10-setupfailed.png), [w17](w17-labpc.png) |
| U4 | After Set up: "Connected (ok)" | `link.py:296-298` | PASS (Linux) | linux-host-run.txt |
| M1 | The stack monitor's Resources tab ends with a Linked hosts card | `monitor/monitor.json:119` | PASS | [w12](w12-resources.png) |
| M2 | A host with no reply: "unknown", warning, the reason | `monitor.py:1182-1184` | PASS | [w12](w12-resources.png) |
| M3 | A host that replied: its state and "CPU 8% · RAM 0.6 of 3.8 GB · / 14.4 of 19.5 GB free · t3 unknown (T3 is not set up here)" | `monitor.py:266-280`, `:1179-1181` | PASS (Linux, the card's reader) | linux-host-run.txt |
| C1 | The host's cameras join the cameras list as "<camera> on <host>", id `<host>.<camera id>`, position usb | `link.py:72-85`, `camera/cameras.py:185-186` | PASS (Linux): "Test Camera on linux-vm", `linux-vm.v4l-ab7aa16c`; not seen in the Windows Cameras panel (VM isolation) | linux-host-run.txt |
| C2 | Listing opens no camera | `agent.py:17-18` | PASS: no ffmpeg on the host after listing | linux-host-run.txt |
| C3 | A camera streams through the tunnel only while viewed; when the viewer goes the reader stops and ffmpeg there ends | `link.py:367-417`; `agent.py:490-553`; `camera/feeds.py:185-195` | PASS (Linux): 119 JPEG frames in 4 s, ffmpeg running on the host while viewed, none after | [frame](linux-stream-frame.jpg), linux-host-run.txt |
| A1 | The agent refuses a wrong token | `agent.py:456-465` | PASS (Linux): HTTP 401 | linux-host-run.txt |
| T1 | linked_host_set asks first, in the overlay's words | `agent_tools.py:136-150` | PASS: "Link lab-pc (cua@lab-pc, port 8852)? Set up installs synapse-host there over your SSH config and starts it as your user service." | [w15](w15-ask.png) |
| T2 | On the owner's Approve (a hardware click) the row is added and its Set up runs | `agent_tools.py:152-166` | PASS: `{"row": "added", "outcome": "setting up", "host": "lab-pc"}` | [w16](w16-approved.png), [w17](w17-labpc.png) |

## Not run, and why

- A Windows HUD linked to the Linux VM end to end (Connected row, card line and camera in the Windows panels): the VM
  host keeps VMs from reaching each other or linux-host (above). Each half ran on the real thing.
- A real PS3 Eye (USB 1415:2000 named "PS3 Eye", kind ps3eye): no USB camera can be passed to these VMs; the
  v4l2loopback camera took the agent's non-USB path (`v4l-<8 hex>`, webcam).
- 150% scaling and Windows text size 110: the project's 150% base VM is made by forking with `cua` directly
  (`tests/vm_host/host/fork.sh`), which fleet_vm.py cannot do; this ran on a VM made with fleet_vm.py at 100%.
- Not built (linked-hosts.md, section 4): the per-host status bars (no status strip in the HUD), `monitor_get`'s hosts
  (no such tool), the mode gate for screens.
