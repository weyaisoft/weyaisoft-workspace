# How Synapse_Overlay pushes a change to the screen

Read from Synapse_Overlay at commit 4323ca0 (D:\Projects\Synapse_Overlay, read only). Paths are under
`synapse_overlay/`. Each step names the file and line it comes from. This is the reference the HUD's update path is
ported from (docs/evidence/update-path/README.md).

## The pieces

- The service (hub.py, docks.py, cog.py, control.py) decides what each part shows and sends JSON lines to the host
  over stdin (client.py `_write` 257, `_to_panel` 250).
- The host (host/host.py) keeps one window per part (`Panel`, 386) with its own job queue (`_work` 425), and one
  spare menu window (`Popup`, 1680).
- The page (host/panel.html) draws a part (`render` 3907) and offers small calls the host makes: `ta.state`,
  `ta.edit`, `ta.popup`, `ta.away`, `ta.leave` (`window.ta`, 4254).

There are two kinds of message from the service to a part: `show` (the whole part: placement, blocks, style, frame)
and `state` (one key's state). Everything else that changes on a click is done in the host or the page without the
service.

## 1. A key's state (a program's open and idle)

```
docks.py scan() 410, every SCAN_S = 2.0 s (95; scheduled in tick 391-401, off the hub lock):
    alive = slots whose program has a shown window                       # 414-428
    for each drawn dock key, each slot:                                  # 432-440
        if alive and not shown_open: display.state(key, slot, "open", "Running"); shown_open.add
        elif not alive and shown_open and not running: display.state(key, slot, "idle", "")
    # a key is sent a state only when it changes (docstring 411-412)
docks.py _start 872-883: running.add(slot); _run 885-912 starts it, then
    _report(key, slot, "open", "started (pid N)") 899  -> display.state(...) 931-932
    # so a key the owner presses shows open as soon as its process exists, not at the next scan
hub.py OverlayScreens.state 1236-1239 -> client.py state 147-149 -> {"type": "state", key, control_id, state, message}
host.py handle 1443-1444: panel.jobs.put(panel.state(...))
host.py Panel.state 1002-1010: js("window.ta.state({...})"); fit(out)
panel.html state 4142-4168:
    c = controls[control_id]                 # the key's element, kept from the last render
    set c.el.dataset.state, c.el.title, c.status text, c.el.disabled
    return measure()                         # nothing else on the page is touched
```

The dock is not drawn again. Only the one key's attributes change.

## 2. Edit

```
panel.html: the control dock's Edit key posts {ta: "click", control_id: "edit"} (press 1115)
host.py _on_script_notify 1279-1282: _own_button(panel, "edit") 1607-1614 -> toggle_edit, in the host; the
    service never sees the click (control.py docstring 4-5; cog.py click 535-536 refuses it)
host.py toggle_edit 1572-1579:
    STATE["edit"] = not STATE["edit"]
    for each part: panel.jobs.put(panel.set_edit(on))                   # every part's own queue, in parallel
    send({"type": "edit", "on": on})                                     # the service is told after
host.py set_edit 884-889: apply_frame (click-through off); sync; js("window.ta.edit(on)"); fit
panel.html edit 3678-3690: editing = on; drawEdit() (the move bar, lock, grip); redraw the open menu only
```

No part is drawn again: each page shows or hides its edit chrome.

## 3. Hide everything

```
panel.html: the bell dock's eye posts {ta: "click", control_id: "hide"}
host.py 1279-1282: _own_button -> toggle_all(bell_stays=True) 1506-1510, in the host
host.py _hide 1520-1533:
    STATE["hidden"] = not STATE["hidden"]
    for each part: panel.sync()                                          # show or hide its window, no redraw
        sync 750-781: why = hidden_why() 705-736; ShowWindow(SW_HIDE) or cloaked SW_SHOWNOACTIVATE
    the bell's dock only: panel.jobs.put(panel.render)                   # its key reads Show everything
    send({"type": "hidden"|"visible"})
```

Every other part keeps its page as it is. Shown again, its window comes back with the page it had.

## 4. A dock key's right-click menu

```
host.py render 500-503: a dock of the owner's makes the Popup window when the dock is first drawn ("made now so the
    first right-click needs no wait"); popup() 1819-1830 loads its page hidden
panel.html: right-click on a slot -> sendPop 1336-1362: the page builds the menu spec from the menu it already holds
    (current.menu, sent with the dock's show) and posts {ta: "popup", open: true, spec}
host.py 1309-1312: popup().show_for(panel, spec)
host.py Popup.show_for 1696-1708 -> _draw 1709-1743:
    js("window.ta.popup(spec)") in the Popup's page (panel.html popup 1408-...: only the menu is drawn there)
    place the Popup window under the key (over it with no room below); SW_SHOWNOACTIVATE the first time
    _watch 1769-1795: a press off the menu and its dock, or Escape, shuts it
an entry picked: Popup.pick 1750-1763 -> js("window.ta.popPick(entry)") in the dock's page, which sends the click
```

The dock's own window is never drawn again for a right-click. No service round trip opens the menu.

## 5. Theme menu, Settings and the other control dock menus

```
panel.html: the control dock's Theme (or cog) key posts {ta: "click", control_id: "theme"|"open"}
host.py 1283-1290: {"type": "clicked", ...} to the service (checked by protocol.decode)
cog.py click 528-551:
    "theme" (a MENUS key) -> _menu 569-580: control.open.append(menu); _draw(control_key(menu))
    "open" (the cog)      -> self.open = not self.open; _draw(PANEL) or _close(PANEL)
cog.py _draw 514-520: registry.values(); build that one part's placement and blocks; display.show(key, ...)
hub.py OverlayScreens.show 1210-1230 -> client.py show 110-139 -> {"type": "show", ...}
host.py handle 1415-1427 (new part): Panel(...); adopt the spare window if there is one (1420-1422); create;
    jobs.put(render)
host.py render 484-521: js("window.ta.render(payload)"); fit; sync (show); restack
panel.html render 3907-3929 -> build 3953-...: the part's #body is built afresh and swapped in
    (replaceWith 4057, 4102); scroll put back (scrolled/scrollBack 3934-3950); a focused field and caret put back
    (3910-3927); kept controls' states put back (4105-)
```

Only the part opened is built and drawn. The other parts get nothing.

## 6. Panel lines (Services, Cameras, Screens and the like)

```
services_run.py _set 525-528: last[name] = (state, reason); _redraw 531-534 -> cog.redraw(PANEL), cog.redraw_menus()
cog.py redraw 503-506: only if that part is shown -> _draw(key) -> a show for that part (as in 5)
panel.html build: the part's body drawn afresh; its scroll and focused field kept
```

A list that changed draws its own part again. Parts that are not open are never drawn.

## 7. Tooltips

```
panel.html 1247-1249, 1296: a dock key's tooltip is the system tooltip (btn.title): Windows shows it; the page
    does nothing while the pointer rests on a key
panel.html 945-985: other controls use one #tip element shown and placed on mouseover after 350 ms (no redraw);
    pointerdown hides it (983); a redraw that removed its target hides it (4059)
```

A tooltip never draws a part again.

## 8. How a click reaches the service

```
panel.html post 853: window.chrome.webview.postMessage
host.py _on_script_notify 1252-1331: on the window's thread; "click" -> send({"type": "clicked", ...}) at once
```

The overlay takes the page's click as the owner's. The HUD's raw-input check (that a real, not injected, mouse press and
release made the click) has no counterpart in the overlay.

## What this means for the HUD

| Overlay does | HUD at 2959cc43 does |
|---|---|
| a key's state: one `state` line, the page changes that key | every shown dock's model rebuilt and sent whole; each page rebuilds its DOM |
| Edit, Hide everything: done in the host, each page shows or hides its chrome, windows hidden or shown | every shown dock's model rebuilt and sent whole |
| right-click menu: a ready window, drawn from what the page holds | page-local (no host trip); the dock's DOM rebuilt to show it |
| a menu or panel opened: only that part built and drawn | every shown dock rebuilt, one after another on the host loop |
| tooltips: system or a page element, no redraw | the page redraws its whole DOM to show or hide one |
