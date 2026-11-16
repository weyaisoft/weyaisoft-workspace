"""Providers (ARC-0009, REQ-0010, BRN-0013): what differs per agent host, from the provider records.

Identity. The bridge launcher (bridge/start.mjs) sends X-Synapse-Identity on GET /utcp: base64url JSON
{env: {NAME: value}, repo}, the agent's own environment variables the provider records name, and its working folder.
identify() checks it and picks the agent's host: the first provider record (by order, then id) whose identity_env are
all set; the answer goes to the value of its target_env, which must match its target_pattern. The server echoes the
checked identity, re-encoded, into every tool's call template, so each call from that bridge carries it. The header is
the agent's own claim, trusted for where its answers go as the old overlay trusted reply_to: an answer goes to the
thread or pane claimed by the call that made the ask, bound then and never changed by a later header; the line names
the asking agent (its principal name), so an answer that reaches the wrong thread shows whose it is. A principal's
answer_to (set only by the owner with scripts/hud_tokens.py issue --answer-to) overrides the claim when present. Who calls
is always the token's caller, and only that caller's own asks are ever sent.

Answer-back. When a call answers ask, the server calls asked(). When the owner answers on the trusted surface,
core/answers.py calls answered(): if the asking agent's host has an answer capability, one delivery is queued for that
ask. step() works the queue with no lock held while a host command runs: a host whose ready_statuses is [] queues the
line itself (T3: the thread's next turn), so it is sent at once; otherwise it is held until the agent's status is
ready (herdr: idle or done). A send that timed out is not sent again until arrived() says it never got there (the line
is not in the host's whole recent history); when the host can no longer show whether, it is dropped, never sent twice.
Each ask is delivered once; the line carries the answer, the ask id and the asking agent's name, never the grant, which the agent collects once
through the answer tool. An attention item's answer line (core/attention.py's words) goes the same way, to the thread
the poster's identity claimed when it posted, kept with the item (item_answered); its outcome is told back to the item. A host with no answer capability (Claude Code, Codex alone) gets nothing sent: its agent
waits through the answer tool.

Only provider records in store.principals owned by owner or synapse are used, because their command is run. Every
host command runs hidden (CREATE_NO_WINDOW), with shell off and its own arguments only, and without the HUD's own
variables (SYNAPSE_HUD_*, hud_*: the token); at its timeout its whole process tree is ended. The adapters are the code capabilities the records name: t3.thread_send and t3.thread_show (t3 thread
send, t3 thread show --json), herdr.agent_prompt and herdr.agent_get (herdr agent prompt, get and read).
"""
from __future__ import annotations

import base64
import binascii
import json
import os
import re
import subprocess
import threading
import time
from pathlib import Path

from ..core.programs import end_tree
from . import tokens

STORE = "store.principals"
OWNERS = ("owner", "synapse")
HEADER = "X-Synapse-Identity"
HEADER_MAX = 8192
ENV_NAME = re.compile(r"^[A-Z][A-Z0-9_]{0,63}$")
PRINTABLE = re.compile(r"^[^\x00-\x1f\x7f]*$")
VALUE_MAX, REPO_MAX, ENV_MAX = 400, 400, 32
ARRIVED_SCAN = 20  # T3 messages read back to find a line whose send timed out.
HERDR_LINES = 200  # herdr pane lines read back for the same.
UNTOLD = "untold"  # arrived(): the host's turn is over and what it shows cannot tell whether the line got there.
BATCH = (".cmd", ".bat")
CMD_SPECIAL = re.compile(r'[\x00-\x1f"%!^&|<>()]')  # What cmd.exe reads in a batch file's arguments, quoted or not.
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
TIMED_OUT = "timed out"
WITHHELD = ("SYNAPSE_HUD_", "HUD_")  # The token's variables (start.mjs copies it to hud_*): never passed to a host.


class IdentityError(ValueError):
    pass


def agent_name(caller):
    """The principal name a caller (owner or <type>:<name>) calls as: what an answer line names."""
    return caller.partition(":")[2] or caller


# Running host commands.

def run_hidden(argv, stdin, timeout, env=None):
    """(exit code, stdout, stderr) of one hidden command; (TIMED_OUT, "", "") when it gave no answer in time, after its
    whole process tree is ended; (None, "", reason) when it could not be started. A batch file (.cmd, .bat) runs
    through cmd.exe, which reads its own syntax in the arguments however they are quoted, so it is not started with an
    argument holding any of cmd's special characters. env: variables set for this command on top of the HUD's own."""
    if str(argv[0]).rstrip(" .").lower().endswith(BATCH) and any(CMD_SPECIAL.search(str(a)) for a in argv[1:]):
        return None, "", "not started: an argument holds characters cmd.exe would read as its own"
    try:
        env = {**{k: v for k, v in os.environ.items() if not k.upper().startswith(WITHHELD)}, **(env or {})}
        proc = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env,
                                shell=False, creationflags=HIDDEN | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
    except OSError as e:
        return None, "", f"could not be started: {type(e).__name__}"
    try:
        out, err = proc.communicate((stdin or "").encode("utf-8"), timeout=timeout)
    except subprocess.TimeoutExpired:
        end_tree(proc.pid, True, 5)  # Only processes it started (programs.py's walk), never taskkill /T.
        try:
            proc.communicate(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
        return TIMED_OUT, "", ""
    return proc.returncode, out.decode("utf-8", "replace"), err.decode("utf-8", "replace")


# Starting a host's own program directly, from the launcher the host maintains (a record's command.direct).

LAUNCHER_MAX = 16384
_CMD_PATH = r'"([^"%]*(?:%%[^"%]*)*)"'  # A quoted path as T3 writes it: a % is doubled, a " cannot occur.
_SET = re.compile(r'set "([A-Za-z_][A-Za-z0-9_]*)=([^"%]*(?:%%[^"%]*)*)"')
_LAUNCHER_LINES = tuple(re.compile(p) for p in (
    r"", r"@echo off", r"setlocal EnableExtensions DisableDelayedExpansion", r":run", r"exit /b 127",
    r'set "t3_exit=%ERRORLEVEL%"', r"exit /b %t3_exit%", r"echo [^%&|<>^\"]* 1>&2",
    r"chcp 65001 >nul", r"chcp %t3_codepage% >nul",
)) + (re.compile(re.escape('for /f "tokens=2 delims=:." %%c in (\'chcp\') do set "t3_codepage=%%c"')),)


class LauncherError(Exception):
    pass


def _unescape(text):
    return text.replace("%%", "%")


def _present(path):
    """A file, or a path inside an .asar archive (T3's script is server.asar\\apps\\server\\dist\\bin.mjs, which
    Electron reads from the archive) whose archive file is there."""
    if os.path.isfile(path):
        return True
    parts = Path(path).parts
    for i, part in enumerate(parts):
        if part.lower().endswith(".asar") and os.path.isfile(os.path.join(*parts[:i + 1])):
            return i < len(parts) - 1
    return False


def read_launcher(path, direct, environ):
    """(argv, env) that start the host's own program as its launcher does: the program and script from the launcher's
    run line, the variables it sets (direct["env"]; one it sets only when not defined is left to the HUD's own).
    Read strictly: a launcher that is not the one the host writes (direct["marker"]), holds a line or a variable not
    known, or names a program that is missing raises LauncherError, in plain words, and nothing is started."""
    path = str(path)
    fix = ("open the T3 Code app once so it writes its launcher again, or correct the provider record's command "
           "(Settings, T3 Code)")
    try:
        with open(path, "rb") as f:
            raw = f.read(LAUNCHER_MAX + 1)
        text = raw.decode("utf-8")
    except (OSError, UnicodeDecodeError):
        raise LauncherError(f"T3 Code's launcher {path} cannot be read: {fix}") from None
    if len(raw) > LAUNCHER_MAX:
        raise LauncherError(f"T3 Code's launcher {path} is not the file T3 Code writes: {fix}")
    marker, names = direct["marker"], set(direct["env"])
    seen, run_lines, exists, env, defined = False, [], [], {}, set()
    for line in text.splitlines():
        if line == "rem " + marker:
            seen = True
        elif any(p.fullmatch(line) for p in _LAUNCHER_LINES):
            pass
        elif (m := re.fullmatch(_CMD_PATH + " " + _CMD_PATH + r" %\*", line)):
            run_lines.append((_unescape(m[1]), _unescape(m[2])))
        elif (m := re.fullmatch(r"if exist " + _CMD_PATH + " goto run", line)):
            exists.append(_unescape(m[1]))
        elif (m := re.fullmatch(r"(if not defined ([A-Za-z_][A-Za-z0-9_]*) )?" + _SET.pattern, line)) \
                and (not m[1] or m[2] == m[3]):
            if m[3] not in names:
                raise LauncherError(f"T3 Code's launcher {path} sets {m[3]}, which the provider record does not list: "
                                    f"{fix}")
            env[m[3]] = _unescape(m[4])
            if m[1]:
                defined.add(m[3])
        else:
            raise LauncherError(f"T3 Code's launcher {path} has a line this HUD does not know: {fix}")
    if not seen or len(run_lines) != 1 or exists != [run_lines[0][0]] or names - set(env):
        raise LauncherError(f"T3 Code's launcher {path} is not the file T3 Code writes: {fix}")
    exe, entry = run_lines[0]
    if not (os.path.isabs(exe) and os.path.isabs(entry)) or exe.rstrip(" .").lower().endswith(BATCH):
        raise LauncherError(f"T3 Code's launcher {path} does not start a program directly: {fix}")
    if not (os.path.isfile(exe) and _present(entry)):
        raise LauncherError(f"T3 Code has moved or been removed (its launcher {path} names a program that is not "
                            f"there): {fix}")
    return [exe, entry], {k: v for k, v in env.items() if k not in defined or k not in environ}


def _clip(text):
    return " ".join(str(text or "").split())[-200:]


# Adapters: send -> True sent, False refused (with why), None timed out (it may have arrived); arrived -> True, False
# (never got there: send again) or None (cannot tell yet); status -> the host's own word, or None.

class T3:
    def __init__(self, run):
        self.run = run

    def _show(self, cmd, target, messages, timeout):
        code, out, _ = self.run([*cmd, "thread", "show", "--json", "--messages", str(messages), target], "", timeout)
        if code != 0:
            return None
        try:
            shown = json.loads(out)
            thread = shown["thread"]
        except (ValueError, KeyError, TypeError):
            return None
        if not isinstance(thread, dict) or thread.get("threadId") != target:
            return None
        return shown

    def send(self, cmd, target, text, timeout):
        code, _, err = self.run([*cmd, "thread", "send", target, "-"], text, timeout)  # The line goes on stdin.
        if code == TIMED_OUT:
            return None, "t3 gave no answer in time"
        return (True, None) if code == 0 else (False, f"t3 exited {code}: {_clip(err)}")

    def arrived(self, cmd, target, text, timeout):
        shown = self._show(cmd, target, ARRIVED_SCAN, timeout)
        if shown is None or not isinstance(shown.get("messages"), list):
            return None
        if any(isinstance(m, dict) and m.get("role") == "user" and isinstance(m.get("text"), str)
               and m["text"].strip() == text.strip() for m in shown["messages"]):
            return True
        if shown["thread"].get("activeRunId"):
            return None  # Busy: it may still hold the line queued.
        return False if len(shown["messages"]) < ARRIVED_SCAN else UNTOLD  # The whole thread was read, or not.

    def status(self, cmd, target, timeout):
        shown = self._show(cmd, target, 1, timeout)
        if shown is None:
            return None
        return "running" if shown["thread"].get("activeRunId") else "idle"


class Herdr:
    def __init__(self, run):
        self.run = run

    def _result(self, out):
        try:
            result = json.loads(out)["result"]
            return result if isinstance(result, dict) else None
        except (ValueError, KeyError, TypeError):
            return None

    def send(self, cmd, target, text, timeout):
        code, _, err = self.run([*cmd, "agent", "prompt", target, text], "", timeout)
        if code == TIMED_OUT:
            return None, "herdr gave no answer in time"
        return (True, None) if code == 0 else (False, f"herdr exited {code}: {_clip(err)}")

    def arrived(self, cmd, target, text, timeout):
        """Asked only once the agent's turn has ended (the record's ready_statuses). The line is searched for with
        whitespace evened out (a TUI wraps and indents it); it never got there only when herdr showed the pane's whole
        recent history (fewer lines than asked for), else it may have scrolled out of reach."""
        code, out, _ = self.run([*cmd, "agent", "read", target, "--source", "recent-unwrapped", "--lines",
                                 str(HERDR_LINES)], "", timeout)
        if code != 0:
            return None
        result = self._result(out)
        shown = result.get("read", {}).get("text") if result else out  # JSON when herdr answers so, else the text.
        if not isinstance(shown, str):
            return None
        if " ".join(text.split()) in " ".join(shown.split()):
            return True
        return False if len(shown.splitlines()) < HERDR_LINES else UNTOLD

    def status(self, cmd, target, timeout):
        code, out, _ = self.run([*cmd, "agent", "get", target], "", timeout)
        result = self._result(out) if code == 0 else None
        agent = result.get("agent") if result else None
        status = agent.get("agent_status") if isinstance(agent, dict) else None
        return status if isinstance(status, str) else None


ANSWER = {"t3.thread_send": T3, "herdr.agent_prompt": Herdr}
STATUS = {"t3.thread_show": T3, "herdr.agent_get": Herdr}


class Providers:
    def __init__(self, store, permissions, run=run_hidden, environ=None, clock=time.monotonic,
                 emit=lambda line: None):
        self.store, self.permissions, self.run, self.clock, self.emit = store, permissions, run, clock, emit
        self.environ = dict(os.environ if environ is None else environ)
        self.lock = threading.Lock()
        self.asks = {}  # ask_id -> {caller, token, identity}: the claim made with the ask, while the owner has not answered
        self.queue = {}  # ask_id or item-<id> -> {caller, token, provider, target, text, unsure, due}
        self.outcomes = []  # Called with (key, outcome, why) when a delivery ends: sent, failed or dropped.
        self.wake, self.stopping, self.thread = threading.Event(), threading.Event(), None

    # Records.

    def records(self):
        found = [r for r in self.store.nodes("provider") if r["parent_id"] == STORE and r["owner"] in OWNERS]
        return sorted(found, key=lambda r: (r.get("order") or 0, r["id"]))

    def record(self, provider_id):
        return next((r for r in self.records() if r["id"] == provider_id), None)

    def command(self, record):
        cmd = record["fields"]["command"]
        if cmd is None:
            return None
        named = self.environ.get(cmd["env"]) if cmd["env"] else None
        return [named] if named else [os.path.expandvars(part) for part in cmd["argv"]]

    def launch(self, record):
        """(command, run, why): what runs a record's host command, and how. A record whose command has `direct` starts
        the host's own program from the launcher command names (read_launcher), so an argument reaches it without a
        batch file; without it, command is the program itself. command is None, with why in plain words, when there
        is nothing to run."""
        cmd = self.command(record)
        if cmd is None:
            return None, self.run, "the provider record names no command"
        direct = record["fields"]["command"].get("direct")
        if not direct:
            return cmd, self.run, None
        try:
            argv, env = read_launcher(cmd[0], direct, self.environ)
        except LauncherError as e:
            return None, self.run, str(e)
        return argv, (lambda a, stdin, timeout: self.run(a, stdin, timeout, env=env)) if env else self.run, None

    # Identity.

    def identify(self, header):
        """The checked identity for an X-Synapse-Identity header: {provider, target, repo, env, header}. Errors name
        the field and rule, never a value."""
        if not isinstance(header, str) or not 0 < len(header) <= HEADER_MAX:
            raise IdentityError(f"{HEADER} is base64url JSON of at most {HEADER_MAX} characters")
        try:
            sent = json.loads(base64.urlsafe_b64decode(header + "=" * (-len(header) % 4)).decode("utf-8"))
        except (binascii.Error, UnicodeDecodeError, ValueError):
            raise IdentityError(f"{HEADER} is base64url JSON") from None
        if not isinstance(sent, dict) or set(sent) - {"env", "repo"}:
            raise IdentityError(f"{HEADER} holds only env and repo")
        env, repo = sent.get("env", {}), sent.get("repo")
        if not isinstance(env, dict) or len(env) > ENV_MAX:
            raise IdentityError(f"{HEADER} env is an object of at most {ENV_MAX} variables")
        for name, value in env.items():
            if not ENV_NAME.match(name):
                raise IdentityError(f"{HEADER} env names are upper case variable names")
            if not isinstance(value, str) or not 0 < len(value) <= VALUE_MAX or not PRINTABLE.match(value):
                raise IdentityError(f"{HEADER} env.{name} is printable text of 1 to {VALUE_MAX} characters")
        if repo is not None and (not isinstance(repo, str) or len(repo) > REPO_MAX or not PRINTABLE.match(repo)):
            raise IdentityError(f"{HEADER} repo is printable text of at most {REPO_MAX} characters")
        record = next((r for r in self.records() if all(env.get(n) for n in r["fields"]["identity_env"])), None)
        target = None
        if record is not None and record["fields"]["target_env"]:
            target = env.get(record["fields"]["target_env"])
            pattern = record["fields"]["target_pattern"]
            if target is not None and pattern and not re.fullmatch(pattern, target):
                raise IdentityError(f"{HEADER} env.{record['fields']['target_env']} does not match {record['id']}'s "
                                    f"target_pattern")
        canonical = base64.urlsafe_b64encode(json.dumps({"env": env, "repo": repo}, sort_keys=True,
                                                        separators=(",", ":")).encode("utf-8")).decode("ascii")
        return {"provider": record["id"] if record else None, "target": target, "repo": repo, "env": env,
                "header": canonical.rstrip("=")}

    def live(self, caller, token=None):
        """caller's live principal record; with token (the token_sha256 an ask was made under), only while that token
        is still the one issued, so a token revoked or issued again since the ask gets nothing."""
        record = tokens.record_for(self.store, caller)
        return record if record is not None and token in (None, record["fields"]["token_sha256"]) else None

    def destination(self, caller, identity, token=None):
        """(provider id, target) an answer to caller goes to: its live principal record's answer_to when set, else the
        thread or pane identity claims; None when the caller (or the token the ask was made under) is no longer live
        or neither names one."""
        record = self.live(caller, token)
        if record is None:
            return None
        answer_to = record["fields"].get("answer_to")
        if answer_to:
            return answer_to["provider"], answer_to["target"]
        if identity and identity.get("provider") and identity.get("target"):
            return identity["provider"], identity["target"]
        return None

    # Answer-back.

    def asked(self, ask_id, caller, identity, token):
        """A call by caller, made with the token whose SHA-256 is token, from the agent identity names, is waiting for
        the owner on ask_id. The claim is bound here, once: only caller's own pending ask, made with its live token, is
        recorded, and never again with another identity."""
        pending = self.permissions.pending()  # Read before our lock; asks that ended unanswered are dropped here.
        record = self.live(caller, token)
        with self.lock:
            for gone in [k for k in self.asks if k not in pending]:
                del self.asks[gone]
            if record is not None and ask_id in pending and pending[ask_id]["caller"] == caller:
                self.asks.setdefault(ask_id, {"caller": caller, "token": token, "identity": identity})

    def answered(self, caller, ask_id, answer):
        """the owner answered ask_id (core/answers.py's listener): queue one delivery when the asker's host takes one."""
        with self.lock:
            asked = self.asks.pop(ask_id, None)
        if asked is None or asked["caller"] != caller:
            return
        where = self.destination(caller, asked["identity"], asked["token"])
        record = self.record(where[0]) if where else None
        if record is None or record["fields"]["answer_capability"] not in ANSWER:
            return  # No answer-back for this host: the agent waits through the answer tool.
        text = (record["fields"]["answer_text"].replace("{agent}", agent_name(caller)).replace("{answer}", answer)
                .replace("{ask_id}", ask_id))
        self._queue(ask_id, caller, asked["token"], record["id"], where[1], text)

    def item_answered(self, item, line, unsure=False):
        """the owner answered (or let expire) an attention item whose poster's identity claimed a thread when it posted
        (core/attention.py's listener): its line goes there once, as an ask's answer does, only while the token it was
        posted with is still the poster's live one (answer_to, when the owner set one, wins). Its outcome comes back to
        the item through the outcome listeners (key item-<id>), unsure included, so a line still pending is queued
        again at the next start (Attention.resend; unsure: a send timed out, so whether it arrived is asked first)."""
        f = item["fields"]
        reply, key = f.get("reply") or {}, "item-" + item["id"].rpartition(".")[2]
        where = self.destination(item["owner"], reply, f.get("token_sha256"))
        record = self.record(where[0]) if where else None
        if record is None or record["fields"]["answer_capability"] not in ANSWER:
            self._told(key, "dropped", "no thread to send it to: read it with attention_get")
            return
        self._queue(key, item["owner"], f.get("token_sha256"), record["id"], where[1], line, unsure)

    def _queue(self, key, caller, token, provider, target, text, unsure=False):
        with self.lock:
            if key in self.queue:
                return
            self.queue[key] = {"caller": caller, "token": token, "provider": provider, "target": target,
                               "text": text, "unsure": unsure, "due": self.clock()}
        self.wake.set()

    def _told(self, key, outcome, why=None):
        for listener in list(self.outcomes):
            try:
                listener(key, outcome, why)
            except Exception:  # noqa: BLE001 - a listener's fault never stops a delivery.
                pass

    def title(self, provider_id, target):
        """The thread's title as its host reports it (T3: t3 thread show), for the attention panel's groups; None
        when the host has none or cannot say."""
        record = self.record(provider_id)
        if record is None or not target:
            return None
        adapter, (cmd, run, _) = STATUS.get(record["fields"]["status_capability"]), self.launch(record)
        if adapter is not T3 or cmd is None:
            return None
        shown = T3(run)._show(cmd, target, 1, record["fields"]["timeout_s"])
        title = (shown or {}).get("thread", {}).get("title")
        return " ".join(title.split())[:200] or None if isinstance(title, str) else None

    def status(self, caller, identity):
        """The agent's status: waiting (on the owner) while one of its asks is open, else its host's (working, done,
        waiting or unknown), else unknown."""
        pending = self.permissions.pending()
        with self.lock:
            mine = [k for k, v in self.asks.items() if v["caller"] == caller and v["identity"] == identity]
        if any(k in pending for k in mine):
            return "waiting"
        where = self.destination(caller, identity)
        record = self.record(where[0]) if where else None
        if record is None:
            return "unknown"
        return self._host_status(record, where[1])

    def _host_status(self, record, target):
        f = record["fields"]
        adapter, (cmd, run, _) = STATUS.get(f["status_capability"]), self.launch(record)
        if adapter is None or cmd is None or not target:
            return "unknown"
        word = adapter(run).status(cmd, target, f["timeout_s"])
        return f["status_map"].get(word, "unknown") if word else "unknown"

    def step(self):
        """Work every due delivery once; returns {ask_id: outcome} (sent, held, unsure, failed, dropped)."""
        now = self.clock()
        with self.lock:
            due = {k: dict(v) for k, v in self.queue.items() if v["due"] <= now}
        outcomes = {}
        for ask_id, d in due.items():
            outcome, why = self._deliver(d)
            outcomes[ask_id] = outcome
            record = self.record(d["provider"])
            recheck = record["fields"]["recheck_s"] if record else 15
            with self.lock:
                if outcome in ("sent", "failed", "dropped"):
                    self.queue.pop(ask_id, None)
                elif ask_id in self.queue:
                    self.queue[ask_id].update(unsure=outcome == "unsure" or d["unsure"], due=self.clock() + recheck)
            self.emit({"ask_id": ask_id, "provider": d["provider"], "outcome": outcome,
                       **({"why": why} if why else {})})
            if outcome in ("sent", "failed", "dropped", "unsure"):
                self._told(ask_id, outcome, why)
        return outcomes

    def _deliver(self, d):
        record = self.record(d["provider"])
        if record is None or record["fields"]["answer_capability"] not in ANSWER:
            return "dropped", "the provider record is gone or sends nothing"
        if self.live(d["caller"], d["token"]) is None:
            return "dropped", "the caller's token was revoked or issued again since the ask"
        f = record["fields"]
        cmd, run, why = self.launch(record)
        if cmd is None:
            return "dropped", why
        adapter = ANSWER[f["answer_capability"]](run)
        if f["ready_statuses"] and self._host_status(record, d["target"]) not in f["ready_statuses"]:
            return "held", None
        if d["unsure"]:
            got = adapter.arrived(cmd, d["target"], d["text"], f["timeout_s"])
            if got is True:
                return "sent", None
            if got == UNTOLD:  # Never sent twice: the agent collects the answer through the answer tool.
                return "dropped", "a send that timed out may have arrived, and its host can no longer show whether"
            if got is None:
                return "unsure", "a send timed out and whether it arrived cannot be told yet"
        sent, why = adapter.send(cmd, d["target"], d["text"], f["timeout_s"])
        if sent is None:
            return "unsure", why
        return ("sent", None) if sent else ("failed", why)

    # The worker.

    def start(self):
        self.thread = threading.Thread(target=self._work, daemon=True, name="hud-providers")
        self.thread.start()
        return self

    def _work(self):
        while not self.stopping.is_set():
            self.wake.clear()  # Before the step, so an answer queued during it wakes the next wait at once.
            try:
                self.step()
            except Exception as e:  # noqa: BLE001 - one bad delivery never stops the others.
                self.emit({"outcome": "error", "why": type(e).__name__})
            with self.lock:
                next_due = min((v["due"] for v in self.queue.values()), default=None)
            wait = 60 if next_due is None else max(0.05, next_due - self.clock())
            self.wake.wait(wait)

    def close(self):
        self.stopping.set()
        self.wake.set()
        if self.thread is not None:
            self.thread.join(5)
