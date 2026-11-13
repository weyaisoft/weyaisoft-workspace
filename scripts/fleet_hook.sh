#!/bin/sh
# Fleet hook launcher. Finds this seat's Python at run time; no machine paths are stored.
# Usage: sh scripts/fleet_hook.sh session|tracking|completion|hard-lines|prose|pre-commit|python [arguments...]
# Python search order: $FLEET_PYTHON, the first line of .fleet/python (ignored, per seat),
# temp/fleet-venv, temp/traceability-venv, then python3 or python on PATH.
set -u
root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd) || exit 1
cd "$root" || exit 1

usable() {
  [ -n "$1" ] && [ -f "$1" ] && [ -x "$1" ]
}

find_python() {
  if usable "${FLEET_PYTHON:-}"; then
    printf '%s\n' "$FLEET_PYTHON"
    return 0
  fi
  if [ -f .fleet/python ]; then
    configured=$(sed -n '1{s/\r$//;p;}' .fleet/python)
    if usable "$configured"; then
      printf '%s\n' "$configured"
      return 0
    fi
  fi
  for candidate in temp/fleet-venv/bin/python temp/fleet-venv/Scripts/python.exe \
      temp/traceability-venv/bin/python temp/traceability-venv/Scripts/python.exe; do
    if usable "$candidate"; then
      printf '%s\n' "$root/$candidate"
      return 0
    fi
  done
  for name in python3 python; do
    candidate=$(command -v "$name" 2>/dev/null) || continue
    # Skips stubs such as the Windows Store alias, which cannot run code.
    if "$candidate" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)' >/dev/null 2>&1; then
      printf '%s\n' "$candidate"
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
  python) ;;
  *)
    echo 'Usage: sh scripts/fleet_hook.sh session|tracking|completion|hard-lines|prose|pre-commit|python [arguments...]' >&2
    exit 2 ;;
esac

hard_lines_failed() {
  # The hard-line hook fails open: a broken runtime must never stop the agent's work. It logs why.
  folder=${FLEET_HARD_LINES_DIR:-${HOME:-.}/.fleet/hard-lines}/events
  if mkdir -p "$folder" 2>/dev/null; then
    printf '{"time": "%s", "decision": "error", "errors": ["launcher: %s"]}\n' "$(date +%Y-%m-%dT%H:%M:%S%z)" "$1" \
      >> "$folder/$(date +%Y-%m).jsonl" 2>/dev/null
  fi
  exit 0
}

prose_failed() {
  # The prose check fails open: a broken runtime allows the reply. It logs why.
  folder=${FLEET_PROSE_DIR:-${HOME:-.}/.fleet/prose}/events
  if mkdir -p "$folder" 2>/dev/null; then
    printf '{"utc": "%s", "outcome": "error", "patterns": ["launcher: %s"]}\n' "$(date +%Y-%m-%dT%H:%M:%S%z)" "$1" \
      >> "$folder/$(date +%Y-%m).jsonl" 2>/dev/null
  fi
  exit 0
}

completion_failed() {
  # The completion check fails open: a broken runtime must never hold the agent.
  echo "Fleet completion check skipped: runtime $1." >&2
  printf '{}\n'
  exit 0
}

if ! python=$(find_python); then
  [ "$mode" = completion ] && completion_failed 'found no usable Python (set FLEET_PYTHON or .fleet/python)'
  [ "$mode" = hard-lines ] && hard_lines_failed 'found no usable Python'
  [ "$mode" = prose ] && prose_failed 'found no usable Python'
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
  output=$("$python" -B "$@") || hard_lines_failed 'runtime failed'
  [ -n "$output" ] && printf '%s\n' "$output"
  exit 0
fi
if [ "$mode" = prose ]; then
  # Exit 2 with stderr sends the reply back; any other failure allows it.
  "$python" -B "$@"
  status=$?
  [ "$status" -eq 2 ] && exit 2
  [ "$status" -eq 0 ] || prose_failed 'runtime failed'
  exit 0
fi
if [ "$mode" = completion ]; then
  output=$("$python" -B "$@") || completion_failed 'failed'
  printf '%s' "$output" | "$python" -c 'import json, sys; json.load(sys.stdin)' >/dev/null 2>&1 \
    || completion_failed 'returned invalid JSON'
  printf '%s\n' "$output"
  exit 0
fi
exec "$python" -B "$@"
