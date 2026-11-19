# Approvals and grants (the trusted ask window, grants, bypass)

## 1. What the owner sees and does

When a service's tool, a button's tool or an agent's request needs his say, a window comes up above every other
overlay part, headed "Approval" with "<service> asks for your approval" under it, then the step in the tool's own words,
any detail, a hint line "Tool: <tool>", and two buttons, Approve and Deny. Only his click on one of those two buttons in
that window answers it. Deny, the window's ×, the window being lost or ten minutes without an answer all cancel it.
Several asks can be up at once, each its own window, the newest on top.

In Settings, the Approvals group lists every client with a choice of Ask or Bypass. Choosing Bypass asks him first in
the same window; once on, a toast "Bypass is on for <service>" stays above everything until he closes it, which puts
that client back to Ask. A phone or tablet with its Approvals switch on lists what is waiting, read-only, under
"Answer on the PC". (The bell's own Approve and Reject on an item carrying a grant are in bell.md.)

## 2. Behaviour

### An ask

```
ask(service, tool, inputs_sha256, what, detail?, monitor?, timeout_s=600, asked_by?, button?, apply?)
  service: 1-64 letters, digits, . _ -; tool: a tool name (up to 100); inputs_sha256: 64 lower-case hex
  what: not blank, cut to 2000; detail: text, cut to 4000; monitor: a connected one or none
  timeout_s: 1 to 86,400
  ask_id = "approvals-" + 16 hex                        # no owner/ before it: no client container can share it
  placement = panels.json "approval" -> layout part approval-panel
    (Desk: centre, width = panel-width setting, height 640), on monitor, above = true
  blocks:
    header "Approval", sub "<service> asks for your approval"
    text what; text detail (if any); text "Tool: <tool>" (hint tone)
    buttons Approve (primary) and Deny, one row
  store: asks row {ask_id, service, monitor, words=what, choices [approve, deny], status pending, expires,
                   asked_by, button}
  memory only: what it is bound to (tool, inputs_sha256), why it ended, a grant not yet handed over, apply
  reply {ask_id, status "pending", expires_in_s}
```

The host keeps a part whose placement says `above` over every other part: the newest such part on top, every other
window of ours behind it in its own order. The owner's own Hide everything hides an ask too; an agent's overlay_hide does
not.

### Answering it (the owner only)

```
click on a window: the hub routes an overlay key by its prefix; approvals- (and any overlay key no other module owns)
  goes to approvals.click(key, control_id, values)
  key not a live ask, or control_id not approve|deny -> refused "<key>: no button <id>"
  values not empty -> refused "values: an ask has no fields"
_answer(ask_id, choice):
  not pending -> refused "no such pending ask"
  past expires -> cancelled, reason "Timed out"
  deny -> cancelled, reason "Denied"
  approve, a settings ask (apply given):
    run apply() under the hub's lock; status approved; window closed; approved event to asked_by with apply's fields;
    no grant
  approve, any other:
    grant = token_urlsafe(24)
    grants row {digest = SHA-256(grant), service, tool, inputs_sha256, expires = now + 300 s, used 0}
    status approved; window closed; approved event to asked_by (never the grant)
    the grant is held in memory for whoever waits on the ask, handed over once
window's x  -> cancelled, reason "Closed without an answer"
window lost -> cancelled, reason "The request could not be shown"
an ask that ends: its window closes and asked_by gets an ask event {ask_id, status, reason}
```

### Grants

```
inputs_sha256(inputs) = SHA-256 of canonical JSON: inputs without "grant", keys sorted, separators , and :,
  UTF-8 (not ASCII-escaped), no NaN
redeem(principal, grant, tool, inputs_sha256):
  grant must look like one (16-128 of A-Z a-z 0-9 _ -), else refused "grant: not a grant" (the grant is never repeated)
  one UPDATE: used = 1 WHERE digest matches AND used = 0 AND not expired AND service = principal AND tool AND
    inputs_sha256 match
  one row changed -> {granted: true}; anything else -> {granted: false} and nothing is spent
the grant never goes in an event, a log, a record or any other reply
tick (each second): expire pending asks past their time; delete grants past their time; delete ended asks once
  expires + 300 s has passed (so ask_wait can still read one until a grant from it would have lapsed)
```

### A button whose tool needs approval (the needs_approval round trip)

```
a button's command runs on its own thread: result = services.call(service, tool, inputs)
needs_approval(result, tool):
  result.status == "needs_approval" -> must carry what, and approval {tool == the tool called, inputs_sha256 64 hex}
  else ActionError "it needs approval but did not say what for" | "... its approval does not name <tool> and a 64-digit
    inputs_sha256"
on needs_approval:
  button state "waiting"; command event state waiting with what
  approvals.needs_approval(request): ask on the button container's monitor (if connected), bound to the approval's own
    tool and inputs_sha256 (a tool may digest more than the button's inputs); wait until it is no longer pending
  not approved -> button state "cancelled" with the reason
  approved -> inputs + {grant} must pass the tool's input schema, else failed "<tool> cannot take an approval";
    button state running; call the tool again with the grant
    answers needs_approval again -> failed "it still needs approval after you approved it"
  the final event carries approved true|false
```

The Kept items delete in Settings uses the same round trip for a service's own kept_delete (capture-modes.md).

### Services asking for themselves

```
approval_ask(tool, inputs_sha256, what, detail?, monitor?, timeout_s=600)   scope approvals
  an ask with service = asked_by = the caller
ask_wait(ask_id, timeout_s up to 300)                                        scope approvals
  only the caller's own ask, else refused "no ask <id> of yours"
  waits while pending; reply {ask_id, status, reason (when cancelled), grant and grant_expires_in_s (approved, first
    reply only)}
grant_redeem(grant, tool, inputs_sha256)                                     scope approvals
  redeem() above, for the caller
```

### At a restart

```
store.sweep() once at start:
  every pending ask -> cancelled; approval_ask's caller gets an ask event, reason "the overlay restarted"; a button's
    owner gets its command event state cancelled with that reason, approved false
  every grant deleted (an unused grant never outlives a restart)
the service's "started" log line counts asks_cancelled and grants_lapsed
```

### Approval modes and the standing bypass warning

```
each client is ask (no row) or bypass (approval_modes row {service, mode, since})
approval_mode_get()            scope settings: {mode, since} (ask, since null, when never set)
approval_mode_request(mode)    scope settings:
  ask, or bypass while already bypass -> set at once, reply applied
  bypass -> an ask: "Let <service> act without asking you first (bypass)? A warning stays on screen while bypass is
    on; closing it sets <service> back to asking." (tool approval_mode_request); his Approve sets it
Settings, Approvals group: one Ask|Bypass choice per client (every live token, plus any with a stored mode; bypass
  ones first, then by name); help "Bypass lets a client act without asking. Turning it on asks first; a warning stays
  while it's on."; no clients -> "No clients yet." plus that help
  his ask applies at once; his bypass is an ask too (tool approval_bypass); a change tells the client with an
  approval_mode event {mode, since, by owner}
bypass on -> toast key approvals-bypass-<service>, layout part approval-toast (Desk: top right, 0.22 of the screen),
  heading "Bypass is on for <service>", warning "<service> acts without asking you. Close this to go back to asking.",
  until acknowledged, above
bypass off another way -> the toast is taken away (no event)
toast closed by the owner or lost by the host -> that client back to ask; approval_mode event {mode ask, since, by
  owner|lost}
service start: a toast for every client stored as bypass
bypass is a mode the client reads: neither approvals.ask nor the agent tools' own asks check it
```

### Agents asking before changing the owner's setup

```
AgentTools._ask(who, tool, inputs, what, apply, detail?):
  approvals.ask(service = who, tool, inputs_sha256({"tool": tool, **inputs}), what, detail, asked_by = who, apply)
  reply {status "asked", ask_id, expires_in_s}
  on Approve apply runs under the hub's lock through the same calls the owner's clicks use, its rules checked again:
    -> result "applied" (plus its fields; a status field becomes "outcome"), or "refused" with the reason
       (HubError, or OSError "it could not be saved (...)")
  the outcome is the ask's approved event and ask_wait's reply
asked first: service_request, camera_window open|start, dock_new, dock_add, dock_edit, overlay_on_request,
  screen_show_request, linked_host_set, io_access_request; mode_request beyond what is on, approval_mode_request bypass
at once (nothing stored, or the owner's own say-so): camera_window stop|close, monitor_panel, dock_apps, dock_slot_start,
  overlay_hide, lights_set, voice_set, screen_layout_set, settings_open
asking for what is already so -> {status "unchanged"} with no ask (dock_add holding the app, dock_edit, camera_window,
  overlay_on_request, screen_show_request, service_request, io_access_request, monitor_panel, overlay_hide,
  screen_layout_set)
```

### The screens

```
a screen with Approvals on: the 20 pending asks soonest to expire, each {service, words cut to 600}
page: panel "Approvals", sub "Answer on the PC"; each row service and words; none -> "Nothing waiting."
no answer is possible from a screen
```

## 3. Sources

Read at Synapse_Overlay master `885a329` (2026-11-16).

- Ask, answer, grants, tick: `synapse_overlay/approvals.py:1-38` (contract), `:52-66` (limits, reasons),
  `:69-73` (inputs_sha256), `:90-138` (ask), `:140-169` (ask_wait), `:199-239` (click, _answer), `:241-262`
  (dismiss), `:287-302` (redeem), `:305-343` (expire, tick, _end, _told).
- Placement: `synapse_overlay/panels.json:47-52`, `panels.json:83`; `synapse_overlay/layouts/desk.json:21-22`;
  `synapse_overlay/panels.py:96-100`, `panels.py:118-125`, `panels.py:149-152`. Kept above:
  `synapse_overlay/host/host.py:30-32`, `host.py:1154-1161`; hidden by the owner's Hide everything but not an agent's:
  `host.py:721-722`.
- Routing a click: `synapse_overlay/hub.py:339-350`; client ids refused: `hub.py:65-73`, `hub.py:761-764`,
  `synapse_overlay/service.py:230`.
- Button round trip: `hub.py:25-27`, `hub.py:689-729`, `hub.py:1472-1485`; `approvals.py:171-196`. Kept items:
  `synapse_overlay/settings_panel.py:475-500`.
- Service tools: `service.py:393-415`, `service.py:955-962`.
- Restart: `synapse_overlay/store.py:11-13`, `store.py:268-290`; `synapse_overlay/main.py:442-444`.
- Approval modes and bypass: `synapse_overlay/settings.py:32-34`, `settings.py:295-304`, `settings.py:376-396`,
  `settings.py:538-571`, `settings.py:700-722`, `settings.py:726-743`; `approvals.py:346-372`;
  `synapse_overlay/settings_panel.py:219`, `settings_panel.py:258-269`, `settings_panel.py:322-325`;
  `service.py:441-450`; table `store.py:77-78`.
- Agents asking first: `synapse_overlay/agent_tools.py:9-23`, `agent_tools.py:189-206`, and each tool's
  unchanged check (`agent_tools.py:213-215`, `:228-234`, `:254-255`, `:271-273`, `:291-292`, `:299-300`, `:315-316`,
  `:326-327`, `:343-344`).
- Screens: `synapse_overlay/screens/screens.py:617-621`; `synapse_overlay/screens/page/screen.js:722-731`.
- Settled: archive/PRD/prd.json REQ-0012 rev 7 ("answered only by a click in that window", 5-minute single-use grant,
  bound to the tool's own approval digest, bypass only from his answer with a standing warning).
- UNTRACED: `schemas/overlay-skin.v1.schema.json` says a skin "never changes the hub's approval asks"; no code that
  enforces it was found.

## 4. What the HUD does not have yet

Has:

- The trusted ask surface: the dock `hud.ask` in the sealed `store.surfaces`, kept above every other window, showing the
  oldest pending ask with the caller, the action and the node, answered only by a real mouse click (Raw Input, not
  injected) at least `answer_after_s` after it was drawn (`synapse_hud/host/host.py:40-50`, `host.py:148-154`,
  `host.py:3202-3245`; `data/seed/surfaces/hud.ask*.json`, buttons Approve and Refuse).
- Grants: random token, only its SHA-256 kept, bound to the caller, the action, the node and its record's hash and the
  canonical-JSON inputs digest; single use; a mismatched call does not spend it; collected once by the agent with the
  `answer` tool (`synapse_hud/core/permissions.py:13-19`, `permissions.py:135-211`;
  `synapse_hud/service/tools.py:412-421`).
- Ask timeout 600 s, grant lapse 300 s and answer_after_s 1 s as settings on the permission kind
  (`data/seed/kinds/permission.json:37-61`).
- A restart ends every pending ask and lapses every grant (held in memory, `permissions.py:31-32`).
- Approval modes ask and bypass per caller; bypass only from the owner. As the overlay's, bypass is only a mode the
  client reads (approval_mode_get, the approval_mode event, the describe reply): it lets no ask through, so every ask
  the overlay makes under bypass happens in the HUD too, permission asks and setup requests included (lead's ruling,
  issue 343; `synapse_hud/core/permissions.py` `request_all`, `tools.py` `answer`). Setting bypass itself is answered
  only by the owner's Approve, never by a rule's allow (`owner_says`).
- Screens' Approvals tab, read-only, the 20 soonest to expire (`synapse_hud/core/screens/screens.py:730-735`).
- Since issue 343 (hud/approvals), `synapse_hud/core/approvals.py` and `config.approvals` (every word, the cuts and the
  warning's template):
  - Settings' Approvals group (`settings.approvals`, `setting.approval_modes`): one Ask or Bypass choice per client,
    bypass ones first; Ask at once, Bypass an ask on the trusted surface first (`behaviour.approval_bypass`,
    capability `approvals.mode`, which refuses any run the owner's Approve did not let through).
  - The standing bypass warning: a dock per client in bypass copied from `template.bypass_warning`, kept above; its x
    puts that client back to ask. Modes kept in the sealed `store.approvals` (`state.approval_modes`), so bypass and
    its warning come back after a restart.
  - The approval_mode event {mode, since, by owner|lost} on the owner's change or a closed warning; the ask event when
    an approval_ask ends.
  - approval_mode_get and approval_mode_request (bypass asks first, set only by the owner's grant), approval_ask, ask_wait
    and grant_redeem (`data/seed/tools/`): service grants bound to the service's name, the tool and the digest,
    SHA-256 only, lapsing after grant_lapse_s, all in memory so a restart ends them.
  - The needs_approval round trip for a button's tool (tool.run) and a kept item's call (`call_approved`).

Partial:

- One ask surface showing one ask at a time on one dock; the overlay draws each ask as its own window on the monitor
  concerned (approval_ask takes no monitor).
- Agents' setup requests ask first, but "unchanged without asking" is only in camera_window, screen_show_request and
  service_request (`tools.py:705`, `tools.py:749`, `tools.py:828`); dock_new always asks. dock_add, dock_edit,
  overlay_on_request and io_access_request have no HUD tool yet (agent-tools.md).
- A button's waiting event does not carry the service's words (what): they show only on the trusted surface, as the
  HUD never puts a service's text in a run's events.
- At a restart nothing is told: asks, grants, runs and events are all in memory, so an approval_ask's caller finds its
  ask gone (ask_wait: no ask of yours) rather than an ask event "the overlay restarted".

Lacks:

- A warning lost by the host (by lost) setting its client back to ask: the HUD has no lost-window path for a dock.
