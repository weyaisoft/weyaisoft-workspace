#!/bin/bash
# check.sh: runs checks.mjs over every run in out/, in a node container with acorn (the ES5 parse); writes checks.jsonl.
D=/tmp/claude-1000/sieve-e3b-p1
docker run --rm -v "$D/out:/out:ro" -v "$D/checks.mjs:/c/checks.mjs:ro" node:22-bookworm \
  sh -c 'cd /c && npm install --silent --no-audit --no-fund acorn@8.14.0 > /dev/null 2>&1 && node checks.mjs /out' > "$D/checks.jsonl"
wc -l "$D/checks.jsonl"
