#!/usr/bin/env bash
# Prepares one quickstart run (scripts/quickstart-harness, IMP-0132, TST-0255). Run it INSIDE a VM only, never on the Windows PC:
#   bash prepare.sh <built repo folder> <work folder, ~/qs>
# It packs the five packages, starts Verdaccio with scripts/registry-harness/config.yaml (the VM registry of IMP-0130: no
# proxy for @evo-auth/*), publishes the tarballs to it, makes it this machine's npm registry, installs the tools the run's
# terminals and browser need, and then DELETES the repository folder, so the agent that follows the page cannot read it.
# It publishes nothing to a public registry and creates no account.
set -eu
repo=$(cd "$1" && pwd)
work=$2
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$work/tarballs" "$work/verdaccio" "$work/log" "$work/app" "$work/bin" "$work/tools"
work=$(cd "$work" && pwd)

# A freshly forked VM may still hold the apt lock (its own upgrades); wait for it rather than fail. Run tanstack-convex-1 got a
# VM without tmux while this line passed, so the run checks for tmux itself and stops before anything is deleted.
if ! command -v tmux >/dev/null; then
  sudo apt-get -o DPkg::Lock::Timeout=300 update -qq
  sudo apt-get -o DPkg::Lock::Timeout=300 install -y -qq tmux >/dev/null
fi
command -v tmux >/dev/null || { echo "prepare: tmux is not installed; the run's terminals need it" >&2; exit 1; }

# The tools, before the registry is switched: Playwright at the repository's own version, from the default registry.
version=$(cd "$repo" && pnpm exec playwright --version | awk '{print $2}')
(cd "$work/tools" && { [ -f package.json ] || npm init -y >/dev/null; } && npm install "playwright@$version" --no-audit --no-fund >/dev/null)
cp "$here/qs" "$here/shell.bashrc" "$here/qs-browser.mjs" "$here/summarize.mjs" "$here/finish.sh" "$work/bin/"
chmod +x "$work/bin/qs" "$work/bin/finish.sh"

# The tarballs, as `pnpm pack` makes them (workspace versions rewritten). The packages must be built.
for name in core convex react server nextjs; do
  (cd "$repo/packages/$name" && pnpm pack --pack-destination "$work/tarballs" >/dev/null)
done
ls "$work/tarballs"

# Verdaccio, with an empty store.
rm -rf "$work/verdaccio/storage"
cp "$here/../registry-harness/config.yaml" "$work/verdaccio/config.yaml"
cd "$work/verdaccio"
[ -d node_modules/verdaccio ] || { npm init -y >/dev/null && npm install verdaccio@6 --no-audit --no-fund >/dev/null; }
: > verdaccio.log
nohup node_modules/.bin/verdaccio --config config.yaml --listen 127.0.0.1:4873 > verdaccio.out 2>&1 &
echo $! > verdaccio.pid
i=0
until curl -fsS http://127.0.0.1:4873/-/ping >/dev/null 2>&1; do
  i=$((i + 1))
  [ $i -lt 60 ] || { echo "verdaccio did not start:"; cat verdaccio.out; exit 1; }
  sleep 1
done
printf '//127.0.0.1:4873/:_authToken=anonymous\n' > "$work/publish.npmrc"
for file in "$work"/tarballs/evo-auth-*.tgz; do
  npm publish "$file" --registry http://127.0.0.1:4873/ --userconfig "$work/publish.npmrc" >/dev/null
  echo "published $(basename "$file")"
done

# From here every install on this machine goes through Verdaccio, which fetches other names from npm for it.
printf 'registry=http://127.0.0.1:4873/\n' > "$HOME/.npmrc"
: > "$work/log/commands.tsv"
git config --global user.name >/dev/null 2>&1 || git config --global user.name "Quickstart run"
git config --global user.email >/dev/null 2>&1 || git config --global user.email "run@example.invalid"

cd "$work"
rm -rf "$repo"
echo "prepared: registry on 127.0.0.1:4873 holds $(ls "$work/tarballs" | wc -l) tarballs; $repo deleted; terminals start in $work/app"
