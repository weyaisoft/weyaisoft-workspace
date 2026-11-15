# Evidence: tree, cascade and permission engine (IMP-0006, TST-0003)

Built and tested on the owner's PC inside the repo only: the repo `.venv`, temp databases under the system temp folder
(removed by each test), an injected clock (no sleeps), never `runtime/hud.db`. No process, window or port involved.

## What was built

- **Placement and loops, on every write** (`synapse_hud/core/store.py`, `synapse_hud/core/kinds.py`): a node's kind
  must name its parent's kind in `sits_under`, the parent's kind must name it in `holds`, a node with no parent must
  be of a `top_level` kind (`*` is any), and a parent that is the node itself or inside it is refused in plain words
  (`dock.control cannot go inside button.inner, which is inside dock.control; nothing was changed`). The store checks
  this on create and update, so a move through any path meets the same rules; a node whose kind changes must still
  fit its children; `check_all` (the seed and every kind change) reports misplaced nodes and loops too.
- **Tree** (`synapse_hud/core/tree.py`): `create`, `create_from_template` (a node in `store.templates` and everything
  under it, with new ids), `move` (the parent ID and, if given, the order), `delete` (the node and its subtree in one
  transaction), `path`, `subtree`, and `settings`: every declared setting resolved by cascade, nearest set value
  first, else the declaring kind's default; object values merge key by key; each leaf names its source (a node id or
  `kind.<name>`).
- **Permissions** (`synapse_hud/core/permissions.py`): rules read from the permission defaults node
  (`store.permissions`) and then each node from the top down. On one node the most specific matching rule wins;
  down the tree the strictest answer so far stands, so a child can only tighten and a moved node gets no more than its
  new parent allows; every node starts from the defaults' answer, which is deny when none of their rules match, so
  no rule below can turn that deny into ask or allow. `request` lets an ask answer through with a matching grant (spending
  it) or the caller's bypass mode, else opens an ask. `approve` takes only `owner` and returns the grant token once;
  only its SHA-256 is kept, bound to caller, action, node and the canonical-JSON SHA-256 of the inputs, timed on a
  monotonic clock. `refuse`,
  `pending`, approval modes (`set_approval_mode`, bypass only from `owner`, `standing_warnings`, `warning_closed`).
- **Data**: `kind.permission` declares `grant_lapse_s` (default 300) and `ask_timeout_s` (default 600), read from
  `store.permissions` only; `data/seed/stores/permissions.json` holds the defaults (the owner allow everything; agents
  and providers ask by default, with describe and find at once); `kind.dock` holds `*`, so a dock takes any kind whose
  own `sits_under` names dock (REQ-0004's "content elements of any kind"), and a new content kind is still one record.

## Checks run

`.venv/Scripts/python.exe -m unittest tests.test_tree -f -v`:

```
test_bypass_is_owner_alone ... ok
test_child_cannot_loosen_a_permission ... ok
test_grant_works_once_lapses_and_is_not_spent_by_a_mismatch ... ok
test_loop_move_is_refused ... ok
test_moved_node_keeps_its_own_settings_and_inherits_the_rest ... ok
test_template_copies_its_contents_and_delete_takes_the_subtree ... ok
Ran 6 tests in 3.141s
OK
```

Each TST-0003 test was then run with the behaviour it guards patched out at run time (source untouched) to confirm it
can fail: loop check removed, strictest-wins reversed, grant not spent or not bound, lapse removed, cascade cut to the
node itself, placement removed. Every one failed.

`.venv/Scripts/python.exe -m unittest discover -s tests -f`: `Ran 18 tests ... OK` (store, kinds and seed are shared
core, so the store tests and the project's small set ran too).

## Not covered here

- The trusted ask window and the hand-over of a grant to the agent that asked (IMP-0010, TST-0014); tools that call
  `request` and answer "already so" without asking (IMP-0012).
- The instant defaults REQ-0008 lists (lights, voice, a screen's layout, opening Settings, hiding the overlay, the
  monitor panel, cameras, starting a dock slot) go into `store.permissions` as rules when their tools exist; today's
  defaults cover the tree tools.
- Asks, grants and approval modes are held in memory: a restart ends pending asks, lapses grants and starts every
  caller at ask. Keeping approval modes across restarts belongs with the modes store (REQ-0011).

## Review A (security size, loop 1)

- A child could loosen the defaults' deny: with no matching rule in `store.permissions` (any `screen:` caller), a
  node's own `allow` became the answer. Fixed: the defaults' answer (deny when nothing matches) is where every node
  starts. Regression check in `test_child_cannot_loosen_a_permission`.
- A grant was not bound to the node: approved for one node, it was redeemed (and spent) on another with the same
  inputs. Fixed: the grant carries the ask's node. Regression check in the grant test.
- Grants and asks were timed on the wall clock, so changing the PC's time stretched them. Now `time.monotonic`.
- After merging main, deleting `kind.button` was accepted again (the branch's `kind.dock` holds `*`, so nothing named
  it) and left thirteen content kinds whose schemas `$ref` the button's face unresolvable. Fixed: a kind record whose
  schema refers to a kind or definition not in the store is refused, so the delete is refused. Caught by main's
  existing check in `test_record_breaking_its_kind_is_refused`.

## Review B (security size, loop 1)

- A's node binding used only the node's id, so a grant still redeemed after the node was moved, or after it was
  deleted and a different node made under the same id. Fixed: the grant also carries the SHA-256 of the node's record
  when asked (`store.content_hash`: place, kind, fields, settings and rules, not revision); a call on a node that has
  changed since is refused and does not spend it. Regression check in the grant test.
- Checked and left: the defaults' deny holds against wildcard and most-specific rules on any node below (a node's rule
  only replaces the answer when stricter); `$ref`s to `https:` and `file:` URIs are refused without any fetch; the
  `$ref` check runs on seed load, kind create, update and delete and template copies (all go through `check_all` or
  `Store.create`); the injected test clock still drives every expiry.

## Review A (security size, loop 2)

No findings to fix in B's change. Checked: the node hash is taken the same way at ask and redeem (both from
`store.get`, so seed and edited records alike, own settings only, canonical sorted JSON, revision left out); a missing
node raises `NotFound` from `resolve` before any grant is looked at, so a grant never redeems against a node that is
gone; a rule change on an ancestor is read fresh on every call (a deny there refuses without spending the grant, an
allow needs no grant); adding a sibling or editing the parent leaves the grant usable (probed, not kept as a test).
Placement, loop and cascade tests still pass.

Left for triage:
- Moving an ancestor, or adding or moving nodes under the granted node, does not void the grant. The rules are still
  read on the new path, so nothing is allowed past them, but what a move or delete takes with it can differ from what
  the owner saw. (`synapse_hud/core/permissions.py:121`)
- Any edit to the granted node's own record by another caller voids the owner's approval; repeated, it would make his
  approvals for that node useless. Needs update rights on the node. Nuisance only.
- A node deleted between `resolve` and the hash in `request` gives `AttributeError` instead of `NotFound`. Race only.
- Nodes named inside the inputs (a move's target) are bound by id only, not by content.
