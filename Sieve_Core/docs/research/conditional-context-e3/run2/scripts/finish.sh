#!/bin/bash
# finish.sh: judge the runs not judged yet (judge.py skips the rest), then the summary tables.
cd /tmp/claude-1000/sieve-e3b
python3 judge.py out claims.jsonl >> judge.log 2>&1
python3 - <<'EOF'
import json
s = set(json.loads(l).get("label") for l in open("claims.jsonl") if l.strip())
print(len(s), "runs judged")
EOF
python3 delivered.py out > delivered.txt
python3 extra.py > extra.txt 2>&1
python3 summary.py runs.jsonl checks.jsonl claims.jsonl > summary.txt 2>&1
head -3 summary.txt
cat delivered.txt
tail -25 extra.txt
