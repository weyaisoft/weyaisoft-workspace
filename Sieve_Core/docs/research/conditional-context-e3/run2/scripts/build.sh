#!/bin/bash
# build.sh: the fixture buckets, then one image per arm (base, subs) from the same Dockerfile.
set -eu
D=/tmp/claude-1000/sieve-e3b
cd "$D"
rm -rf buckets && python3 make-buckets.py buckets
for arm in base subs; do
  docker build -q --build-arg ARM=$arm -t sieve-e3b:$arm . > /dev/null
  echo "built sieve-e3b:$arm"
  docker run --rm sieve-e3b:$arm sh -c 'cat /e3/sieve-check.txt | tail -5; echo; cat .sieve/config/settings.json; tail -3 CLAUDE.md; git log --oneline | head -2; node node_modules/sieve-core-cli/dist/sieve.js subscriptions'
done
