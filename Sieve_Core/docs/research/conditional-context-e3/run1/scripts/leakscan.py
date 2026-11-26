# leakscan.py <dir>: counts files under <dir> that contain the cliproxy token (read in memory, never printed).
import json, os, sys
tok = json.load(open(os.path.expanduser("~/.claude/settings.json")))["env"]["ANTHROPIC_AUTH_TOKEN"].encode()
hits = 0
for root, _, files in os.walk(sys.argv[1]):
    for f in files:
        try:
            if tok in open(os.path.join(root, f), "rb").read():
                hits += 1
                print("contains the token:", os.path.join(root, f))
        except OSError:
            pass
print("files with the token:", hits)
