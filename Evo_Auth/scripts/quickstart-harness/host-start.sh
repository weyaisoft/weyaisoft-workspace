#!/usr/bin/env bash
# Starts one timed quickstart run in a VM (scripts/quickstart-harness, IMP-0132, TST-0255). Run it from Evo_Auth/ on the PC
# that has the fleet-vm skill, in a checkout of the commit to be tested, with the tree clean (it archives HEAD):
#   bash scripts/quickstart-harness/host-start.sh <stack> <out folder>
# <stack> is tanstack-server, tanstack-convex or nextjs-server. It forks the prepared base VM (t3-9a590638-1), puts this
# commit's Evo_Auth/ in it, builds it, runs prepare.sh (packs and publishes to the VM registry, deletes the repository from
# the VM), copies the stack's page to the VM, and writes <out folder>/prompt.md: the brief for the agent that follows the
# page. It prints the VM's name. Nothing leaves the VM except the stack's public dependencies, fetched through Verdaccio.
# The VM is removed by host-finish.sh; if this script fails after the fork, it prints the name to remove with
#   python ~/.claude/skills/fleet-vm/scripts/fleet_vm.py rm <name>
set -eu
stack=$1
out=$(mkdir -p "$2" && cd "$2" && pwd)
here=$(cd "$(dirname "$0")" && pwd)
evo=$(cd "$here/../.." && pwd)
BASE=${QS_BASE_VM:-t3-9a590638-1}
FLEET=${FLEET_VM:-$HOME/.claude/skills/fleet-vm}
# The PC's shared interpreter (AGENTS.md: never bare python); FLEET_PY overrides it.
PY=${FLEET_PY:-$HOME/.fleet/python/Scripts/python.exe}
fleet() { (cd "$FLEET" && "$PY" scripts/fleet_vm.py "$@"); }
case "$stack" in
  tanstack-server | tanstack-convex | nextjs-server) ;;
  *) echo "unknown stack '$stack'" >&2; exit 2 ;;
esac
page="$evo/docs/quickstart/$stack.md"
[ -f "$page" ] || { echo "$page does not exist" >&2; exit 2; }
[ -z "$(git -C "$evo" status --porcelain -- .)" ] || { echo "the tree is not clean: commit first, the run tests HEAD" >&2; exit 2; }

archive="$out/evo-auth.tar.gz"
git -C "$evo" archive --format=tar.gz --prefix=Evo_Auth/ -o "$archive" HEAD
forked=$(fleet fork "$BASE" 2>&1) || true
vm=$(printf '%s\n' "$forked" | tail -n 1 | tr -d '\r')
case "$vm" in
  t3-*) ;;
  *) printf '%s\n' "$forked" >&2; echo "the fork was refused (a full host refuses it): nothing was made. Stop no one else's VM; try again when memory is free." >&2; exit 3 ;;
esac
echo "$vm" > "$out/vm.txt"
echo "VM: $vm"
trap 'echo "failed: remove the VM with: (cd $FLEET && $PY scripts/fleet_vm.py rm $vm)" >&2' ERR

fleet cp "$archive" "$vm:/tmp/evo-auth.tar.gz"
fleet exec "$vm" --timeout 1500 -- "rm -rf ~/w/Evo_Auth && mkdir -p ~/w && tar -xzf /tmp/evo-auth.tar.gz -C ~/w && cd ~/w/Evo_Auth && git init -q && git add -A && git -c user.name=qs -c user.email=qs@example.invalid commit -qm base && git ls-files -z | xargs -0 rm -f && git checkout -q -- . && pnpm install --frozen-lockfile && pnpm build"
fleet exec "$vm" --timeout 1500 -- "bash ~/w/Evo_Auth/scripts/quickstart-harness/prepare.sh ~/w/Evo_Auth ~/qs"
fleet cp "$page" "$vm:/tmp/page.md"
fleet exec "$vm" -- 'cp /tmp/page.md ~/qs/page.md'

# The agent's brief: the template, with the VM's name and the page's text, and nothing else.
{
  sed -e "s|@VM@|$vm|g" -e "s|@FLEET@|$FLEET|g" -e "s|@PY@|$PY|g" "$here/prompt-template.md"
  echo
  echo "## The page"
  echo
  cat "$page"
} > "$out/prompt.md"
echo "brief for the agent: $out/prompt.md"
echo "when it is done: bash scripts/quickstart-harness/host-finish.sh $stack $vm $out"
