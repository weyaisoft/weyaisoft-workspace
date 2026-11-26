# Writes the cliproxy's address and token from ~/.claude/settings.json into proxy.env (mode 600) without printing them.
# (Reused from the 2026-11-21 skills live test.) Checks the address is the local cliproxy tunnel, never a provider.
import json, os, sys
target = sys.argv[1]
env = json.load(open(os.path.expanduser("~/.claude/settings.json")))["env"]
if env["ANTHROPIC_BASE_URL"].rstrip("/") != "http://127.0.0.1:18317":
    sys.exit("refusing: ANTHROPIC_BASE_URL is not the local cliproxy tunnel")
old = os.umask(0o077)
with open(target, "w") as f:
    for name in ("ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN"):
        f.write(f"{name}={env[name]}\n")
os.umask(old)
os.chmod(target, 0o600)
print("wrote", target, "with", 2, "names; mode", oct(os.stat(target).st_mode & 0o777))
