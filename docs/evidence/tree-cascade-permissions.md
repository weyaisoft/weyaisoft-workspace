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
  new parent allows; no matching rule is deny. `request` lets an ask answer through with a matching grant (spending
  it) or the caller's bypass mode, else opens an ask. `approve` takes only `owner` and returns the grant token once;
  only its SHA-256 is kept, bound to caller, action and the canonical-JSON SHA-256 of the inputs. `refuse`,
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
