#!/bin/bash
# build.sh: the fixture buckets with every live-reader condition, then one image per arm from the same Dockerfile.
set -eu
D=/tmp/claude-1000/sieve-e3b-p1
cd "$D"
rm -rf buckets && python3 make-buckets.py buckets && python3 apply-when.py buckets when-p1.json
for arm in base a1c a1s a2; do
  docker build -q --build-arg ARM=$arm -t sieve-e3b-p1:$arm . > /dev/null
  echo "built sieve-e3b-p1:$arm"
  docker run --rm sieve-e3b-p1:$arm sh -c 'tail -2 /e3/sieve-check.txt; cat .sieve/config/settings.json | tr -d "\n "; echo; node node_modules/sieve-core-cli/dist/sieve.js subscriptions | head -12'
done
