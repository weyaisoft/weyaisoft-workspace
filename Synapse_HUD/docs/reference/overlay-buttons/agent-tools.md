# Agent tools (all 66)

## 1. What the owner sees and does

Nothing directly: these are the calls agents and services make on the overlay's tool server. What he sees is their
effect: a container drawn, an ask in the trusted window (approvals.md), a dock made after his Approve, the lights or the
voice changed at once. He issues each client's token with its scopes (security.md).

## 2. Behaviour

### How every call goes

```
POST /tools/<name> with Authorization: Bearer <token>; JSON body = the tool's args (UTCP body_field "args")
GET /utcp: the manual (utcp_version 1.0.1, manual_version 1.13.0), each tool with a self-contained input schema, its
  reply schema, tag = its scope, and an http call template naming ${SYNAPSE_OVERLAY_TOKEN}
checks in order: path; Origin; token; tool known; POST; the tool's scope; body length (4,000,000 bytes; 16,000,000
  for attention_post); JSON; nesting 64; the input schema; programs scope for an item that starts a program;
  items scope as well for layout_save and layout_show; programs as well for dock_slot_start
errors {error "code: reason", detail}: refused (400), no_grant (403, io tools), out_of_scope (403), internal (500, the
  exception's kind only)
```

### The tools

Inputs marked * are required. "At once" means no ask; "asks first" means an ask on the trusted window naming the
caller, reply {status asked, ask_id, expires_in_s}, the outcome as the ask's event or ask_wait's reply.

| Tool | Scope | Inputs | What it does | Approval rule |
|---|---|---|---|---|
| container_create | items | container_id*, container, items (60 max) | Creates a container of the caller's with its first items, all or none; drawn while it holds an item | None; an item starting a program needs programs |
| container_list | items | none | The caller's containers and every shared one, without items | None |
| container_get | items | container_id*, owner | One container and its items as stored | None |
| container_delete | items | container_id*, expected_version* | Deletes the caller's container; others with items in it get a closed event | None; wrong version answers conflict |
| item_add | items | container_id*, item*, owner, position | Adds an item to the caller's or a shared container | None; program item needs programs |
| item_update | items | container_id*, item_id*, expected_version*, item*, owner | Replaces the caller's item (id, owner, position stay) | None; program item needs programs |
| item_move | items | container_id*, item_id*, expected_version*, position*, owner | Moves the caller's item; the rest shift | None |
| item_remove | items | container_id*, item_id*, expected_version*, owner | Removes the caller's item, or any item in the caller's container | None |
| events_wait | items | after, timeout_s (300 max) | The caller's events after a seq, waiting | None |
| event_result | items | seq*, offset | A long command result's JSON in 40,000-character pages | None |
| skins_list | styles | none | Skins, themes, the active skin, refused files | None |
| skin_set | styles | skin_id* | Uses a skin for every part, kept across restarts | At once |
| theme_save | styles | theme* | Saves a theme as the owner's own | At once |
| skin_save | styles | skin* | Saves a skin as the owner's own | At once |
| frame_reset | styles | container_id*, monitor | Forgets the owner's frame for the caller's container | At once |
| frame_set | styles | container_id*, monitor, opacity, locked, click_through, size | Sets the frame of the caller's container | At once; own containers only |
| layouts_list | styles | none | Saved container layouts and refused files | None |
| layout_save | styles | layout_id*, label | Saves the caller's containers and the skin as a layout | At once; needs items too |
| layout_show | styles | layout_id* | Creates a saved layout's containers and uses its skin | At once; needs items; program items need programs |
| approval_ask | approvals | tool*, inputs_sha256*, what*, detail, monitor, timeout_s | Asks the owner to approve one call of the caller's tool | Is the ask |
| ask_wait | approvals | ask_id*, timeout_s | Waits on the caller's ask; the grant once | None |
| grant_redeem | approvals | grant*, tool*, inputs_sha256* | Spends a grant on the caller's own call | None |
| mode_active | settings | after_version, timeout_s | The active capture mode, waiting for a newer version | None |
| modes_list | settings | none | Every mode and refused files | None |
| mode_request | settings | action*, mode_id* | Switch, hide or delete a mode | At once if it turns on nothing new; else asks first; rule breaks refused |
| approval_mode_get | settings | none | The caller's approval mode and since | None |
| approval_mode_request | settings | mode* | Sets the caller's approval mode | ask at once; bypass asks first |
| settings_get | settings | keys, after_version, timeout_s | the owner's settings and version, never a secret | None (read-only) |
| panels_get | settings | none | What each overlay panel is and does (panels.json) | None (read-only) |
| attention_post | attention | attention-item.v1 | Puts an item in front of the owner | None |
| attention_get | attention | id*, wait_s | One of the caller's items and its answer | None |
| attention_list | attention | status | The caller's newest 100 items | None |
| attention_withdraw | attention | id* | Closes the caller's open item | None |
| attention_show | attention | id*, bell, monitor, open | Calls the owner to an item: moves the bell, opens the panel | Only while Agents can bring up the bell is on |
| scene_get | scene | none | Everything on screen as the owner sees it | None (read-only) |
| scene_capture | scene | none | A screen picture of the overlay | None |
| scene_snapshot | scene | none | Every overlay window pictured by its own browser | None |
| part_get | scene | key*, item_id | One part on screen describing itself | None (read-only) |
| docks_list | scene | none | the owner's docks and slots, never a path | None (read-only) |
| services_list | scene | none | the owner's services and what may be asked for each | None (read-only) |
| cameras_list | scene | none | the owner's cameras, never a stream address | None (read-only) |
| screens_list | scene | none | the owner's phones, tablets and TVs | None (read-only) |
| monitor_get | scene | none | The stack monitor's figures, services and hosts | None (read-only) |
| lights_get | scene | none | The PC's lights | None (read-only) |
| lights_set | lights | off, brightness, follow (one or more) | Sets the lights as the Lights menu does | At once (DEC-0009) |
| service_request | control | name*, act* | Enable, disable, restart or unload a service | Asks first; unchanged when already so |
| camera_window | control | camera_id*, act* | A camera's own window | stop, close at once; open, start ask first; unchanged when already so |
| dock_new | control | kind | Makes a new dock (empty or most used) | Asks first |
| dock_apps | control | search | Start menu apps a dock can hold | At once (read) |
| dock_add | control | dock*, app_id* | Adds a Start menu app to a dock | Asks first; unchanged if held; locked or full refused |
| dock_slot_start | control | dock*, slot* | Starts a slot's program | At once; needs programs too |
| dock_edit | control | dock*, op*, label | Rename, lock, unlock or remove a dock | Asks first; unchanged when already so |
| voice_set | control | on, volume (one or more) | Sets Speak and Volume | At once |
| screen_layout_set | control | screen*, layout* | Sets a screen's Feed layout | At once; unchanged when already so |
| settings_open | control | group* | Opens Settings on a group | At once (nothing stored) |
| overlay_hide | control | hidden* | Hide everything or show again | At once (nothing stored); unchanged when already so |
| overlay_on_request | control | on* | the owner's Overlay on switch | Asks first; unchanged when already so |
| screen_show_request | control | screen*, field*, on* | One of a screen's show switches | Asks first; unchanged when already so |
| linked_host_set | control | name*, ssh_target*, agent_port* | Links a machine and runs its Set up | Asks first |
| monitor_panel | control | open* | Opens or shuts the stack monitor panel | At once; unchanged when already so |
| input_post | io | io-entry fields (kind*, text*) | Adds an entry to the input stream | The caller's io-grants row |
| output_post | io | io-entry fields (kind*, text*) | Adds an entry to the output stream | The caller's io-grants row |
| io_update | io | id*, one or more changes | Changes the caller's own partial entry | The row's post switch for that stream |
| input_read | io | after, from, kind, conversation, timeout_s | Reads the input stream | The caller's io-grants row |
| output_read | io | after, from, kind, conversation, timeout_s | Reads the output stream | The caller's io-grants row |
| io_access_request | io | four switches (one true), kinds, own_only, why | Asks for stream access | Asks first; unchanged when already allowed; only widens |

### Notes per tool

Tools with a page of their own:

- approval_ask, ask_wait, grant_redeem, approval_mode_get, approval_mode_request: approvals.md.
- mode_active, modes_list, mode_request: capture-modes.md.
- settings_get: settings-get.md. settings_open, overlay_on_request: settings.md.
- attention_post, attention_get, attention_list, attention_withdraw, attention_show: bell.md.
- scene_capture, scene_snapshot: scene-capture.md. overlay_hide: hide-everything.md.
- skins_list, skin_set: theme.md. layouts_list, layout_save, layout_show: layout.md.
- frame_set, frame_reset: dock-menu.md (and window-frame.md for what a frame holds).
- docks_list, dock_new: docks.md. dock_apps, dock_add, dock_edit: dock-menu.md. dock_slot_start: program-slot.md.
- services_list, service_request: services.md. cameras_list, camera_window: cameras.md.
- screens_list, screen_show_request: screens.md. screen_layout_set, input_post, output_post, io_update, input_read,
  output_read, io_access_request: feed.md.
- monitor_get, monitor_panel: stack-monitor.md. linked_host_set: linked-hosts.md.
- lights_get, lights_set: lights.md. voice_set: mute-the-voice.md, voice.md.

Tools with no page:

```
containers and items (hub.py):
  every call names the caller (its token's principal); one store transaction each
  a client sees and changes its own containers; a container its owner marks shared is listed to every client, which
    may add items and change, move or remove its own; the owner may also remove any item in it
  ids starting approvals-, settings-, attention-, programs-, monitor-, camera-, io-feed, io-voice are the overlay's and
    refused; so are the overlay's own block types
  every container and item has a version, +1 per change; a change inside a container counts as a change to it; a
    change naming another version changes nothing and answers {status conflict} with what is stored
  at most 60 items per container (one block each); drawn while it holds at least one
  container_create of an id the caller already has -> refused "container <id> already exists; delete it first or
    change its items"; item_update cannot change item_id
  container_delete: only the owner; other item owners get a closed event
  buttons: command (a service's tool, inputs may bind a value control {"$control": item_id}), program, event, close;
    checked when added and again at the click; each state is the button's state and an event to its owner; a command
    answering needs_approval asks the owner (approvals.md)
  a lifetime in seconds ends the container at the tick (no event); toasts and lapsed containers go at a restart; every
    other container is drawn again at start
events_wait: the caller's events only (button states and results, named events with their controls' values,
  containers closed); the last 1000 events kept; at most 40,000 characters a reply with more and last_seq; a result
  over 4000 characters of JSON comes as result_chars and result_summary
event_result: that result's JSON text in 40,000-character pages from offset; kept while its event is (results held
  to 20,000,000 characters in all, oldest first)
theme_save: a theme checked against overlay-theme.v2 (or TA's v1) and written to <styles>/themes/<id>.json as
  the owner's own; the same id as a built-in replaces it; any text size an older file sets is dropped; reply {saved,
  refused}
skin_save: a skin checked against overlay-skin.v1, its theme_id must exist; written to <styles>/skins/<id>.json; the
  active skin saved again -> every part drawn again
panels_get: panels.json's panels and parts (title, layout part, what opens it, each action's icon, tooltip, what it
  does, the panel it opens) and refused (why the file was last refused; the last good copy in use)
scene_get: the layout and skin in use, overlay_on, all_hidden, the monitors and every part drawn (the overlay's and
  every client's) as part_get describes it; never a secret, a button's tool or inputs, or a camera stream's address
part_get: one part by key (an overlay part such as settings-cog, or owner/container_id): what it is and what opens it
  or what clicking it does, monitor, rect, moved_by_owner, its items as drawn with each control's label and what it
  does, its rule (always, hover or hotkey, hide_after_s, hide_under_pointer), visible and hidden_because, the layout
  and skin it follows (theme.values), its schema; with item_id just that item
```

## 3. Sources

Read at Synapse_Overlay master `885a329` (2026-11-16). The count, 66, is the TOOLS table at that commit.

- Tool table: `synapse_overlay/service.py:299-719` (scope, description, input and reply schemas per tool);
  `service.py:71-90` (manual version, scopes, body limits), `service.py:230` (container ids),
  `service.py:723-729` (items and programs as well).
- Server and checks: `service.py:780-854`, `service.py:1082-1096`.
- Handlers: `service.py:857-1068`; the overlay features' tools `synapse_overlay/agent_tools.py:1-27`,
  `agent_tools.py:74-364`.
- Containers and items: `synapse_overlay/hub.py:3-45`, `hub.py:65-80` (prefixes and limits), `hub.py:353-600`;
  bounds `synapse_overlay/store.py:8-9`, `store.py:36-37`, `store.py:236-251`.
- theme_save, skin_save: `service.py:906-915`; `synapse_overlay/style.py:58-75` (without_size), `style.py:324-338`.
- panels_get: `service.py:989-990`; `synapse_overlay/panels.py:155-160`.
- scene_get, part_get: `service.py:505-511`, `service.py:534-542`; `synapse_overlay/scene.py:254`, `scene.py:367`.
- Settled: archive/PRD/prd.json REQ-0007 rev 7 (the tool list then, self-contained schemas), REQ-0008 rev 7 (a
  token per agent and its scopes); DEC-0009 (lights_set at once) and DEC-0012 (setup changes asked first), cited at
  `service.py:84`, `agent_tools.py:2`, `agent_tools.py:9-14`.

## 4. What the HUD does not have yet

The HUD's tools are records in `data/seed/tools/` (74 of them), each naming a permission and a capability; whether a
call goes ahead, asks or is refused comes from permission rules (`data/seed/stores/permissions.json`), not a per-tool
scope. Its own generic tools (act, answer, create, delete, describe, find, move, matrix, render, render_save,
render_label, render_comment, feed_clear) have no overlay counterpart of the same name.

Has (61), by the overlay's name: mode_active, modes_list, mode_request, settings_get, attention_post, attention_get,
attention_list, attention_withdraw, attention_show (`data/seed/tools/attention_show.json`, issue 326), scene_capture,
scene_snapshot, services_list, cameras_list, screens_list, lights_get, lights_set, service_request, camera_window,
dock_new, voice_set (`data/seed/tools/tool.voice_set.json`), settings_open, overlay_hide (as `hide`,
`data/seed/tools/hide.json`), screen_show_request, linked_host_set, input_post, output_post, monitor_get,
monitor_panel (hud/monitor-strip; monitor_panel acts at once, as the overlay's: checked as act and
action:monitor_panel on the panel's dock, which the permission defaults allow for agents and providers),
approval_ask, ask_wait, grant_redeem, approval_mode_get, approval_mode_request (hud/approvals, issue 343; approvals.md
section 4), and, from hud/agent-tools (issue 354): container_create, container_list, container_get, container_delete,
item_add, item_update, item_move, item_remove, events_wait, event_result, scene_get, part_get, docks_list, skins_list,
skin_set, theme_save, skin_save, frame_reset, frame_set, layouts_list, layout_save, layout_show, panels_get, dock_apps,
dock_add, dock_slot_start, dock_edit and overlay_on_request.

Containers, items and events (`synapse_hud/core/containers.py`, `config.containers`): a container is a top-level dock
of its owner's, which the window host draws while it holds an item; its items are nodes of the kinds of the same names
(number_input's min and max kept as the kind's minimum and maximum), and a button's action is its behaviour (command:
tool.run, whose needs_approval asks the owner through core/approvals.py; program: program.start; event: container.event;
close: container.close). The dock kind's `container` field and the item face's `item` field keep what the kinds do not
(container id, part, group, shared, versions, an item's id, type, group, icon and source_ref). Limits, reserved
prefixes, the items each part holds, the event log, long results and every refusal's words are `config.containers`.
Checked as tool:items (allowed for agents and providers by the permission defaults); an item that starts a program is
checked as tool:programs as well, an ask for agents by the defaults (the overlay's programs scope), whose words show
the owner each program with its arguments and folder, the agent's control, bidi and line-separator characters written
as their codes; an ask that would need more than config.containers' programs_ask_max characters is refused, never
cut. To agents (scene_get, part_get) a command or program button reads as the overlay's words that hide its tool and
program, never its own line naming them; describe and find show those words too, in place of the button's does and its
behaviour's description, to anyone but its owner and the owner.

The rest (`synapse_hud/core/scene_read.py`, `core/themes.py`, `core/docks.py`, `config.agent_tools` for every ask's and
refusal's words): scene_get, part_get, docks_list, panels_get, skins_list, layouts_list and dock_apps are reads, checked
as tool:describe, each dock read only where the rules let the caller describe it and see it. skin_set, theme_save,
skin_save, frame_reset, frame_set, layout_save and layout_show are checked as tool:styles, an ask for agents and
providers by the defaults until the owner allows it for an agent (as he grants the overlay's styles scope per token);
layout_save and layout_show as tool:items too. Saved container layouts are `container_layout` records
in `store.container_layouts`, each its saver's. dock_add, dock_edit and overlay_on_request always ask the owner first
(owner_says: only his Approve lets them through; each ask names the agent, as the overlay's do), as action:dock_add
or action:dock_edit on the dock and action:overlay_on_request on the Overlay on setting; with his grant the change is
made as his own click on the dock's menu, or his switch, makes it. dock_slot_start runs the slot as the caller
(capability:program.start, an ask for agents by the defaults: the overlay's programs scope).

Differences from the overlay, each for a HUD rule or a HUD fact:

- A button's action is shown by container_get as its kind (and an event's name), never its service, tool, inputs or
  program (REQ-0048: a behaviour's inputs are writeOnly); a saved layout's containers field is writeOnly too.
- Events are live state (BRN-0015): a restart starts them empty, as every run's; containers stay and are drawn again.
- Only the owner's own click makes a button's events: a run of another's button by an agent's act makes none, and
  container.event and container.close refuse it.
- Owners are named as the overlay names principals: agent:x and provider:x are x (as approval_ask names them).
- A choice's option ids are any text up to 200 characters (kind.choice widened to the overlay's rule); a heading's and
  a status's text stay at the kinds' 500 characters, which container_create's input schema says.
- The overlay's one-to-four-character button icon is kept but not drawn (the HUD's icon is an asset).
- the owner's typed values reach a container's text and number fields (the page's change message); a toggle or choice
  click on an agent's container is not sent by the page yet.
- Style, layout and panel files are records the store checks when written, so refused is always empty.
- An agent's theme_save or skin_save never takes a built-in's id (refused, built_in), and the trusted ask surface is
  drawn only in built-in looks: the theme in use when it is built in, else the themes store's fallback, with a
  built-in skin (themes.trusted_look), so no theme or skin an agent saves changes how an ask looks.
- A skin is a theme with changes for some parts: skin_set puts its theme in use, and the skin in use is the one whose
  theme is in use.
- A frame is one per dock (its settings), not one per monitor: frame_reset's monitor names no other, and frame_set
  checks a named monitor against the one the container's fields name.
- A saved layout of the same id is replaced only by its saver; another client's is refused. layout_show shows only
  the caller's own layouts (the owner's any): a layout keeps its buttons whole, and a button's owner gets its results, so
  another client's command buttons and inputs never pass to the caller. What it checks and asks about is the one read
  it shows.
- the owner's docks are the top-level docks of his or Synapse's whose menu adds apps (config.agent_tools); ids are node ids.
- A rename's new label is the ask's what (the agent's text), never the surface's own words.

Lacks (5), all lane 9's (the Feed): screen_layout_set, io_update, input_read, output_read and io_access_request.
Whether the generic create may add a theme or skin record under `store.themes`: UNTRACED.
