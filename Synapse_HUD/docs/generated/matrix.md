# Element and tool matrix

Generated from the kind and tool records by `scripts/hud_matrix.py` (ARC-0014). Never edit by hand: change the records and run it again.

## Kinds

| Kind | Inputs | Outputs | Actions | Tools | Capabilities |
| --- | --- | --- | --- | --- | --- |
| agent_tools | - | - | - | describe, find | - |
| approval_modes | - | - | - | - | - |
| approvals | - | - | - | describe, find | approvals.mode |
| asset | - | - | - | describe, find, act, create, move, delete, render | - |
| attention_item | - | - | - | - | - |
| attention_list | - | - | - | describe, find | - |
| auto_hide | - | - | - | describe, find | - |
| behaviour | - | result | run | describe, find, act, create, move, delete | - |
| button | - | state | press | describe, find, act, create, move, delete, render | container.close, container.event, edit, event.send, feature.not_built, hide_everything, node.remove, node.reorder, open, program.close, program.restart, program.start, setting.change, show, tool.run, voice.say, voice.stop |
| camera_list | - | - | - | describe, find | camera.pick, camera.window |
| camera_view | - | - | - | describe, find | camera.window |
| choice | value | changed | - | describe, find, act, create, move, delete, render | event.send, open, program.close, program.start, setting.change, show, tool.run |
| code | - | - | - | describe, find, act, create, move, delete, render | event.send, open, program.close, program.start, setting.change, show, tool.run |
| comment | - | - | - | describe, find, act, create, move, delete | - |
| config | - | - | - | describe, find | - |
| container_layout | - | - | - | describe, find | - |
| containers | - | - | - | describe, find | - |
| dock | - | - | show, hide, edit | describe, find, act, create, move, delete, render | dock.fill_most_used, dock.own_icons |
| feed | - | - | - | describe, find | - |
| feed_view | - | - | - | describe, find | - |
| heading | - | - | - | describe, find, act, create, move, delete, render | event.send, open, program.close, program.start, setting.change, show, tool.run |
| hotkeys | - | - | - | describe, find | hide_everything, feature.not_built, open |
| kind | - | - | - | describe, find, act, create, move, delete | - |
| launcher | - | - | - | describe, find | dock.new, setting.change, camera.window |
| layout | - | - | - | describe, find | - |
| layout_list | - | - | - | describe, find | layout.auto, layout.lights, layout.save, layout.theme, layout.use |
| light_list | - | - | - | describe, find | lights.set |
| linked_hosts | - | - | - | describe, find | - |
| list | - | - | - | describe, find, act, create, move, delete, render | event.send, open, program.close, program.start, setting.change, show, tool.run |
| mark_arrow | - | - | - | describe, find, act, create, move, delete, render | event.send, open, program.close, program.start, setting.change, show, tool.run |
| mark_box | - | - | - | describe, find, act, create, move, delete, render | event.send, open, program.close, program.start, setting.change, show, tool.run |
| mark_label | - | - | - | describe, find, act, create, move, delete, render | event.send, open, program.close, program.start, setting.change, show, tool.run |
| mark_spot | - | - | - | describe, find, act, create, move, delete, render | event.send, open, program.close, program.start, setting.change, show, tool.run |
| menu | - | - | open | describe, find, act, create, move, delete | - |
| menu_entry | - | - | choose | describe, find, act, create, move, delete | dock.add_app, dock.add_script, dock.fill_most_used, dock.new, dock.rename, dock.reset, dock.set_shown, edit, event.send, layout.program, node.move, node.remove, node.reorder, open, program.close, program.restart, program.start, setting.change, show, tool.run |
| mode | - | - | - | describe, find | - |
| mode_list | - | - | - | describe, find | mode.ask |
| mode_state | - | - | - | describe, find | - |
| monitor_alert | - | - | - | describe, find | - |
| monitor_bar | - | - | - | describe, find | - |
| monitor_bars | - | - | - | describe, find | - |
| monitor_card | - | - | - | describe, find | - |
| monitor_readout | - | - | - | describe, find | - |
| monitor_source | - | - | - | describe, find | - |
| monitor_tab | - | - | - | describe, find | - |
| monitor_view | - | - | - | describe, find | program.start, service.tool |
| new_dock | - | - | - | describe, find | - |
| number_input | value | changed | - | describe, find, act, create, move, delete, render | event.send, open, program.close, program.start, setting.change, show, tool.run |
| permission | - | - | - | describe, find, act, create, move, delete | - |
| principal | - | - | - | describe, find | - |
| provider | - | - | - | describe, find, act, create, move, delete | - |
| render | - | - | - | describe, find, act, create, move, delete, render, render_label, render_comment | - |
| scene_capture | - | - | - | describe, find | - |
| screen_list | - | - | - | describe, find | screen.show |
| service | - | - | - | describe, find, create, delete | - |
| service_list | - | - | - | describe, find, act | service.disable, service.enable, service.restart |
| setting | - | - | - | describe, find | - |
| setting_group | - | - | - | describe, find | - |
| settings_view | - | - | - | describe, find | - |
| skin | - | - | - | describe, find, act, create, move, delete | - |
| speech_rules | - | - | - | describe, find | - |
| status | - | - | - | describe, find, act, create, move, delete, render | event.send, open, program.close, program.start, setting.change, show, tool.run |
| store | - | - | - | describe, find, act, create, move, delete, render, render_save | - |
| style | - | - | - | describe, find, act, create, move, delete | - |
| text | - | - | - | describe, find, act, create, move, delete, render | event.send, open, program.close, program.start, setting.change, show, tool.run |
| text_input | value | changed | - | describe, find, act, create, move, delete, render | event.send, open, program.close, program.start, setting.change, show, tool.run |
| theme | - | - | - | describe, find, act, create, move, delete | - |
| toggle | value | changed | toggle | describe, find, act, create, move, delete, render | event.send, open, program.close, program.start, setting.change, show, tool.run |
| tool | - | - | - | describe, find | - |
| video_hide | - | - | - | describe, find | - |
| voice | - | - | - | describe, find | - |
| voice_model | - | - | - | describe, find | - |
| voice_pack | - | - | - | describe, find | - |
| voice_page | - | - | - | describe, find | - |

## Tools

| Tool | Permission | Capability | Works on | Description |
| --- | --- | --- | --- | --- |
| act | tool:act | node.act | * | Does one of an element's actions (press a button, show a dock, open a menu) or sets one of its inputs (a control's value). |
| answer | tool:answer | ask.answer | - | the owner's answer to one of your own asks, given on the trusted ask surface: waiting, approved (with the grant, given once: call the asking tool again with the same inputs and this grant), refused, or unknown. |
| approval_ask | tool:approval_ask | approvals.ask | - | Ask the owner to approve one call of one of your tools with exact inputs. The ask is drawn on the trusted surface above everything else, naming you, with what (your words for the step) and detail as plain text and Approve and Refuse; only his click there answers it. Unanswered after timeout_s (default: the permission defaults' ask_timeout_s) it ends cancelled. Wait for the answer with ask_wait; an ask event also tells you when it ends. |
| approval_mode_get | tool:approval_mode_get | approvals.mode_get | - | Your approval mode and since when: ask (the default: ask the owner with approval_ask before any step that needs approval) or bypass (the owner let you act without asking him first with approval_ask). Read it before such a step. It is only a mode you read: every ask the HUD itself makes still happens. |
| approval_mode_request | tool:approval_mode_request | approvals.mode_request | - | Ask for your approval mode. ask applies at once. bypass is only ever set by the owner's Approve on the trusted surface: answer ask with ask_id; collect his answer with the answer tool and call again with the same inputs and the grant. Bypass is only a mode you read (approval_mode_get): every ask the HUD itself makes still happens. While bypass is on a warning stays on his screen; closing it sets you back to ask and sends you an approval_mode event. |
| ask_wait | tool:ask_wait | approvals.wait | - | Wait up to timeout_s while an ask of yours (from approval_ask) is pending. Returns its status (pending, approved or cancelled, with the reason); when approved, the first reply alone carries the grant, good for one call of that tool with those inputs within grant_expires_in_s. Pass it to your tool; the tool redeems it with grant_redeem before acting. |
| attention_get | tool:attention | attention.get | - | One of your own attention items with the owner's answer, waiting up to wait_s seconds while it is open. |
| attention_list | tool:attention | attention.list | - | Your own newest 100 attention items (of one status, if given), newest first. |
| attention_post | tool:attention | attention.post | - | Puts an item in the owner's attention bell: notify (he sees and dismisses it), ask (he picks one of your choices) or review (he approves or rejects your images or HTML mock). He answers only by his own click in the attention panel; in a T3 thread his answer line is sent there, else read it with attention_get. For a tool that needs his Approve, just call that tool: the trusted ask surface asks him. |
| attention_show | tool:attention | attention.show | - | Calls the owner to one of your own open items (an ask or review, or one that needs_you or is urgent) while his Agents can bring up the bell switch is on: bell moves the bell to one of the places the layout in use allows, on monitor if given; open brings up the attention panel on the item, unless he is reading another (panel: busy). The bell goes back when he opens it or the item closes. A place the owner gave the bell himself wins (bell: kept_by_owner). Switched off, it is refused and nothing moves. |
| attention_withdraw | tool:attention | attention.withdraw | - | Closes one of your own open attention items as withdrawn; nothing is sent. |
| camera_window | tool:act | cameras.window | - | A camera's own window, as the owner's Cameras panel and the window's buttons work it (Synapse_Overlay's camera_window): open (its camera comes on), start, stop (off, the window stays) or close. stop and close act at once; open and start ask the owner first: call again with the same inputs and the grant his Approve gives. unchanged when already so. camera_id as cameras_list gives it. |
| cameras_list | tool:describe | cameras.list | - | the owner's cameras (Synapse_Overlay's cameras_list): each one's id, name, kind, position, here (found now), window (null, running or stopped: camera_window) and on (its camera running now); pick: the camera the owner picked for his screens (auto or a camera id; only his Cameras panel sets it) and shown: the camera screens show now. Never a stream address or device path. Checked as describe on the Cameras panel's list. |
| container_create | tool:items | containers.create | - | Create a container of yours (container_id unique among yours; config.containers' reserved prefixes are Synapse's) with its fields (Synapse_Overlay's overlay-container.v1) and first items (overlay-item.v1; all or none), drawn as a dock of yours while it holds an item. A button runs a command (one answering needs_approval asks the owner), a program, an event or close, on the owner's own click only. A program item is checked as tool:programs too. |
| container_delete | tool:items | containers.delete | - | Delete a container of yours; clients with items in it get a closed event. A version other than the stored one answers conflict with what is stored. |
| container_get | tool:items | containers.get | - | A container of yours, or one another client shares (owner), and its items as stored; a button's action is shown as its kind (and an event's name), never what it runs. |
| container_list | tool:items | containers.list | - | Your containers and those other clients share, as stored (without their items). |
| create | tool:create | node.create | * | Creates an element under a parent (null: at the top), checked against its kind; you become its owner. |
| delete | tool:delete | node.delete | * | Deletes an element and everything under it. |
| describe | tool:describe | node.describe | * | Describes one element for you: where it is, what it holds, its kind's inputs, outputs and actions, its settings, and what you can do, what needs the owner's Approve and what you cannot. |
| dock_add | tool:act | docks.add | - | Ask the owner to add an app from the Start menu (app_id as dock_apps lists it, never a path) to one of his docks (docks_list). Always asked first (status asked with ask_id; call again with the grant); unchanged when the dock holds it; a locked or full dock is refused. Adding never starts it. |
| dock_apps | tool:describe | docks.apps | - | The Start menu's apps a dock can hold, as the dock's Add an app lists them: each app's id (pass it to dock_add) and name; with search, those whose name holds it. At once (a read). |
| dock_edit | tool:act | docks.edit | - | Ask the owner to rename (label; empty gives it back its own name), lock, unlock or remove one of his docks. Always asked first (status asked with ask_id; call again with the grant); unchanged when it is already so; a locked dock is not removed. |
| dock_new | tool:act | docks.new | - | Asks the owner to make a new dock of his (Synapse_Overlay's dock_new): kind empty (an empty dock, its + key adds apps) or most_used (filled with the 10 apps Windows has seen him use most). It asks him first in config.new_dock's words: call again with the same inputs and the grant his Approve gives; then the dock is made as the Docks menu's Make makes it and its id is returned. No tool makes a scripts dock. |
| dock_slot_start | tool:act | docks.slot_start | - | Start the program on a slot of one of the owner's docks, as his click on it does, run as you: checked as capability:program.start (an ask for agents unless a rule allows it). status running or failed; refused while it still runs. |
| docks_list | tool:describe | docks.list | - | the owner's docks (those whose menu adds apps): each one's id, label, locked, whether it is on screen (null while no window host runs) and its slots (slot id, name, kind app or program, running now). refused is always empty: every dock is a checked record. Never a path. |
| event_result | tool:items | events.result | - | A long result of yours (an event with result_chars) as its JSON text, up to config.containers' result_page characters from offset; more says whether text remains. Kept while its event is. |
| events_wait | tool:items | events.wait | - | Wait up to timeout_s for your events after seq after: button states and results (command or program), named events with their controls' values, containers closed. Only the owner's own clicks make them. A result over config.containers' result_inline characters comes as result_chars and result_summary: read it with event_result. Returns events, last_seq to pass as after next time, and more when more are ready now (up to wait_budget characters); the last events_kept are kept. |
| feed_clear | tool:feed_clear | feed.clear | - | Remove every Feed entry the caller posted, in both streams, from every screen. Only the caller's own entries; no arguments. |
| find | tool:find | node.find | * | Finds elements you may see, by kind, by text in the id, label or description, and under a node. |
| frame_reset | tool:styles | frames.reset | - | Forget the owner's moves, sizes, opacity, lock and click-through for a container of yours, so it is drawn as created again. The HUD keeps one frame per dock, so monitor (default *) names no other. |
| frame_set | tool:styles | frames.set | - | Set the frame of a container of yours where it is drawn (monitor, if named, must be the one it is on): opacity (0.2 to 1), locked, click_through, and size (logical px, kept as a window the owner resized is). Kept as his own frames are, until frame_reset; what you do not name stays. |
| grant_redeem | tool:grant_redeem | approvals.redeem | - | Spend a grant on your own call of tool with inputs whose canonical SHA-256 is inputs_sha256: granted is true once, for the client the grant was issued to, before it lapses. A used, lapsed or unknown grant, or another client, tool or inputs, is false and spends nothing. |
| hide | tool:act | view.hide | - | Hides every dock but Notifications, or shows them again, as the owner's Hide everything key does, set to hidden rather than flipped (Synapse_Overlay's overlay_hide). While you have them hidden, docks kept above and the ask surface stay shown. Checked as a press of that key. Nothing is stored: a restart shows everything. |
| input_post | tool:input_post | feed.input | - | Add an entry to the input stream (any of the nine kinds): kind and text, and optionally format (plain or markdown), summary, spoken, language, conversation, in_reply_to, urgency, partial (more coming: change it with io_update), links, media, expires_at, client_id (a retry key) and options. Held in memory only. Needs a Feed grant to send input (and its kinds). Returns id, seq and stream. |
| input_read | tool:input_read | feed.read_input | - | The input stream's entries after running number after (0: all), oldest first, that your Feed grant lets you read (its kinds; own_only: your own, answers to them and your conversations), filtered by from, kind and conversation, waiting up to timeout_s. Returns entries, last_seq for the next after, and more (at most 400,000 characters a reply). An after past the newest reads from the start. |
| io_access_request | tool:io_access_request | feed.access | - | Ask the owner for the streams: one or more of input_post, input_read, output_post and output_read true, optionally kinds and own_only, with why shown under the ask. Always asked first on the trusted surface (call again with the same inputs and the grant his Approve gives); then your Feed grants row is added or widened, never narrowed, and dated. unchanged when your grant already allows it. |
| io_update | tool:io_update | feed.update | - | Change your own partial entry (a live transcript or a streamed answer) by id: any of text, format, summary, spoken, language, links, media, partial, urgency and expires_at. partial false completes it; after that it is final. Each change gives it its stream's next running number, so readers following along see it again under the same id. Needs the Feed grant to send on its stream. Returns id, seq, stream and partial. |
| item_add | tool:items | items.add | - | Add an item (overlay-item.v1) to a container of yours or a shared one (owner), at position (default last). A container holds at most config.containers' items_max. An item that starts a program is checked as tool:programs too. |
| item_move | tool:items | items.move | - | Move an item of yours to a position; the items after it shift. |
| item_remove | tool:items | items.remove | - | Remove an item of yours, or any item in a container of yours. |
| item_update | tool:items | items.update | - | Replace an item of yours (its id, owner and position stay). An item that starts a program is checked as tool:programs too. |
| layout_save | tool:styles | layouts.save | - | Save your containers, with your own items in them, and the skin in use as layout layout_id; your own of the same id is replaced, another client's is refused. Checked as tool:items too. |
| layout_show | tool:styles | layouts.show | - | Show a saved layout: its containers are created for you (all or none), replacing those it created before (one of yours with the same id it did not make is refused), and its skin is used. Checked as tool:items too; a program item as tool:programs. |
| layouts_list | tool:describe | layouts.list | - | The saved container layouts (Synapse_Overlay's overlay-container-layout.v2): each one's layout_id, label, skin, owner and container ids, as layout_show reads it. refused is always empty: each is a checked record. |
| lights_get | tool:describe | lights.get | - | The PC's lights (Synapse_Overlay's lights_get): follow (the theme's colours), off, brightness (5 to 100) and each device with its name, route (icue or openrgb), zone, on (the owner has it on), here (found now) and its status (state and text). Checked as describe on the Lights panel's list. |
| lights_set | tool:act | lights.set | - | Set the PC's lights at once, as the owner's Lights panel does (Synapse_Overlay DEC-0009: when the owner asks for something with the lights, the agent does it, no ask): off (every light Synapse controls), brightness (5 to 100, step 5) and follow (the theme's colours; off gives iCUE the lights back). Name one or more. Replies with set (what was asked) and the lights as lights_get gives them. Checked as act and action:lights_set on the Lights panel's list. |
| linked_host_set | tool:act | linked.set | - | Asks the owner to link a machine (or change its link) and set it up, as his Linked hosts row and its Set up do: name, ssh_target (user@host, or a host name from his SSH config) and agent_port (synapse-host's loopback port there). With his Approve's grant, the row is added or updated and Set up installs synapse-host there over his SSH config (BatchMode) and starts it. Reply: row (added, updated, unchanged) and outcome (setting up, already setting up). No token is taken or given. |
| matrix | tool:matrix | matrix.read | - | The element and tool matrix, generated from the kind and tool records: every kind's inputs, outputs, actions, tools and capabilities, every tool's permission, and what each tool answers for you by default. |
| mode_active | tool:describe | modes.active | - | The active capture mode (Synapse_Overlay's mode_active, REQ-0046): mode_id, name, version, captures allowed and on, keep rules, override_on. Every change to them raises the version; with after_version it waits up to timeout_s (default 30) for a newer one. Capturing services confirm it before starting and on each change. Read-only. |
| mode_request | tool:describe | modes.request | - | Asks to switch to a capture mode, or hide or delete one (Synapse_Overlay's mode_request, REQ-0046). A switch that turns on nothing beyond what is on and keeps nothing more applies at once; anything else asks the owner: call again with the same inputs and the grant his Approve gives. Agents never approve, lock, unlock, rename or switch the override. |
| modes_list | tool:describe | modes.list | - | Every capture mode (Synapse_Overlay's modes_list, REQ-0046): the shipped ones first (Off leading), then the owner's by name, each with its captures, keep rules, locked, shipped and hidden; and every mode refused, with the reason. Read-only. Checked as describe on store.modes. |
| monitor_get | tool:describe | monitor.get | - | The stack monitor (Synapse_Overlay's monitor_get): open (its panel), at (its last read) and failed (why the sampler's last round failed), values (per source agents may read: when read, the fields its record allows, or why unknown; never a token, log line or thread title) and hosts (each linked host's name, state or null with why, and what its last Set up said). It reads no source itself. Checked as describe on the panel. |
| monitor_panel | tool:act | monitor.panel | - | Opens or shuts the stack monitor panel at once, as the control dock's Stack monitor key does (Synapse_Overlay's monitor_panel, no ask); nothing is stored. Already so answers status unchanged; otherwise checked as act and action:monitor_panel on the panel's dock, which the permission defaults allow for agents and providers. open: whether it is open now. |
| move | tool:move | node.move | * | Moves an element and everything under it to another parent (null: the top); it keeps what is set on it and takes the rest from its new place. A move that would put it inside itself is refused. |
| output_post | tool:output_post | feed.output | - | Add an entry to the output stream (an answer, update, result or notice; any of the nine kinds), as input_post does for input. in_reply_to, when given, must name a held input entry of yours in the same conversation (409 question_unavailable otherwise), and selected_options pick from its options. Needs a Feed grant to send output (and its kinds, if it names some). Returns id, seq and stream. |
| output_read | tool:output_read | feed.read_output | - | The output stream's entries after running number after (0: all), oldest first, that your Feed grant lets you read (its kinds; own_only: your own, answers to them and your conversations), filtered by from, kind and conversation, waiting up to timeout_s. Returns entries, last_seq for the next after, and more (at most 400,000 characters a reply). An after past the newest reads from the start. |
| overlay_on_request | tool:act | overlay.on_request | - | Ask the owner to switch the overlay off (everything but the control dock hidden, kept across restarts) or back on: his Overlay on switch. Always asked first (status asked with ask_id; call again with the grant); unchanged when it is already so. |
| panels_get | tool:describe | panels.get | - | What each of Synapse's own panels is and does, from its records: title, what it is, the keys that open it and each key it holds (label, icon, tooltip, what it does, the panel it opens). refused is always empty. |
| part_get | tool:describe | scene.part | - | One part on screen by its key as scene_get lists it (a dock's id, or owner/container_id for a container): what it is, its monitor and rect, moved_by_owner, its items as drawn (label and what each does), its show rule, visible and hidden_because, the layout and skin it follows and its kind; with item_id just that item. |
| render | tool:render | render.make | dock, button, heading, text, list, code, status, toggle, choice, text_input, number_input, mark_box, mark_arrow, mark_label, mark_spot, store, asset, render | Renders part of the HUD to a PNG off-screen, from its records and the HUD's own drawing code, with nothing shown on the owner's screen: an asset sheet of captioned tiles, one per subject, state and theme, with the layers asked for; or before and after against a saved render; or a saved render with its labels and pinned comments. The image is kept until render_save saves it. |
| render_comment | tool:render_comment | render.comment | render | Comments on a saved render, optionally pinned to a spot in the image ({x, y} in its pixels) or to an element drawn in it ({node}, plus tile when the element is in more than one tile). |
| render_label | tool:render_label | render.label | render | Adds labels to a saved render (short tags such as before or dock v2), or removes them (only the render's owner or the owner removes a label). |
| render_save | tool:render_save | render.save | store | Saves a render you made with render as a render record (in store.renders unless store names another store of renders): what was rendered, when, by whom, the image as an asset, where each tile and element sits, the problems found, and labels. |
| scene_capture | tool:scene_capture | scene.capture | - | A real screen picture of the HUD as the owner sees it: the area the docks on screen cover, 24 px round it, with whatever shows through, as a PNG on this PC (newest 20 kept). The HUD's windows, never the ask surface, are let into screen captures for it only (3 s at most), so a recording then could show them. A screen capture (REQ-0046): runs only while the active mode has screen or region on; else, or if the mode cannot be confirmed, refused naming the mode (wait on mode_active). |
| scene_get | tool:describe | scene.get | - | What is on screen as the owner sees it: the layout and skin in use, overlay_on, all_hidden, the monitors and every dock the rules let you read, each as part_get describes it. Never a secret, a button's tool, inputs or program, or a camera stream's address. Where a dock is and whether it shows are null while no window host runs. |
| scene_snapshot | tool:scene_snapshot | scene.snapshot | - | Every HUD window pictured as the owner sees it without letting any into screen captures: each window's own browser draws its picture at its real pixel size and DPI, so nothing on screen changes. One PNG per window on screen in a new folder on this PC (the newest 10 kept), and every window listed front first, hidden ones with why. Never the ask surface. |
| screen_layout_set | tool:act | screens.layout | - | Set a screen's Feed layout at once, as Settings' Screen layouts pick does (Synapse_Overlay's screen_layout_set): screen by its name as screens_list gives it, layout a screen layout's id (the built-in ones and the owner's own). status done, or unchanged when it already is. |
| screen_show_request | tool:act | screens.show | - | Asks the owner to show (on true) or stop showing (on false) one part on one of his screens (Synapse_Overlay's screen_show_request): field deck, capture, theme, approvals, feed or camera; screen by its name as screens_list gives it. It asks him first ("Show <Field> on <screen>?"): call again with the same inputs and the grant his Approve gives. unchanged when already so. No tool sets a screen's Full screen. |
| screens_list | tool:describe | screens.list | - | the owner's screens (Synapse_Overlay's screens_list): each phone, tablet or TV in his screens list, its name and serial, connected (found by adb now; null when screens are not run here), its text size and tilt, and show: which of its six parts it shows (deck, capture, theme, approvals, feed, camera). Checked as describe on the Screens panel's list. |
| service_request | tool:act | services.request | - | Asks the owner to enable, disable or restart a service Synapse runs, or to restart or unload one through its owner's own tool (Synapse_Overlay's service_request): only what services_list offers for it now. Always asked first, Enable included, in the Services panel's words ("Disable <name>: Synapse stops it ..."): call again with the same inputs and the grant his Approve gives; it is checked again then. unchanged when it is already so (enable while enabled, disable while disabled). |
| services_list | tool:describe | services.list | - | The services the owner has set up (Synapse_Overlay's services_list): each one's name, whether Synapse runs it (runs), enabled, its state (stopped, starting, running, failed, elsewhere; null when Synapse does not run it) and reason, what is under way (doing), offers (what service_request may ask for it now) and last_request (how an approved restart or unload tool call went). Never a token, path or command line. Checked as describe on the Services panel's list. |
| settings_get | tool:describe | settings.get | - | the owner's settings from the settings registry (Synapse_Overlay's settings_get): {version, values} for keys, each a setting record's id after "setting." (default every setting but the secrets, which are never returned). The version rises whenever the values change; with after_version it waits up to timeout_s (default 30) for the version to pass that one. Read-only: values change only by the owner's clicks. Checked as describe on store.settings, each setting read and each node its value sits on. |
| settings_open | tool:act | view.settings_open | - | Opens Settings with one group shown, as the control dock's Settings key opens it (Synapse_Overlay's settings_open). Checked as opening the settings window. Nothing is stored and no setting changes; the owner closes it. |
| skin_save | tool:styles | styles.skin_save | - | Save a skin (Synapse_Overlay's overlay-skin.v1) as the owner's own, at once; its theme_id must name a theme. The skin in use saved again is drawn again. |
| skin_set | tool:styles | styles.skin_set | - | Use a skin for every part at once: its theme becomes the theme in use and everything shown is drawn again in it. Kept across restarts. |
| skins_list | tool:describe | styles.list | - | The skins and themes, built-in and the owner's own (own), the skin and theme in use. refused is always empty: every theme and skin is a checked record. |
| theme_save | tool:styles | styles.theme_save | - | Save a theme (Synapse_Overlay's overlay-theme.v2, or TA's v1, read as v2) as the owner's own, at once; the same id as a built-in replaces it. Any text size it sets is dropped (a setting, not a theme's). |
| voice_set | tool:act | voice.set | - | Set the voice at once, as Settings, Voice does (Synapse_Overlay voice_set; the owner, 2026-11-14: "yes you can change the settings"): on (Speak: off reads nothing aloud anywhere and stops what is being said; screens still show everything) and volume (10 to 150 in steps of 5), one or both. Replies with set (what was asked), on and volume. Checked as act and action:voice_set on the Voice group. |
