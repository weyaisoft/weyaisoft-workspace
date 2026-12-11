<!-- trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 TST-0002 -->
# Facts about the capsuleer-schemas set (version 1)

- Every capsule has every setting; a capsule type only sets defaults and marks each setting on, locked, hidden or off.
- A value is decided by layers, lowest first: catalogue default, type default, the capsule's own value, shared,
  personal, global override. A locked setting always resolves to the type's value and refuses writes above it.
- Only values that differ from the layer below are stored.
- Version 1 has no type inheritance: each type sets its own defaults. Capsules nest through their home (a parent
  host), and family members (tabs, cells, setting fields) follow their family.
- Running strategies pin the capsule revisions they started with, so editing never changes a running bot.
- owner (today): "the schemas live in the Fork's DB. Changing a schema changes every capsule down the tree to match
  that schema, so when we have thousands of capsules we don't have to find every capsule and change every single one."
