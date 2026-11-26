#!/bin/bash
# collect.sh: the summary tables and one archive of every run's evidence, the scores and the scripts.
set -eu
cd /tmp/claude-1000/sieve-e3
python3 extra.py > extra.txt
python3 summary.py runs.jsonl checks.jsonl claims.jsonl > summary.txt
tar czf /tmp/claude-1000/e3-results.tgz out smoke-out runs.jsonl checks.jsonl claims.jsonl claims-v1.jsonl claims-smoke.jsonl \
  summary.json summary.txt extra.txt runall.sh run1.sh build.sh check.sh collect.sh ./*.py ./*.mjs tasks.json Dockerfile \
  settings-*.json systems.json claude-*.md runs.txt
du -sh /tmp/claude-1000/e3-results.tgz
