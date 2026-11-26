#!/bin/bash
# build.sh: the fixture buckets, then one image per arm (base, subs) from the same Dockerfile.
set -eu
D=/tmp/claude-1000/sieve-e3
cd "$D"
rm -rf buckets && python3 make-buckets.py buckets
for arm in base subs; do
  docker build -q --build-arg ARM=$arm -t sieve-e3:$arm . > /dev/null
  echo "built sieve-e3:$arm"
  docker run --rm sieve-e3:$arm sh -c 'cat /e3/sieve-check.txt | tail -5; echo; cat .sieve/config/settings.json; tail -3 CLAUDE.md; git log --oneline | head -2'
done
