---
name: ssh-use-windows-openssh
description: "SSH to remote hosts (the cloud GPU cluster) with Windows OpenSSH, not Git Bash's ssh - the key's passphrase lives in the Windows agent"
metadata:
  node_type: memory
  type: reference
  originSessionId: 3bbbe582-d99a-4428-b85c-64040c182237
  modified: 2026-10-31T13:11:11.779Z
---

`~/.ssh/id_ed25519` has a passphrase, held by the Windows ssh-agent service. Git Bash's `ssh` can't reach that agent and fails with "Permission denied (publickey)" after "Server accepts key". Use `/c/Windows/System32/OpenSSH/ssh.exe` (and `scp.exe`) for any host on that key, such as the cloud GPU cluster (Host `gpu-cluster` in `~/.ssh/config`, user weyaisoft; its address has changed more than once, so read the config rather than a remembered IP). linux-host is different: it has its own key, `~/.ssh/ubuntu_pc`, with no passphrase.

**Why:** On 2026-10-30 I told owner I couldn't log in to the cluster, when I'd connected the day before; his reaction made clear it was a repeat.

**How to apply:** Before saying a host refuses your key, try Windows `ssh.exe` with `-o BatchMode=yes`.
