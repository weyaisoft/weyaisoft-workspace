#!/bin/bash
# runall.sh <runs file> <parallel>: every line "arm task rep" in its own fresh container, <parallel> at a time.
D=/tmp/claude-1000/sieve-e3b-p1
python3 "$D/make-env.py" "$D/proxy.env" > /dev/null
grep -v '^\s*$' "$1" | xargs -P "${2:-3}" -L 1 "$D/run1.sh"
rm -f "$D/proxy.env"
echo ALL DONE
