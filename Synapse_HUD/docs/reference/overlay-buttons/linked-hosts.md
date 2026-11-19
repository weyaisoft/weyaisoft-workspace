# Linked hosts (Settings, Stack monitor, Cameras)

Read from Synapse_Overlay at 4323ca0. A linked host is not a key on a dock: it is a Settings list, a card in the stack
monitor and cameras in the Cameras panel, all fed by one worker in `synapse_overlay/host_agent/link.py`, and an agent
(`host_agent/agent.py`) that Set up installs on the host.

## 1. What the owner sees and does

In Settings, the Linked hosts group ("Other PCs running synapse-host, reached over SSH.") has one list, Linked hosts.
Each row is a machine: its name, then "SSH target: …, Agent port: …, Token: set|not set", an icon to Set up, edit and
remove, and under it a status line: "Not connected", "Setting up", "Connected (ok)", or why not ("the SSH tunnel could
not start: …", "Setup failed: …"). He adds a row (Name, SSH target, Agent port, Token), presses Set up, and the PC
installs and starts synapse-host there over his own SSH config. From then on the stack monitor's Resources tab has a
Linked hosts card with the machine's state, CPU, RAM, disks and GPU memory, and the host's cameras (his PS3 Eye on
linux-host shows as "PS3 Eye on linux-host") are in the Cameras panel like any other camera, their picture coming
through the SSH tunnel only while a window shows them.

## 2. Behaviour

### The setting

```
SETTING linked-hosts  (group linked_hosts: title "Linked hosts", icon "link",
                       description "Other PCs running synapse-host, reached over SSH.")
  list, at most 20 rows, default [], row label = name
  row fields:
    name        "Name"         ^[a-z0-9][a-z0-9-]{0,62}$                         required
    ssh_target  "SSH target"   ^([A-Za-z0-9._-]{1,64}@)?[A-Za-z0-9.-]{1,253}$    required
                help "user@host, or a host name from your SSH config."
    agent_port  "Agent port"   integer 1..65535                                  required
                help "synapse-host's port on that machine's loopback."
    token       "Token"        secret: never stored in the row; sealed (DPAPI) under
                               "linked-hosts/<name>/token"; said as set / not set
row ops (the owner's clicks in Settings):
  add:    the row checked by the schema; a token typed in is sealed under its name, else any old one under that
          name is deleted (a new row holds only the secrets typed into it)
  edit:   checked; a token typed in is sealed under the (new) name and the old name's deleted; a rename with no
          token typed moves the sealed token to the new name; a token field left empty keeps it
  remove: the row goes and its sealed token is deleted
  clear (row, label, field token): the row's token is deleted (asked once on the form)
  run (row, label, act):  the row's own control; only "setup" is offered
the row's line shows its fields but the name: "SSH target: <t>, Agent port: <p>, Token: set|not set"
```

### The row's status and Set up (cog extras and acts)

```
row_view(row):
  no link for row.name yet:                 status stopped  "Not connected";            acts [Set up]
  link.setup starts with "Setting up":      status starting "Setting up";               acts []
  link.status is a reply:                   status running  "Connected (<its state>)";  acts [Set up]
  else (no reply):                          status failed (if setup said "Setup failed…") else stopped,
                                            text = setup's words if failed else why (one line, at most 80); acts [Set up]
  Set up's icon "setup", tooltip "Set up <name>"

act(index, label, "setup")   (index and label must still name that row, else refused "row n is not <label> now")
  any other act: refused "<name>: <act> is not offered"
  under the lock: the row's link; if none, or its target or port changed, a new Link replaces it (the old one
  retired: a round still holding it opens no tunnel)
  already "Setting up" -> "already setting up"
  link.setup = "Setting up"; Set up runs on a thread of its own -> "setting up"

_setup(row) on its thread:
  the replaced link's ssh ended (off the lock)
  setup(row): ok -> "Set up; synapse-host is running"; OSError/ValueError/SubprocessError e -> "Setup failed: <e>"
  link.setup = that; its tunnel ended and its retry wait cleared (the next round opens it to the agent just started)
  log {linked_hosts: setup, host, result}; wake the worker

setup(row):
  token = the row's sealed token; none -> made here: 32 random bytes, url-safe
  for each step, run Windows' ssh.exe hidden (CREATE_NO_WINDOW), BatchMode=yes, ConnectTimeout=10,
      ServerAliveInterval=15, ServerAliveCountMax=2, "--", ssh_target, <command>, its input on stdin, 60 s at most:
    token: umask 077 && mkdir -p ~/.config/synapse-host && rm -f …/token && cat > ~/.config/synapse-host/token
           (stdin: token + "\n")
    port:  same folder, file env              (stdin: "SYNAPSE_HOST_PORT=<agent_port>\n")
    agent: mkdir -p ~/.local/share/synapse-host && cat > …/agent.py      (stdin: agent.py, line endings made LF)
    unit:  mkdir -p ~/.config/systemd/user && cat > …/synapse-host.service (stdin: the unit, LF)
    start: systemctl --user daemon-reload && enable && restart synapse-host.service && sleep 1 && is-active
    a step that times out -> ValueError "<step>: ssh did not finish in 60 s"
    exit not 0 -> ValueError "<step>: <ssh's last line of stderr, else stdout, one line, 160>" (never the token)
    after the token step, a token made here is sealed as the row's token
  nothing else on the host is changed
```

### The worker (LinkedHosts)

```
started with the service; a thread of its own, never the hub's tick
every 10 s (or at once when woken):
  _sync: links follow the rows (a removed or changed row's link retired: its ssh ended; a new row gets a link)
  for each link, in the rows' order:
    retired since _sync -> skip
    token = the row's sealed token; none -> status and cameras "no token yet (Set up, or enter the host's token)"
    _tunnel(link) says why not -> status and cameras = that
    status  = GET /status  (Bearer token), checked against overlay-status.v2
    cameras = GET /cameras (Bearer token), checked against overlay-host-cameras.v1 -> its "cameras" list
    a failed read while ssh has ended -> both "the SSH tunnel ended: <ssh's last stderr line>"
  a round that raises is logged {linked_hosts: refresh failed, reason}; the next round tries again
_read: no answer in 5 s -> "synapse-host did not answer <path>: <why>"
       fails its schema -> "its <path> does not fit <schema name> (<first error, 140>)"

_tunnel(link): None when its tunnel answers, else why
  retired -> "replaced by a new link"
  ssh running -> None
  ssh ended -> "the SSH tunnel ended: <said>" (failed now)
  failed less than 30 s ago -> "the SSH tunnel is down: <said>"
  start ssh.exe hidden: BatchMode options, ExitOnForwardFailure=yes, -N,
        -L 127.0.0.1:<a free local port>:127.0.0.1:<agent_port> -- <ssh_target>
        stdin and stdout to nothing, stderr kept (its last 2000 bytes, read on a thread)
    cannot start -> "ssh could not be started (<ssh path>): <error>"
    retired meanwhile -> ended, "replaced by a new link"
  wait up to 15 s: ssh ended -> "the SSH tunnel could not start: <said>"; the local port takes a connection -> None
  else ended, "the SSH tunnel did not open in time"
said = ssh's last stderr line (160), else "it said nothing"

close() (the service stopping): the worker ends, every link retired (its ssh ended)
```

### What the others read

```
hosts():          [(name, status reply or None, why not)] in the rows' order
setup_said(name): what its last Set up said, or None
cameras_found():  each camera of each link with a cameras reply, in the rows' order:
                  row {id: "<host id>.<camera id>", device: "<camera name> on <host>" (one line, 40), position usb,
                       kind (webcam | ps3eye), available true}
                  open {linked: host, camera: camera id}
                  host id = host when at most 44 characters, else its first 35, "-", 8 hex of its SHA-1
stream(host, camera): (local port, "/camera/<id>.mjpg", Bearer header); ReaderError "<host> is unreachable" when its
                  tunnel is not up, "<host> has no token" without one
```

### The stack monitor's Linked hosts card

```
CARD remote-hosts  tab resources, order 3, title "Linked hosts", kind hosts
  no snapshot yet -> "No data yet." (hint)
  no rows -> "No linked hosts. Add one in Settings, Linked hosts." (hint)
  each host, a row:
    replied:  label name, state its state, tone success if ok else warning,
              sub = host_text without the name: "CPU <n>%" · "RAM <u> of <t> GB" · "<mount> <free> of <total> GB free"
                    each disk · "<gpu>: <u> of <t> GB VRAM" (or "<gpu>: VRAM unknown") each GPU ·
                    "<part> unknown (<why>)" each part not read
    no reply: label name, state "unknown", tone warning, sub = why
the monitor's snapshot reads hosts() each refresh
```

The monitor also draws one status bar per linked host (host_bar: T3, agents, CPU, RAM, VRAM and the bell, beside this
PC's strip): `monitor.py:56`, `110-111`, `781-…`, `monitor.json` `host_bar`.

### Cameras

```
refresh: found += linked.cameras_found() (after this PC's USB cameras and the screens' cameras); merged into the
         cameras list as any found camera (named "<camera> on <host>", kept when gone, marked not available)
reader for a linked camera: LinkedReader(sink, stream(host, camera)):
  HTTP GET through the tunnel (10 s timeout); not 200 -> "synapse-host answered HTTP <code>: <body, 160>"
  not multipart/x-mixed-replace -> "synapse-host's stream is not multipart JPEG"
  each part after "--ffmpeg": its Content-length (1 .. 8 MB, else "… a part without a usable Content-length"),
  that many bytes published as one JPEG frame
  stop: the socket shut, which ends ffmpeg there; the connection closed in cleanup
feeds open a camera's reader only while a viewer is connected (and the mode allows it for screens), as every camera
```

### The agent (synapse-host, on the linked host)

```
python3, standard library only; listens on 127.0.0.1:<port> only; token from --token-file
  (default ~/.config/synapse-host/token): at least 32 characters, no spaces or controls, owner-only file, else exit 2
every request: Host header must be loopback (127.0.0.1, localhost, [::1], with any port) else 403 {"error":"refused"};
  Authorization "Bearer <token>" (constant-time compare) else 401 {"error":"refused"}; nothing logged per request
GET /status -> overlay-status.v2: state ok|degraded (degraded when cpu, ram, disks or gpus could not be read),
  version "1.1.0", uptime_s, detail "synapse-host on <hostname>[; not read: …]", resources:
    cpu_pct  since the last ask (/proc/stat)
    ram      used and total MB (/proc/meminfo, MemAvailable)
    disks    each real filesystem once (ext2/3/4, xfs, btrfs, zfs, f2fs, bcachefs, jfs, reiserfs, nilfs2) from
             /proc/mounts, free and total GB, at most 16; one this user may not read left out; another failure named
    gpus     each DRM card: product_name or "<vendor> <vendor id>:<device id>"; VRAM from amdgpu's sysfs, an NVIDIA
             card's from nvidia-smi (2 s); at most 8
    t3       this host's T3: version and uptime from server-runtime.json while its port answers; its threads
             (running, queued, waiting on the owner) from T3's API with a read-only token the agent gets itself
             (`t3 auth session issue --scope orchestration:read --label synapse-host --token-only`, on a thread,
             30 s, kept in ~/.config/synapse-host/t3-token 0600, asked again after a refusal, no sooner than 300 s)
    why      each part not read, with its reason
GET /cameras -> {"cameras": [{id, name, kind, usb}]}: each V4L2 capture device's first node (index 0) under
  /sys/class/video4linux, at most 16; on USB: id usb-<vid>-<pid>-<8 hex of SHA-1 of its USB port name>, kind ps3eye
  for 1415:2000 (named "PS3 Eye") else webcam (named its USB product or V4L2 name); not USB: id v4l-<8 hex>, webcam.
  Listing opens no camera.
GET /camera/<id>.mjpg -> 200 multipart/x-mixed-replace; boundary=ffmpeg from
  ffmpeg -hide_banner -loglevel error -nostdin -f v4l2 -i <node> -an -r 30 -f mpjpeg -q:v 5 pipe:1
  run only while this request is connected; one at a time per camera (409 "the camera is already streaming");
  404 "no such camera connected"; 503 "ffmpeg is not installed on <host>"; 502 when ffmpeg sends nothing;
  ended when Synapse closes the connection or ffmpeg sends nothing for 10 s (terminate, kill after 3 s)
anything else 404; any method but GET 405
synapse-host.service (systemd user unit): EnvironmentFile=%h/.config/synapse-host/env,
  ExecStart=/usr/bin/python3 %h/.local/share/synapse-host/agent.py --port ${SYNAPSE_HOST_PORT}
  --token-file %h/.config/synapse-host/token, Restart=on-failure, RestartSec=5, NoNewPrivileges=yes,
  WantedBy=default.target
```

### Agents

```
linked_host_set(name, ssh_target, agent_port 1024..65535)  (scope control, asked first):
  ask: "<Link | Change and set up again | Set up again> <name> (<ssh_target>, port <agent_port>)? Set up installs
       synapse-host there over your SSH config and starts it as your user service."
  on Approve: the row added, updated or unchanged (every check the registry's), then its Set up as the row's own
  control -> result {row: added|updated|unchanged, outcome: setting up|already setting up, host}
  no token is taken or given
monitor_get: hosts [{name, state or null, why, setup}]
```

### Settings and storage

```
linked-hosts            the list above, in the overlay's settings store
linked-hosts/<n>/token  sealed with DPAPI, never in a reply, a log or a page
links, tunnels, last replies, setup words: memory only (a restart starts them again; Set up is not run again)
on the host: ~/.config/synapse-host/{token, env, t3-token}, ~/.local/share/synapse-host/agent.py,
             ~/.config/systemd/user/synapse-host.service
```

## 3. Sources

- Link and worker: `synapse_overlay/host_agent/link.py:35-53` (ssh, options, times, setup steps), `:56-85` (port, argv,
  LF, host id, camera entry), `:88-128` (Link), `:145-203` (worker, sync, round), `:205-252` (tunnel, read),
  `:255-301` (hosts, setup_said, cameras_found, stream, row_view), `:304-364` (act, _setup, setup),
  `:367-417` (LinkedReader).
- Agent: `synapse_overlay/host_agent/agent.py:1-71` (what it answers, limits), `:93-348` (Host: resources, T3, status),
  `:351-398` (cameras), `:402-421` (ffmpeg), `:424-553` (server, auth, stream, watcher), `:557-652` (start, token
  files); unit `synapse_overlay/host_agent/synapse-host.service:1-15`.
- Setting: `schemas/overlay-settings.v1.schema.json:23` (group), `:258-268` (row), `:434` (list); row secrets
  `synapse_overlay/settings.py:876`, `:2518-2539`, `:2549-2579`, `:2638-2694`.
- Settings rows: extras and acts `synapse_overlay/cog.py:105-110`, `:165-169`, `:272-280`, `:474`, `:660-669`,
  `:864-872`; page `synapse_overlay/host/panel.html:2066-2117` (form, secret field, clear), `:2119-2149` (row,
  acts, status), `:873` (setup icon).
- Wiring: `synapse_overlay/main.py:365-369`, `:384`, `:425`.
- Monitor: `synapse_overlay/monitor/monitor.json:119` (card), `synapse_overlay/monitor/monitor.py:266-280`
  (host_text), `:334-340`, `:477`, `:1168-1186` (card); bars `:56`, `:110-111`, `:781-`; `monitor.json:78`.
- Cameras: `synapse_overlay/camera/cameras.py:185-186`, `:253-254`; `synapse_overlay/camera/finders.py:19`; feeds
  `synapse_overlay/camera/feeds.py:185-195`.
- Schemas: `schemas/overlay-status.v2.schema.json`, `schemas/overlay-host-cameras.v1.schema.json`;
  `synapse_overlay/schemas.py:26-27`, `:38`.
- Agents: `synapse_overlay/agent_tools.py:135-166`, `:189-206`; `synapse_overlay/service.py:566`, `:672-683`.
- Settled: archive REQ-0025, REQ-0032, ARC-0021, IMP-0015; the owner, 2026-11-14 (service.py:671): "agents link his
  machines; installing synapse-host is a permissions change".

## 4. What the HUD does not have yet

At main 83c3bf2f none of it: the Linked hosts group exists in Settings with no setting under it
(`data/seed/settings/settings.linked_hosts.json`), the stack monitor has no Linked hosts card, the cameras' finders
say linked hosts are not built (`synapse_hud/core/cameras/finders.py:20-21`), Settings lists have no row secrets and
no row status or controls, and there is no agent to install. Built on feat/linked-hosts (evidence:
`docs/evidence/linked-hosts/README.md`). Still not built, because what they rest on is not in the HUD:

- The per-host status bars (`host_bar`): the HUD has no status strip (`monitor-strip`) for them to sit beside.
- `monitor_get`'s hosts: the HUD has no `monitor_get` tool (stack-monitor.md, section 4).
- Built on hud/monitor-strip: the per-host status bars (`monitor.bar.host`, beside this PC's strip in `hud.bars`)
  and `monitor_get`'s hosts.
- The mode gate on a linked camera shown on screens: built on hud/camera-gate (cameras.md, section 4); windows view
  it whatever the mode.
