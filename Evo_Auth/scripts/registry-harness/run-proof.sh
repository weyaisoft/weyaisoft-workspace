#!/bin/sh
# The VM registry proof (review 21 Q2, TST-0253). Run it INSIDE a VM only, never on the Windows PC:
#   sh scripts/registry-harness/run-proof.sh <folder holding the five evo-auth-*.tgz tarballs> <work folder>
# It starts Verdaccio with scripts/registry-harness/config.yaml, publishes the tarballs to that local registry, installs them
# from it into an empty project, and requires that Verdaccio's log shows no request to the public registry for an
# @evo-auth name, while showing that it does log uplink requests at all (convex and react are fetched that way). It prints
# the log lines it judged and exits 1 on any fault. It publishes nothing to a public registry and creates no account.
set -eu
tarballs=$(cd "$1" && pwd)
work=$2
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$work/verdaccio" "$work/app"
work=$(cd "$work" && pwd)
cp "$here/config.yaml" "$work/verdaccio/config.yaml"
cd "$work/verdaccio"
[ -d node_modules/verdaccio ] || { npm init -y >/dev/null && npm install verdaccio@6 --no-audit --no-fund >/dev/null; }
: > verdaccio.log
node_modules/.bin/verdaccio --config config.yaml --listen 127.0.0.1:4873 >verdaccio.out 2>&1 &
pid=$!
trap 'kill $pid 2>/dev/null || true' EXIT
i=0
until curl -fsS http://127.0.0.1:4873/-/ping >/dev/null 2>&1; do
  i=$((i + 1))
  [ $i -lt 60 ] || { echo "verdaccio did not start:"; cat verdaccio.out; exit 1; }
  sleep 1
done
registry=http://127.0.0.1:4873/
# Anonymous publish needs no account; npm still wants a token line to send, and a placeholder serves.
printf '//127.0.0.1:4873/:_authToken=anonymous\n' > "$work/npmrc"
for file in "$tarballs"/evo-auth-*.tgz; do
  npm publish "$file" --registry "$registry" --userconfig "$work/npmrc" >/dev/null
  echo "published $(basename "$file") to $registry"
done
cd "$work/app"
npm init -y >/dev/null
npm install @evo-auth/core @evo-auth/convex @evo-auth/react @evo-auth/server @evo-auth/nextjs --registry "$registry" --userconfig "$work/npmrc" --no-audit --no-fund
ls node_modules/@evo-auth
cd "$work/verdaccio"
sleep 1
echo "--- uplink requests in the log (every line that names the public registry):"
grep -i "registry.npmjs.org" verdaccio.log || echo "(none)"
echo "--- lines for @evo-auth names that name the public registry:"
if grep -i "registry.npmjs.org" verdaccio.log | grep -i "evo-auth"; then
  echo "FAIL: a request for an @evo-auth name went to the uplink"
  exit 1
fi
echo "(none): no uplink request for @evo-auth/*"
grep -qi "registry.npmjs.org" verdaccio.log || { echo "FAIL: the log shows no uplink request at all, so it could not have shown one for @evo-auth (the proof is void)"; exit 1; }
echo "OK: the log shows uplink requests for other names and none for @evo-auth/*"
