Records shipped in the repo, loaded by the store (`synapse_hud/core/store.py`, ARC-0003). One record per JSON file,
in the node shape of `data/schemas/node.v1.schema.json`; the folders only group them.

- `kinds/`: one kind record per file (`kind.<name>`, ARC-0004). Adding to the HUD is adding a file here; the `kind`
  kind checks every kind record, itself included.
- `stores/`: the store nodes the kinds above fill (kinds, assets, templates, agents and providers, themes, services,
  styles, tools, config, renders), and the permission defaults (`store.permissions`): the rules every node starts from and can only tighten.
- `themes/`, `skins/`: the 21 themes and skins imported from Synapse_Overlay (`scripts/import_themes.py`).
- `styles/`: how each kind is drawn (ARC-0010): `style.theme` maps the theme in use to theme tokens, the others hold
  the approved REQ-0014 look of docks, buttons, menus, content and marks as values pointing at those tokens;
  `style.render` is the render tool's sheet, layers and defaults (ARC-0012).
- `assets/`: the icons the scene uses, as inline SVG asset records.
- `scene/`: the shipped docks (ARC-0016): Control, Notifications and Programs with T3 Code, their buttons,
  behaviours and the T3 Code menu.
- `menus/`, `behaviours/`, `templates/`: the kinds' default menus, the behaviours they run, and the empty dock,
  button and menu new ones are copied from; all sit in `store.templates`.
- `tools/`: the tool records (`tool.<name>`, REQ-0009) the UTCP manual and the matrix are generated from. A new tool is
  a new file here, plus code only for a capability that does not exist yet.
- `config/`: the service's config record (`config.service`: port, allowed web pages, manual version, request limits, and the
  watcher's restart wait and give-up count after the HUD stops unexpectedly, `synapse_hud/supervisor.py`), and
  `config.video_hide` (hiding for full-screen video, REQ-0024: its tick, grace, desktop classes and log words), and
  `config.scene_capture` (scene_capture and scene_snapshot, REQ-0048: margin, lift limit, keep counts, folder, words),
  and `config.new_dock` (the Docks menu's Make lines and dock_new: the template each copies, what runs on the new
  dock, which agents may ask for, their ask's words, and where a new dock goes).
- `layouts/`: the shipped layouts (`layout.<name>` in `store.layouts`, REQ-0027): Desk, Gaming, Quiet and Wide from
  Synapse_Overlay's layouts, each giving every shipped dock its place and every camera window (`hud.camera.*`) the
  overlay's camera-window place; the owner's own are saved beside them.
- `providers/`: one provider record per agent host (`provider.<name>` in `store.principals`, REQ-0010): T3 Code, herdr,
  Claude Code and Codex, each saying how its agent is identified, how the owner's answer reaches it (or none) and how its
  status is read. Adding a host is a new file here, plus adapter code only where the host needs one.
- `surfaces/`: Synapse's own surfaces in the sealed `store.surfaces`, which agents can neither see nor change: the
  trusted ask window (`hud.ask`) the window host draws for each ask, with its wording and its Approve and Refuse buttons.
- `settings/`: the settings registry's entries (Settings window rows), among them the bell's (Attention) and the
  Voice group's (REQ-0044).
- `voices/`: the voices store (`store.voices`: Kokoro's 54 voices, its two model files and its voices file, each file
  pinned by size and SHA-256) and the speech rules (`store.speech_rules`); `config/config.voice` holds the Voice
  page's and the speaking panel's (`scene/hud.voice*`) words and controls.

Attention items (REQ-0017) are not shipped: agents post them with the attention tools into `store.attention`
(`stores/attention.json`), which agents cannot change directly; the bell and its attention panel (`scene/`) show them.

The whole set is checked before any of it is loaded. It loads on first start and whenever a file here changes: new
records are added, a changed record replaces the stored one only if the owner has not changed it since, and a shipped
record he deleted is not brought back.
