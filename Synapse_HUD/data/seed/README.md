Records shipped in the repo, loaded by the store (`synapse_hud/core/store.py`, ARC-0003). One record per JSON file,
in the node shape of `data/schemas/node.v1.schema.json`; the folders only group them.

- `kinds/`: one kind record per file (`kind.<name>`, ARC-0004). Adding to the HUD is adding a file here; the `kind`
  kind checks every kind record, itself included.
- `stores/`: the store nodes the kinds above fill (kinds, assets, templates, agents and providers, themes, services), and the
  permission defaults (`store.permissions`): the rules every node starts from and can only tighten.

The whole set is checked before any of it is loaded. It loads on first start and whenever a file here changes: new
records are added, a changed record replaces the stored one only if the owner has not changed it since, and a shipped
record he deleted is not brought back.
