#!/bin/sh
# Fleet hook launcher. Finds this seat's Python at run time; no machine paths are stored.
# Usage: sh scripts/fleet_hook.sh session|tracking|completion|hard-lines|prose|pre-commit|worktree-setup|python [arguments...]
# Python search order: $FLEET_PYTHON, the first line of .fleet/python (ignored, per seat; skipped when missing
# or naming an interpreter that does not exist), the shared ~/.fleet/python, temp/fleet-venv, temp/traceability-venv, then python3 or python on PATH.
set -u
# On Windows each process Git Bash starts (a subshell, dirname, sed) costs a few hundred milliseconds or more under
# load, and the hooks have a 15-second timeout, so nothing before the Python worker starts another process: shell
# builtins only, and find_python sets $python instead of printing it into a command substitution.
case $0 in */*) here=${0%/*} ;; *) here=. ;; esac
CDPATH='' cd -- "$here/.." || exit 1
root=$PWD

usable() {
  [ -n "$1" ] && [ -f "$1" ] && [ -x "$1" ]
}

find_python() {
  python=
  if usable "${FLEET_PYTHON:-}"; then
    python=$FLEET_PYTHON
    return 0
  fi
  if [ -f .fleet/python ]; then
    configured=
    IFS= read -r configured < .fleet/python || :
    configured=${configured%[[:space:]]}  # A Windows line ending.
    if usable "$configured"; then
      python=$configured
      return 0
    fi
  fi
  # The PC's shared interpreter (made by bootstrap/setup_pc.py), used when the seat file is missing or stale.
  for candidate in "${HOME:-${USERPROFILE:-}}/.fleet/python/bin/python" \
      "${HOME:-${USERPROFILE:-}}/.fleet/python/Scripts/python.exe"; do
    if usable "$candidate"; then
      python=$candidate
      return 0
    fi
  done
  for candidate in temp/fleet-venv/bin/python temp/fleet-venv/Scripts/python.exe \
      temp/traceability-venv/bin/python temp/traceability-venv/Scripts/python.exe; do
    if usable "$candidate"; then
      python=$root/$candidate
      return 0
    fi
  done
  for name in python3 python; do
    candidate=$(command -v "$name" 2>/dev/null) || continue
    # Skips stubs such as the Windows Store alias, which cannot run code.
    if "$candidate" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)' >/dev/null 2>&1; then
      python=$candidate
      return 0
    fi
  done
  return 1
}

mode=${1:-}
[ $# -gt 0 ] && shift
case $mode in
  session) set -- scripts/session_brief.py "$@" ;;
  tracking) set -- scripts/fleet_tracking.py "$@" ;;
  completion) set -- scripts/fleet_completion.py "$@" ;;
  hard-lines) set -- scripts/fleet_hard_lines.py "$@" ;;
  prose) set -- scripts/fleet_prose.py "$@" ;;
  pre-commit) set -- scripts/git_hooks.py pre-commit ;;
  worktree-setup)
    if [ "${1:-}" = gate ]; then
      # Most shell calls: no worktree setup pending anywhere in this repository, so no Python starts. The call may
      # run in another worktree than this launcher's, so every worktree's marker counts. Builtins only.
      top=$root  # The checkout's top: this folder, or a parent when the project sits inside a monorepo.
      while [ ! -e "$top/.git" ]; do
        next=${top%/*}
        { [ -z "$next" ] || [ "$next" = "$top" ]; } && exit 0
        top=$next
      done
      gitdir=$top/.git
      if [ -f "$top/.git" ]; then
        line=
        IFS= read -r line < "$top/.git" || :
        line=${line%[[:space:]]}  # A Windows line ending.
        gitdir=${line#gitdir: }
        case $gitdir in /*|[A-Za-z]:*) ;; *) gitdir=$top/$gitdir ;; esac
      fi
      common=$gitdir
      if [ -f "$gitdir/commondir" ]; then
        line=
        IFS= read -r line < "$gitdir/commondir" || :
        line=${line%[[:space:]]}
        case $line in /*|[A-Za-z]:*) common=$line ;; *) common=$gitdir/$line ;; esac
      fi
      found=
      for marker in "$common/fleet-setup/pending" "$common"/worktrees/*/fleet-setup/pending; do
        [ -e "$marker" ] && found=1
      done
      [ -n "$found" ] || exit 0
    fi
    set -- scripts/fleet_worktree_setup.py "$@" ;;
  python) ;;
  *)
    echo 'Usage: sh scripts/fleet_hook.sh session|tracking|completion|hard-lines|prose|pre-commit|worktree-setup|python [arguments...]' >&2
    exit 2 ;;
esac

event_failed() {
  # One Fleet event log line for a launcher failure (bootstrap/EVENTS.md): hook, event (JSON), reason code, problem.
  # Only FLEET_EVENTS in the environment is read here; the runtime itself also reads the project .env and master.env.
  case ${FLEET_EVENTS:-} in [Oo][Ff][Ff]|0|[Ff][Aa][Ll][Ss][Ee]|[Nn][Oo]) return 0 ;; esac
  folder=${FLEET_EVENTS_DIR:-${HOME:-.}/.fleet/events}
  mkdir -p "$folder" 2>/dev/null || return 0
  id=$(od -An -N8 -tx1 /dev/urandom 2>/dev/null | tr -d ' \n')
  [ ${#id} -eq 16 ] || id=$(printf '%08x%08x' "$$" "$(date +%s)")
  stamp=$(date +%Y-%m-%dT%H:%M:%S%z | sed 's/\([0-9][0-9]\)$/:\1/')
  pc=$(printf '%s' "${COMPUTERNAME:-$(hostname 2>/dev/null)}" | tr 'A-Z' 'a-z' | tr -cd 'a-z0-9._-')
  printf '{"v":1,"id":"%s","time":"%s","pc":"%s","host":null,"session":null,"agent":null,"project":null,"cwd":null,"hook":"%s","event":%s,"tool":null,"tool_use_id":null,"answers":null,"decision":"failed","reason_code":"%s","reason":"The launcher %s; it was allowed","duration_ms":null}\n' \
    "$id" "$stamp" "${pc:-unknown}" "$1" "$2" "$3" "$4" >> "$folder/$(date +%Y-%m-%d).jsonl" 2>/dev/null
  return 0
}

hard_lines_failed() {
  # The hard-line hook fails open: a broken runtime must never stop the agent's work. It logs why.
  event_failed hard-lines null "$1" "$2"
  exit 0
}

prose_failed() {
  # The prose check fails open: a broken runtime allows the reply. It logs why.
  event_failed prose-check '"Stop"' "$1" "$2"
  exit 0
}

completion_failed() {
  # The completion check fails open: a broken runtime must never hold the agent.
  echo "Fleet completion check skipped: runtime $1." >&2
  printf '{}\n'
  exit 0
}

if ! find_python; then
  [ "$mode" = worktree-setup ] && exit 0  # Setup and its gate never hold Git or the agent over a missing Python.
  [ "$mode" = completion ] && completion_failed 'found no usable Python (set FLEET_PYTHON or .fleet/python)'
  [ "$mode" = hard-lines ] && hard_lines_failed no-python 'found no usable Python'
  [ "$mode" = prose ] && prose_failed no-python 'found no usable Python'
  echo 'Fleet hook: no usable Python 3.9+ found. Set FLEET_PYTHON or write its path to .fleet/python.' >&2
  if [ "$mode" = pre-commit ]; then
    echo 'Secret scan refused: the commit was not scanned.' >&2
  fi
  exit 1
fi
PYTHONUTF8=1
PYTHONDONTWRITEBYTECODE=1
export PYTHONUTF8 PYTHONDONTWRITEBYTECODE
if [ "$mode" = hard-lines ]; then
  output=$("$python" -B "$@") || hard_lines_failed runtime-failed 'found the runtime failing'
  [ -n "$output" ] && printf '%s\n' "$output"
  exit 0
fi
if [ "$mode" = worktree-setup ]; then
  # Fails open: a broken runtime neither fails `git worktree add` nor stops the agent's call.
  output=$("$python" -B "$@") || exit 0
  [ -n "$output" ] && printf '%s\n' "$output"
  exit 0
fi
if [ "$mode" = prose ]; then
  # Exit 2 with stderr sends the reply back; any other failure allows it.
  "$python" -B "$@"
  status=$?
  [ "$status" -eq 2 ] && exit 2
  [ "$status" -eq 0 ] || prose_failed runtime-failed 'found the runtime failing'
  exit 0
fi
if [ "$mode" = completion ]; then
  # One Python runs the check and confirms its output is JSON: exit 3 when it is not, 1 when the check failed. A
  # second Python just to read the output cost another process start on every turn end.
  checked='import io, json, os, runpy, sys
f = os.path.abspath(sys.argv[1])
sys.argv = sys.argv[1:]
sys.path[0] = os.path.dirname(f)
real, captured = sys.stdout, io.BytesIO()
sys.stdout = io.TextIOWrapper(captured, encoding="utf-8", newline="\n")
try:
    runpy.run_path(f, run_name="__main__")
except SystemExit as stop:
    if stop.code not in (None, 0):
        sys.exit(1)
sys.stdout.flush()
try:
    text = captured.getvalue().decode("utf-8")
    json.loads(text)
except ValueError:
    sys.exit(3)
real.write(text)'
  output=$("$python" -B -c "$checked" "$@")
  status=$?
  [ "$status" -eq 3 ] && completion_failed 'returned invalid JSON'
  [ "$status" -eq 0 ] || completion_failed 'failed'
  printf '%s\n' "$output"
  exit 0
fi
exec "$python" -B "$@"
