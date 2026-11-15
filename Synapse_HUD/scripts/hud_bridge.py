"""The MCP bridge's config files, made from the records (ARC-0008, IMP-0013).

  write     write bridge/hud.utcp.json (the UTCP config: the manual "hud" at the config record's port, the token and the
            agent's identity by variable name only) and .mcp.json (Claude Code's project entry) from data/seed
  check     exit 1 when either file differs from what write would make
  snippet   print the user-level entries for Claude Code and Codex, so agents in any repo can use the HUD
  install   --claude and/or --codex: add those entries to the owner's user-level configs (Claude Code through its own
            `claude mcp add-json --scope user`; Codex by appending to ~/.codex/config.toml after a backup). It only
            prints what it would do unless --write is given: writing outside the repo needs the owner's yes.

The bridge runs as `node <repo>/bridge/start.mjs` (bridge/node_modules from `npm ci --prefix bridge`). The token is
never in a file: Claude Code fills ${SYNAPSE_HUD_TOKEN} from its environment, Codex passes SYNAPSE_HUD_TOKEN through by
name (env_vars). The identity variables are those the provider records name (identity_env, target_env).
Run: .venv/Scripts/python.exe scripts/hud_bridge.py check
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SEED = ROOT / "data" / "seed"
UTCP_FILE = ROOT / "bridge" / "hud.utcp.json"
MCP_FILE = ROOT / ".mcp.json"
SERVER = "synapse-hud"
MANUAL = "hud"
TOKEN_VARIABLE = "SYNAPSE_HUD_TOKEN"
IDENTITY = "SYNAPSE_HUD_IDENTITY"
IDENTITY_LIST = "SYNAPSE_HUD_IDENTITY_ENV"
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def _load(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def port(seed=SEED):
    return _load(Path(seed) / "config" / "service.json")["fields"]["port"]


def identity_names(seed=SEED):
    """Every variable the provider records identify an agent by, in record order."""
    records = sorted((_load(f) for f in (Path(seed) / "providers").glob("*.json")),
                     key=lambda r: (r.get("order") or 0, r["id"]))
    names = []
    for r in records:
        for name in [*r["fields"]["identity_env"], r["fields"]["target_env"]]:
            if name and name not in names:
                names.append(name)
    return names


def utcp_config(at_port):
    return {
        "manual_call_templates": [{
            "name": MANUAL, "call_template_type": "http", "http_method": "GET",
            "url": f"http://127.0.0.1:{at_port}/utcp", "content_type": "application/json",
            "auth": {"auth_type": "api_key", "api_key": "Bearer ${" + TOKEN_VARIABLE + "}", "var_name": "Authorization",
                     "location": "header"},
            "headers": {"X-Synapse-Identity": "${" + IDENTITY + "}"}}],
        "tool_repository": {"tool_repository_type": "in_memory"},
        "tool_search_strategy": {"tool_search_strategy_type": "tag_and_description_word_match"}}


def claude_entry(start, names):
    """Claude Code's entry: ${VAR:-} is filled from Claude Code's own environment when it starts the bridge."""
    env = {TOKEN_VARIABLE: "${" + TOKEN_VARIABLE + ":-}", IDENTITY_LIST: ",".join(names)}
    env.update({name: "${" + name + ":-}" for name in names})
    return {"type": "stdio", "command": "node", "args": [start], "env": env}


def codex_toml(start, names):
    passed = ", ".join(json.dumps(n) for n in [TOKEN_VARIABLE, *names])
    return (f"[mcp_servers.{SERVER}]\ncommand = \"node\"\nargs = [{json.dumps(start)}]\nenv_vars = [{passed}]\n\n"
            f"[mcp_servers.{SERVER}.env]\n{IDENTITY_LIST} = {json.dumps(','.join(names))}\n")


def _text(value):
    return json.dumps(value, indent=2, ensure_ascii=False) + "\n"


def wanted(seed=SEED):
    names = identity_names(seed)
    return {UTCP_FILE: _text(utcp_config(port(seed))),
            MCP_FILE: _text({"mcpServers": {SERVER: claude_entry("bridge/start.mjs", names)}})}


def start_path():
    return (ROOT / "bridge" / "start.mjs").as_posix()


def write(out=print):
    for path, text in wanted().items():
        path.write_text(text, encoding="utf-8", newline="\n")
        out(f"wrote {path.relative_to(ROOT).as_posix()}")
    return 0


def check(out=print):
    stale = [p for p, text in wanted().items() if not p.is_file() or p.read_text(encoding="utf-8") != text]
    for p in stale:
        out(f"{p.relative_to(ROOT).as_posix()} differs from the records: run scripts/hud_bridge.py write")
    if not stale:
        out("bridge config matches the records")
    return 1 if stale else 0


def snippet(out=print):
    names = identity_names()
    out(f"Claude Code (user level): claude mcp add-json {SERVER} --scope user '<json below>'")
    out(json.dumps(claude_entry(start_path(), names)))
    out("")
    out("Codex (append to ~/.codex/config.toml):")
    out(codex_toml(start_path(), names))
    return 0


def install(claude, codex, do_write, out=print, home=Path.home()):
    names, code = identity_names(), 0
    if claude:
        entry = json.dumps(claude_entry(start_path(), names))
        exe = shutil.which("claude")
        if exe is None:
            out("Claude Code: the claude command is not on PATH")
            code = 1
        elif not do_write:
            out(f"Claude Code: would run claude mcp add-json {SERVER} --scope user with {entry}")
        else:
            done = subprocess.run([exe, "mcp", "add-json", SERVER, entry, "--scope", "user"], capture_output=True,
                                  text=True, creationflags=HIDDEN, stdin=subprocess.DEVNULL)
            out(f"Claude Code: exit {done.returncode} {(done.stdout or done.stderr).strip()[:300]}")
            code = code or done.returncode
    if codex:
        config = home / ".codex" / "config.toml"
        text = config.read_text(encoding="utf-8") if config.is_file() else ""
        if SERVER in tomllib.loads(text).get("mcp_servers", {}):
            out(f"Codex: {config} already has [mcp_servers.{SERVER}]; left as it is")
        elif not do_write:
            out(f"Codex: would append to {config}:\n{codex_toml(start_path(), names)}")
        else:
            if config.is_file():
                shutil.copy2(config, config.with_name(config.name + ".bak-synapse-hud"))
            with open(config, "a", encoding="utf-8", newline="\n") as f:
                f.write(("\n" if text and not text.endswith("\n\n") else "") + codex_toml(start_path(), names))
            out(f"Codex: appended [mcp_servers.{SERVER}] to {config} (backup beside it)")
    return code


def main(argv=None):
    parser = argparse.ArgumentParser(description="The MCP bridge's config files, made from the records.")
    parser.add_argument("command", choices=["write", "check", "snippet", "install"])
    parser.add_argument("--claude", action="store_true", help="install: Claude Code's user-level entry")
    parser.add_argument("--codex", action="store_true", help="install: Codex's user-level entry")
    parser.add_argument("--write", action="store_true", help="install: really write (needs the owner's yes)")
    args = parser.parse_args(argv)
    if args.command == "install":
        if not (args.claude or args.codex):
            parser.error("install needs --claude and/or --codex")
        return install(args.claude, args.codex, args.write)
    return {"write": write, "check": check, "snippet": snippet}[args.command]()


if __name__ == "__main__":
    sys.exit(main())
