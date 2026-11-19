"""Starting and closing programs and scripts (ARC-0006, REQ-0007, BRN-0021): the program.start and program.close
capabilities, and System, the one place that talks to Windows about processes and their windows.

A program is named by the full path of an .exe on a drive of this machine (never a network or device path, which
Windows would reach out to just to check), or by a packaged app's AppUserModelID; a script by the full path of a .ps1,
.bat, .cmd or .py file. Everything starts with no shell and hidden: subprocess with shell=False and CREATE_NO_WINDOW,
so a console program gets no window and a program's own windows are left as they are; a script runs through
PowerShell (-NonInteractive -NoProfile -ExecutionPolicy Bypass -File), cmd /d /s /c or this Python, in a process group
of its own. Windows' own programs are named by their full path in the system folder, never searched for. cmd reads its
command line itself, so an argument for a .bat or .cmd script holding a character cmd acts on (" & | < > ^ % ! ( ) or
a line break) is refused rather than quoted. The script's own path is always quoted, where & ^ ( ) ; , = are only
text (a script in Program Files (x86) runs, as Synapse_Overlay's do); one holding % or ! is refused, as cmd expands
those inside quotes too.

program.start: a program that is open (one of its processes, however started, has a window the owner sees) is brought
to the front instead of started again; one this capability is still running for (starting, or a script) is not
started twice. Otherwise it starts, in the background or brought to the front (input `start`, usually bound to the
dock's `program.start` setting so the dock decides), and the run reports running with the pid, then done with the
exit code when it ends. With open_only (Bring to front) it never starts: one not open is refused with its not_running
words, and one it is still starting is left to show its window.

program.close: the windows of the program's processes and of every process they started (a launcher stub's child's
too, as Synapse_Overlay's close does) are asked to close as their own close button would (WM_CLOSE): it is never
killed, so unsaved work still asks. A script has no window: a
script's processes are its interpreter running that file (not an editor that has it open); its process tree is asked
to end (taskkill), and only what is still there after `program.end_wait_s` is ended. A script's processes are those
whose command line runs it: cmd's /c or /k command starts with it, PowerShell's -File names it (or it is the first
argument), Python's script argument is it (not a -m or -c run such as IDLE editing it). The tree is taken once, each
process bound to its start time, so a pid Windows has since given to another process is never ended. The close warning
before it is the menu entry's confirmation line (REQ-0006), not code. One that is not running is refused with the
behaviour's not_running words (Synapse_Overlay: "<name> is not running").

A program button shows its program's state (states(), read by the window host every `program.scan_s`): open while
one of the program's own processes has a window the owner sees, however it was started, or while program.start is still
running one it started; idle once that ends.

program.restart: a running program is closed as program.close closes it, and once none of its processes is left (within
`program.restart_wait_s`) started again as program.start starts it; one that does not close in time (it asked to save
work, say) is left running and not started twice. One that is not running is not started. Its refusals are the
behaviour's not_running and not_closed words.

How long to wait for a started program's first window before bringing it to the front, for a script to end, and for a
restarted program to close are the `program` setting's front_wait_s, end_wait_s and restart_wait_s (the behaviour kind
declares it), resolved at the element.
"""
from __future__ import annotations

import ctypes
import os
import re
import subprocess
import sys
import threading
import time
from ctypes import wintypes
from pathlib import Path, PureWindowsPath

import psutil

from .capabilities import Capability

CREATE_NO_WINDOW = 0x08000000
CREATE_NEW_PROCESS_GROUP = 0x00000200
SCRIPTS = (".ps1", ".bat", ".cmd", ".py")
INTERPRETERS = {".ps1": ("powershell", ("powershell.exe", "pwsh.exe")), ".bat": ("cmd", ("cmd.exe",)),
                ".cmd": ("cmd", ("cmd.exe",)),
                ".py": ("python", ("python", "pythonw", "py.exe", "pyw.exe"))}  # how each exe name (start) runs one
PYTHON_VALUE_OPTIONS = ("-W", "-X", "--check-hash-based-pycs")
CMD_SPECIAL = re.compile(r'["&|<>^%!()\r\n]')
CMD_PATH_SPECIAL = re.compile(r'["<>|%!\r\n]')  # What cmd still acts on in a script path command() quotes.
CMD_QUOTE = re.compile(r"[\s,;=]")
LOCAL_DRIVE = re.compile(r"^[A-Za-z]:$")
ARGS_MAX, ARG_CHARS, PATH_CHARS = 50, 1000, 1000
APP_ID = r"^[A-Za-z0-9][A-Za-z0-9._-]{0,99}_[a-z0-9]{13}![A-Za-z0-9][A-Za-z0-9._-]{0,63}$"
WM_CLOSE, SW_RESTORE, GW_OWNER = 0x0010, 9, 4
GWL_EXSTYLE, WS_EX_TOOLWINDOW, WS_EX_APPWINDOW, DWMWA_CLOAKED = -20, 0x80, 0x40000, 14
FRAME_HOST = "applicationframehost.exe"

PROGRAM = {"type": "string", "minLength": 4, "maxLength": PATH_CHARS}
IDENTITY = {"program": PROGRAM, "app_id": {"type": "string", "pattern": APP_ID},
            "args": {"type": "array", "maxItems": ARGS_MAX, "items": {"type": "string", "maxLength": ARG_CHARS}},
            "folder": {"type": "string", "minLength": 3, "maxLength": PATH_CHARS}}
WORDS = {"type": "string", "minLength": 1, "maxLength": 200}
# A refusal's words come from the behaviour record (Synapse_Overlay's slot refusals, program-slot.md); these are said
# only by a behaviour that gives none (an agent's own).
NOT_RUNNING, NOT_CLOSED = "it is not running", "it did not close, so it was not started again"
START_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {**IDENTITY, "start": {"enum": ["background", "front"]}, "open_only": {"type": "boolean"},
                   "not_running": WORDS, "not_closed": WORDS},
    "oneOf": [{"required": ["program"]}, {"required": ["app_id"]}],
}
# Close names the program as its start does (a dock fill writes the same program, arguments and folder into each of
# a button's behaviours); its processes are found by program or app id alone.
CLOSE_SCHEMA = {"type": "object", "additionalProperties": False, "properties": {**IDENTITY, "not_running": WORDS},
                "oneOf": [{"required": ["program"]}, {"required": ["app_id"]}]}


def _local(path):
    """A full path on a drive of this machine: not a network (\\\\host\\share) or device (\\\\?\\, \\\\.\\) path."""
    win = PureWindowsPath(path)
    return "\0" not in path and win.is_absolute() and bool(LOCAL_DRIVE.match(win.drive))


def problem(inputs):
    """None when the program or script can start as given, else why not (when set and again when run), naming the
    input, never its value (REQ-0052). Nothing is looked at on disk until the paths are known to be local."""
    if "app_id" in inputs:
        return None
    program, folder, args = inputs["program"], inputs.get("folder"), inputs.get("args", [])
    path = Path(program)
    if not _local(program):
        return "inputs.program is not a full path on a drive of this machine"
    if path.suffix.lower() not in (".exe", *SCRIPTS):
        return f"inputs.program is not an .exe or a script ({', '.join(SCRIPTS)})"
    if any("\0" in a for a in args):
        return "an argument holds a NUL character"
    if cmd_path_unsafe(program):
        return "a .bat or .cmd script's folder or name holds % or !, which cmd reads as part of a variable"
    if path.suffix.lower() in (".bat", ".cmd") and any(CMD_SPECIAL.search(a) for a in args):
        return ("a .bat or .cmd script's arguments hold a character cmd would act on "
                "(\" & | < > ^ % ! ( ) or a line break)")
    if folder is not None and not _local(folder):
        return "inputs.folder is not a full path on a drive of this machine"
    if not path.is_file():
        return "inputs.program does not exist"
    if folder is not None and not Path(folder).is_dir():
        return "inputs.folder is not a folder"
    return None


def cmd_path_unsafe(program):
    """Whether program is a .bat or .cmd script whose path cmd would not take as written, though command() quotes it:
    % and ! are expanded inside quotes too (a folder named %PATH% is read as the PATH)."""
    return Path(program).suffix.lower() in (".bat", ".cmd") and bool(CMD_PATH_SPECIAL.search(program))


def is_script(inputs):
    return "program" in inputs and Path(inputs["program"]).suffix.lower() in SCRIPTS


def system_program(name):
    """The full path of one of Windows' own programs, so it is never searched for (the current folder first)."""
    buf = ctypes.create_unicode_buffer(260)
    if not ctypes.windll.kernel32.GetSystemDirectoryW(buf, 260):
        raise OSError("the Windows system folder could not be read")
    return os.path.join(buf.value, name)


# Process trees: the one walk every part of Synapse uses (programs, services, provider host commands). Windows keeps a
# process's parent pid after the parent ends and gives that pid out again, so a parent pid alone (taskkill /T, psutil's
# children()) may name an older process whose parent ended. A process counts as a member's child only when it was
# created no earlier than that member, checked against each member, not the root alone.

def process_table():
    """{pid: (parent pid, created)} of the processes running now."""
    return {p.pid: (p.info["ppid"], p.info["create_time"]) for p in psutil.process_iter(["ppid", "create_time"])}


def members(root, table):
    """The root and each process it, or one of those, started, from table {pid: (parent pid, created)}. A process
    counts as a member's child only when its parent pid is that member's and it was created no earlier than that
    member: one created before is an older process whose parent ended and whose pid the member now has."""
    if (table.get(root) or (None, None))[1] is None:
        return [root] if root in table else []
    kids = {}
    for pid, (ppid, _) in table.items():
        kids.setdefault(ppid, []).append(pid)
    out, stack = [root], [root]
    while stack:
        parent = stack.pop()
        for pid in kids.get(parent, ()):
            created = table[pid][1]
            if pid not in out and created is not None and created >= table[parent][1]:
                out.append(pid)
                stack.append(pid)
    return out


def own_tree(roots):
    """psutil.Process for each root (a pid, or a psutil.Process already bound to its start) and every process it
    started (members), each bound to the start time checked, so one whose pid is given out again is never acted on."""
    table = process_table()
    out = {}
    for root in roots:
        try:
            root = root if isinstance(root, psutil.Process) else psutil.Process(root)
            created = table.get(root.pid, (None, None))[1]
            if created is not None and root.create_time() != created:
                continue  # Its pid names another process now.
        except psutil.Error:
            continue
        out.setdefault(root.pid, root)
        for pid in members(root.pid, table)[1:]:
            try:
                p = psutil.Process(pid)
                if p.create_time() == table[pid][1]:
                    out.setdefault(pid, p)
            except psutil.Error:
                pass
    return list(out.values())


def end_tree(pid, force, wait_s):
    """End the process Synapse started (pid, whose handle its Popen holds) and the processes it started (members),
    each named to taskkill by its own pid (/PID a /PID b ..., and /F when force; hidden, no shell; never /T, which
    follows parent pids alone). A handle is held on each from the check to taskkill's end, so none of the pids it
    names can be reused in between. Returns taskkill's exit code (0: each was ended or asked to close; 0 too when none
    is left), or None when it did not finish."""
    table = process_table()
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.OpenProcess.argtypes, k.OpenProcess.restype = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD], wintypes.HANDLE
    k.CloseHandle.argtypes, k.CloseHandle.restype = [wintypes.HANDLE], wintypes.BOOL
    handles, pids = [], []
    try:
        for member in members(pid, table):
            handle = k.OpenProcess(0x1000, False, member)  # PROCESS_QUERY_LIMITED_INFORMATION: holds the pid.
            if not handle:
                continue  # Ended since the look.
            handles.append(handle)
            try:  # The process the handle holds is the one checked (not a new one on a reused pid).
                if psutil.Process(member).create_time() == table[member][1]:
                    pids.append(member)
            except psutil.Error:
                pass
        if not pids:
            return 0
        proc = subprocess.Popen([system_program("taskkill.exe"), *[a for p in pids for a in ("/PID", str(p))]]
                                + (["/F"] if force else []), shell=False, stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=CREATE_NO_WINDOW)
        try:
            return proc.wait(timeout=wait_s + 5)
        except subprocess.TimeoutExpired:
            return None
    finally:
        for handle in handles:
            k.CloseHandle(handle)


def command(inputs, python=sys.executable):
    """What Windows is given (never through a shell): an argument list, or for a .bat or .cmd script the whole command
    line as cmd reads it (/s: everything between its first and last quote, as written; problem() has refused every
    character cmd would act on in an argument, and % and ! in the script's path, which is always quoted here)."""
    program, args = inputs["program"], list(inputs.get("args", []))
    suffix = Path(program).suffix.lower()
    if suffix == ".ps1":
        return [system_program(r"WindowsPowerShell\v1.0\powershell.exe"), "-NonInteractive", "-NoProfile",
                "-ExecutionPolicy", "Bypass", "-File", program, *args]
    if suffix in (".bat", ".cmd"):
        quoted = "".join(f' "{a}"' if not a or CMD_QUOTE.search(a) else f" {a}" for a in args)
        return f'"{system_program("cmd.exe")}" /d /s /c ""{program}"{quoted}"'
    if suffix == ".py":
        return [python, program, *args]
    return [program, *args]


def _norm(path):
    return os.path.normcase(os.path.normpath(path))


def _script_arg(runner, cmdline):
    """The script an interpreter's command line (as psutil splits it) runs, or None. cmd's is the rest of the line
    after /c or /k, the script's path at its start (cmd's own quoting does not survive the split)."""
    args = cmdline[1:]
    if runner == "cmd":
        at = next((i for i, a in enumerate(args) if a.lower() in ("/c", "/k")), None)
        return " ".join(args[at + 1:]) if at is not None else None
    if runner == "powershell":
        at = next((i for i, a in enumerate(args[:-1]) if len(a) > 1 and "-file".startswith(a.lower())), None)
        if at is not None:
            return args[at + 1]
        return args[0] if args and not args[0].startswith("-") else None
    rest = iter(args)
    for a in rest:
        if a in PYTHON_VALUE_OPTIONS:
            next(rest, None)
        elif a.startswith(("-c", "-m")):
            return None  # Runs code or a module (IDLE, an editor's tool), not a script.
        elif not a.startswith("-") or a == "-":
            return a
    return None


def _runs(runner, cmdline, target):
    arg = _script_arg(runner, cmdline)
    if arg is None:
        return False
    if runner == "cmd":
        line = os.path.normcase(arg)
        return line == target or line.startswith(target + " ")
    return _norm(arg) == target


class System:
    """Processes and their windows on Windows. Tests stand in for the window calls (the boundary), never for the
    capabilities."""

    def popen(self, argv, folder=None, group=False):
        return subprocess.Popen(argv, shell=False, cwd=folder, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL,
                                creationflags=CREATE_NO_WINDOW | (CREATE_NEW_PROCESS_GROUP if group else 0))

    def activate(self, app_id):
        """Start a packaged app (IApplicationActivationManager::ActivateApplication); returns its pid."""
        return _activate(app_id)

    def wait_pid(self, pid):
        """Wait for a process this capability did not start as a child; its exit code, or None when unknown."""
        try:
            return psutil.Process(pid).wait()
        except psutil.Error:
            return None

    def processes(self):
        """[(pid, exe, cmdline)] of the running processes that can be read."""
        out = []
        for p in psutil.process_iter(["pid", "exe", "cmdline"]):
            try:
                out.append((p.info["pid"], p.info["exe"] or "", p.info["cmdline"] or []))
            except psutil.Error:
                pass
        return out

    def package_family(self, pid):
        """The package family name of a packaged app's process (GetPackageFamilyName), or None."""
        return _package_family(pid)

    def family(self, pid):
        return {pid, *(p.pid for p in own_tree([pid]))}

    def windows(self):
        """[(hwnd, pid)] of the windows the owner sees (as the taskbar and Alt+Tab list them), front to back."""
        return _windows()

    def front(self, pids, wait_s):
        """Bring the frontmost window of pids (or a process they started) to the front, waiting up to wait_s for one
        to show; True when it is then in front."""
        end = time.monotonic() + wait_s
        while True:
            family = set().union(*(self.family(p) for p in pids)) if pids else set()
            hwnd = next((h for h, p in self.windows() if p in family), None)
            if hwnd or time.monotonic() >= end:
                break
            time.sleep(0.1)
        return bool(hwnd) and _to_front(hwnd)

    def close_windows(self, pids):
        """WM_CLOSE to each window of pids and of every process they started (a launcher stub's child's windows too,
        as Synapse_Overlay's foreground.close_windows asks); returns how many were asked. Never ends a process."""
        user32 = _user32()
        pids = set().union(*(self.family(pid) for pid in pids)) if pids else set()
        asked = 0
        for hwnd, pid in self.windows():
            if pid in pids:
                user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)
                asked += 1
        return asked

    def tree(self, pids):
        """The processes of pids and everything they started, taken now: each psutil.Process is bound to its start
        time, so one whose pid Windows later gives to another process is never acted on."""
        return own_tree(pids)

    def wait_ended(self, procs, wait_s):
        """Wait up to wait_s for the processes taken by tree() to end."""
        psutil.wait_procs(procs, timeout=wait_s)

    def end_tree(self, procs, wait_s):
        """Ask each process to end (taskkill, no /F; hidden, no shell), wait up to wait_s, then end what is left of
        them and anything they started since. Returns the pids that had to be ended."""
        taskkill = system_program("taskkill.exe")
        for p in procs:
            if p.is_running():  # False once its pid names another process.
                subprocess.run([taskkill, "/PID", str(p.pid)], shell=False, stdin=subprocess.DEVNULL,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=CREATE_NO_WINDOW)
        _, alive = psutil.wait_procs(procs, timeout=wait_s)
        forced = set()
        for p in own_tree(alive) if alive else []:
            try:
                p.kill()  # psutil refuses a pid that now names another process.
                forced.add(p.pid)
            except psutil.Error:
                pass
        return forced


class Programs:
    """program.start and program.close over one System."""

    def __init__(self, system=None):
        self.system = system or System()
        self.lock = threading.Lock()
        self.running = {}  # identity -> pid, for what this capability started and is still waiting on

    def identity(self, inputs):
        return ("app", inputs["app_id"]) if "app_id" in inputs else ("path", _norm(inputs["program"]))

    def pids_of(self, inputs, procs=None, families=None):
        """Every running process of the program or script, however it was started. procs: a snapshot of
        System.processes() to read instead of a new one; families: pid -> package family, filled as it is read."""
        procs = self.system.processes() if procs is None else procs
        if "app_id" in inputs:  # A packaged app's processes carry its package family, wherever it is installed.
            family, families = inputs["app_id"].split("!", 1)[0].lower(), {} if families is None else families
            for pid, _, _ in procs:
                if pid not in families:
                    families[pid] = (self.system.package_family(pid) or "").lower()
            return {pid for pid, _, _ in procs if families[pid] == family}
        target = _norm(inputs["program"])
        if is_script(inputs):
            runner, names = INTERPRETERS[Path(target).suffix]
            return {pid for pid, exe, cmdline in procs
                    if Path(exe).name.lower().startswith(names) and _runs(runner, cmdline, target)}
        return {pid for pid, exe, _ in procs if exe and _norm(exe) == target}

    def open_pids(self, inputs):
        """The program's own processes that have a window the owner sees ([] for a script, which has none). What it
        started is not it: a launcher with no window of its own is not open because a game it started is."""
        pids = self.pids_of(inputs)
        if not pids or is_script(inputs):
            return set()
        return pids & {pid for _, pid in self.system.windows()}

    def states(self, inputs_list):
        """Each program's state for its button, from one look at the processes and windows: "open" while one of its
        own processes has a window the owner sees, however it was started, or while this capability is still running
        one it started (starting, or a script, which has no window); else "idle". Synapse_Overlay's docks.py scan
        (open while alive with a window, never idle while it is still running one it started)."""
        procs, families = self.system.processes(), {}
        shown = {pid for _, pid in self.system.windows()}
        out = []
        for inputs in inputs_list:
            with self.lock:
                started = self.identity(inputs) in self.running
            seen = set() if started or is_script(inputs) else self.pids_of(inputs, procs, families) & shown
            out.append("open" if started or seen else "idle")
        return out

    def owns(self, inputs_list, pid):
        """Whether the process pid is each program's own (one of its processes, however started; never a script's,
        which has no window): the program a window that came to the front belongs to (layouts per program)."""
        procs, families = self.system.processes(), {}
        return [not is_script(inputs) and pid in self.pids_of(inputs, procs, families) for inputs in inputs_list]

    def prepare(self, ctx):
        why = problem(ctx.inputs)
        return [why] if why else []

    def start(self, ctx):
        inputs, key = ctx.inputs, self.identity(ctx.inputs)
        settings = ctx.settings()["program"]  # The behaviour kind's defaults, under any value set above.
        open_pids = self.open_pids(inputs)  # First: one this capability started is still brought forward.
        if open_pids:
            front = self.system.front(open_pids, 0)
            ctx.report("done", result={"open": True, "front": front})
            return
        if inputs.get("open_only"):  # Bring to front: never a start (Synapse_Overlay's op show).
            with self.lock:
                starting = key in self.running
            if starting:  # Started, its window not up yet: nothing more to do.
                ctx.report("done", result={"open": False, "starting": True})
            else:
                ctx.report("failed", error=inputs.get("not_running", NOT_RUNNING))
            return
        with self.lock:
            if key in self.running:
                ctx.report("failed", error="it is already starting or running; it has no window to bring forward")
                return
            self.running[key] = None
        try:
            if "app_id" in inputs:
                pid, proc = self.system.activate(inputs["app_id"]), None
            else:
                proc = self.system.popen(command(inputs), inputs.get("folder"), group=is_script(inputs))
                pid = proc.pid
        except Exception:
            with self.lock:
                self.running.pop(key, None)
            raise
        with self.lock:
            self.running[key] = pid
        ctx.report("running", pid=pid, start=inputs.get("start", "background"))

        def watch():
            try:
                if inputs.get("start") == "front" and not is_script(inputs):
                    self.system.front({pid}, settings["front_wait_s"])
                code = proc.wait() if proc is not None else self.system.wait_pid(pid)
            finally:
                with self.lock:
                    self.running.pop(key, None)
            ctx.report("done", exit_code=code)
        ctx.spawn(watch)

    def close(self, ctx):
        inputs = ctx.inputs
        pids = self.pids_of(inputs)
        if not pids:
            ctx.report("failed", error=inputs.get("not_running", NOT_RUNNING))
            return
        if not is_script(inputs):
            ctx.report("done", result={"asked": self.system.close_windows(pids)})
            return
        wait_s = ctx.settings()["program"]["end_wait_s"]
        procs = self.system.tree(pids)  # Taken now, before anything ends and its pid can be given out again.

        def end():
            forced = self.system.end_tree(procs, wait_s)
            ctx.report("done", result={"ended": sorted(p.pid for p in procs), "forced": sorted(forced)})
        ctx.spawn(end)

    def restart(self, ctx):
        inputs, settings = ctx.inputs, ctx.settings()["program"]
        pids = self.pids_of(inputs)
        if not pids:
            ctx.report("failed", error=inputs.get("not_running", NOT_RUNNING))
            return
        procs = self.system.tree(pids)  # Taken now, so a pid given out again later is never waited on.

        def again():
            if is_script(inputs):
                self.system.end_tree(procs, settings["end_wait_s"])
            else:
                self.system.close_windows(pids)
                self.system.wait_ended(procs, settings["restart_wait_s"])
            if self.pids_of(inputs):
                ctx.report("failed", error=inputs.get("not_closed", NOT_CLOSED))
                return
            self.start(ctx)
        ctx.report("running", closing=sorted(pids))
        ctx.spawn(again)


def capabilities(programs=None):
    programs = programs if isinstance(programs, Programs) else Programs(programs)
    return [
        Capability("program.start", "Starts a program or script hidden with no shell, in the background or brought "
                   "to the front; an open program is brought to the front instead.", START_SCHEMA, programs.start,
                   prepare=programs.prepare, states=programs.states, owns=programs.owns),
        Capability("program.restart", "Closes a running program as program.close does and, once none of its "
                   "processes is left, starts it again as program.start does.", START_SCHEMA, programs.restart,
                   prepare=programs.prepare),
        Capability("program.close", "Asks a program's windows to close as their own close button would (never a "
                   "kill); a script's process tree is asked to end, and ended only after a wait.", CLOSE_SCHEMA,
                   programs.close),
    ]


# Windows calls.

def _user32():
    u = ctypes.WinDLL("user32", use_last_error=True)
    H = wintypes.HWND
    for name, res, args in (("GetForegroundWindow", H, []), ("SetForegroundWindow", wintypes.BOOL, [H]),
                            ("BringWindowToTop", wintypes.BOOL, [H]), ("ShowWindow", wintypes.BOOL, [H, ctypes.c_int]),
                            ("IsIconic", wintypes.BOOL, [H]), ("IsWindowVisible", wintypes.BOOL, [H]),
                            ("GetWindow", H, [H, wintypes.UINT]),
                            ("GetWindowThreadProcessId", wintypes.DWORD, [H, ctypes.POINTER(wintypes.DWORD)]),
                            ("AttachThreadInput", wintypes.BOOL, [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]),
                            ("EnumWindows", wintypes.BOOL, [ctypes.c_void_p, wintypes.LPARAM]),
                            ("EnumChildWindows", wintypes.BOOL, [H, ctypes.c_void_p, wintypes.LPARAM]),
                            ("GetWindowLongW", ctypes.c_long, [H, ctypes.c_int]),
                            ("PostMessageW", wintypes.BOOL, [H, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM])):
        f = getattr(u, name)
        f.restype, f.argtypes = res, args
    return u


def _pid_of(u, hwnd):
    pid = wintypes.DWORD()
    u.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return pid.value


def _exe_name(pid):
    try:
        return psutil.Process(pid).name().lower()
    except psutil.Error:
        return ""


def _package_family(pid):
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.OpenProcess.restype = wintypes.HANDLE
    k.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    k.GetPackageFamilyName.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.UINT), wintypes.LPWSTR]
    handle = k.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        return None
    try:
        size = wintypes.UINT(256)
        buf = ctypes.create_unicode_buffer(size.value)
        return buf.value if k.GetPackageFamilyName(handle, ctypes.byref(size), buf) == 0 else None
    finally:
        k.CloseHandle(handle)


def _windows():
    u, dwm, found = _user32(), ctypes.WinDLL("dwmapi"), []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def each(hwnd, _):
        if not u.IsWindowVisible(hwnd) or u.GetWindow(hwnd, GW_OWNER):
            return True
        ex = u.GetWindowLongW(hwnd, GWL_EXSTYLE)
        if ex & WS_EX_TOOLWINDOW and not ex & WS_EX_APPWINDOW:
            return True
        cloaked = wintypes.DWORD()
        if not dwm.DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, ctypes.byref(cloaked), 4) and cloaked.value:
            return True
        pid = _pid_of(u, hwnd)
        if _exe_name(pid) == FRAME_HOST:  # A packaged app's frame: the app is the process of the window inside it.
            inner = []

            @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
            def child(c, _):
                p = _pid_of(u, c)
                if p != pid:
                    inner.append(p)
                    return False
                return True
            u.EnumChildWindows(hwnd, child, 0)
            if not inner:
                return True
            pid = inner[0]
        found.append((hwnd, pid))
        return True
    u.EnumWindows(each, 0)
    return found


def _to_front(hwnd):
    """Windows lets a background process bring a window forward only while it shares the foreground thread's input:
    attach for the moment of asking, restore if minimised, detach. No keys are sent."""
    u, k = _user32(), ctypes.WinDLL("kernel32")
    front = u.GetForegroundWindow()
    theirs = u.GetWindowThreadProcessId(front, None) if front else 0
    mine = k.GetCurrentThreadId()
    joined = bool(theirs and theirs != mine and u.AttachThreadInput(mine, theirs, True))
    try:
        if u.IsIconic(hwnd):
            u.ShowWindow(hwnd, SW_RESTORE)
        u.BringWindowToTop(hwnd)
        u.SetForegroundWindow(hwnd)
    finally:
        if joined:
            u.AttachThreadInput(mine, theirs, False)
    return u.GetForegroundWindow() == hwnd


CLSID_ApplicationActivationManager = "{45BA127D-10A8-46EA-8AB7-56EA9078943C}"
IID_IApplicationActivationManager = "{2e941141-7f97-4756-ba1d-9decde894a3d}"


class _GUID(ctypes.Structure):
    _fields_ = [("Data1", wintypes.DWORD), ("Data2", wintypes.WORD), ("Data3", wintypes.WORD),
                ("Data4", ctypes.c_ubyte * 8)]


def _activate(app_id):
    if not re.match(APP_ID, app_id):
        raise ValueError(f"{app_id[:100]} is not an app ID")
    ole32 = ctypes.oledll.ole32
    hr = ctypes.windll.ole32.CoInitializeEx(None, 2)
    try:
        clsid, iid = _GUID(), _GUID()
        ole32.CLSIDFromString(ctypes.c_wchar_p(CLSID_ApplicationActivationManager), ctypes.byref(clsid))
        ole32.CLSIDFromString(ctypes.c_wchar_p(IID_IApplicationActivationManager), ctypes.byref(iid))
        manager, pid = ctypes.c_void_p(), wintypes.DWORD()
        ole32.CoCreateInstance(ctypes.byref(clsid), None, 4, ctypes.byref(iid), ctypes.byref(manager))
        vtbl = ctypes.cast(manager, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p)))[0]
        try:
            activate = ctypes.WINFUNCTYPE(ctypes.HRESULT, ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_wchar_p,
                                          ctypes.c_int, ctypes.POINTER(wintypes.DWORD))(vtbl[3])
            activate(manager, app_id, None, 0, ctypes.byref(pid))
        finally:
            ctypes.WINFUNCTYPE(wintypes.ULONG, ctypes.c_void_p)(vtbl[2])(manager)
        return pid.value
    finally:
        if hr >= 0:
            ctypes.windll.ole32.CoUninitialize()
