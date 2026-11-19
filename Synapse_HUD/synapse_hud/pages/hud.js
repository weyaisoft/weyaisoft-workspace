/* The live dock window (IMP-0010 hosts it): the host hands the page a model from synapse_hud/core/drawing.py with
   window.synapseHud.draw(model, seq); the page draws it with SynapseDraw (the render tool draws with the same code) and
   reports what the user does as messages: press, menu, change, control (the title bar's ⋯ is the page's own: it
   opens the dock's menu), and drawn with the box it needs (the dock's), tip (the key whose tooltip shows) and
   menu_view (the open menu, its state and where it goes): the host draws each of those two in a window of its own,
   and a menu's entries are chosen there (menu.js). For the window host: down (a mouse-down anywhere, which brings
   the window to the front), drag (the title bar or the corner grip in edit mode, or any time where frame.moves_any_time), and field, focus and blur for text
   fields. Hover tooltips and the open menu are the page's own view of the model. Text-field focus is the host's to
   decide (IMP-0003): the page says what happened and never reads document.activeElement. */
(function () {
  "use strict";
  var hud = document.getElementById("hud");
  var model = null, seq = 0, hoverTimer = 0,
      local = {tooltip: null, menu: null, pick: null, menuMotion: null, motion: null, confirm: null, armed: null,
               field: null},
      waiting = [], opened = 0, closed = 0, shown = null, focused = 0, menuTimer = 0, motionTimer = 0;
  // The settings window's own page state (draw.js settings): the chosen group, Find's words, the cards open in the
  // narrow window, the list form open, the button asked once (sure), and what is typed but not yet saved (drafts).
  var sui = {group: null, q: "", open: {}, form: null, sure: null, drafts: {}};
  // The stack monitor panel's own page state (draw.js monitor): the chosen tab, kept while the window is shut and
  // opened again; a restart starts at the first tab (Synapse_Overlay monitor.py: tab is in memory only).
  // A logs card's Source, Lowest level and Pause picked but not yet applied (logs, by card) are the page's too.
  var mui = {tab: null, logs: {}};
  // The Cameras panel's cards open or shut (draw.js cameraList): the page's own, by list node, as the overlay's groups.
  var cui = {};
  // The launcher's search (draw.js launcher): what is typed and the row highlighted, started afresh each time the host
  // opens it (launcherOpen), as Synapse_Overlay's launcher.reset.
  var lui = {q: "", sel: 0};

  // Messages go to the host through pywebview's js_api (page_message); until pywebview has injected it (its
  // pywebviewready event, never an animation frame) they wait in order.
  // In WebView2 a page message is posted straight to the host in the form pywebview's js_api posts it, with no reply
  // id: the host answers nothing (host.py _script_notify), so a message costs the windows' one UI thread no reply.
  function api() {
    var w = window.chrome && window.chrome.webview;
    if (w && w.postMessage) return {page_message: function (m) { w.postMessage(["page_message", JSON.stringify([m]), null]); }};
    return window.pywebview && window.pywebview.api && window.pywebview.api.page_message ? window.pywebview.api : null;
  }
  function post(msg) {
    var a = api();
    if (!a) { waiting.push(msg); return; }
    while (waiting.length) a.page_message(waiting.shift());
    a.page_message(msg);
  }
  window.addEventListener("pywebviewready", function () {
    var a = api();
    while (a && waiting.length) a.page_message(waiting.shift());
  });
  // Where the dock sits on its monitor's work area (the host's view.frame, page pixels): the page lays the dock out
  // there, then reports the box the dock needs and shows that box at the window's top left. The host cuts the window
  // to that box. An open menu or tooltip is placed in the same frame, where the screen has room, but drawn in a window
  // of its own (menuSay, tipSay), so neither ever changes this box.
  var FRAME = ["width", "height", "padding-left", "padding-top", "box-sizing", "transform"];
  function frame(f) {
    var s = hud.style;
    FRAME.forEach(function (p) { s.removeProperty(p); });
    if (!f) return;
    s.setProperty("box-sizing", "border-box");
    s.setProperty("width", f.width + "px"); s.setProperty("height", f.height + "px");
    s.setProperty("padding-left", f.x + "px"); s.setProperty("padding-top", f.y + "px");
  }
  // The host sets the page's scale to its window's when the display's scaling or resolution changes (Host.watch_display):
  // drawn again at the new device pixel ratio, so the drawn message carries it and the dock sits on whole device pixels.
  var ratio = null;
  function watchRatio() {
    var dpr = window.devicePixelRatio || 1;
    if (!window.matchMedia || (ratio && ratio.dpr === dpr)) return;
    if (ratio) ratio.query.removeEventListener("change", redraw);
    ratio = {dpr: dpr, query: window.matchMedia("(resolution: " + dpr + "dppx)")};
    ratio.query.addEventListener("change", redraw);
  }
  // Drawing replaces the page's elements, so a panel scrolled down (Settings, Services, Cameras, Screens, Layout, a long
  // menu) went back to its top at every redraw, and a second click at the same spot hit another row. Each scrolled
  // element is found again by the node it belongs to and its class, and keeps its scroll.
  function scrollKey(el) { var n = el.closest("[data-node]"); return (n ? n.dataset.node : "") + "|" + el.className; }
  function scrolls() {
    var out = {};
    hud.querySelectorAll("*").forEach(function (el) {
      if (el.scrollTop || el.scrollLeft) out[scrollKey(el)] = [el.scrollTop, el.scrollLeft];
    });
    return out;
  }
  function rescroll(kept) {
    if (!Object.keys(kept).length) return;
    hud.querySelectorAll("*").forEach(function (el) {
      var at = kept[scrollKey(el)];
      if (at) { el.scrollTop = at[0]; el.scrollLeft = at[1]; delete kept[scrollKey(el)]; }
    });
  }
  // The stack monitor's tab strip stays on one line (Synapse_Overlay panel.html 1153-1170): past the panel's edge it
  // scrolls sideways, the wheel too; after a draw the chosen tab is brought into view and a cut edge fades (draw.css).
  // The cut is a data attribute, not a class, so scrollKey still finds the strip again at the next draw.
  function tabEdges(bar) {
    var most = bar.scrollWidth - bar.clientWidth, cut = "";
    if (most > 0 && bar.scrollLeft > 1) cut += "l";
    if (most > 0 && bar.scrollLeft < most - 1) cut += "r";
    if (cut) bar.dataset.cut = cut; else delete bar.dataset.cut;
  }
  function tabsInView(bar) {
    // The strip keeps its scroll across draws (rescroll), so the chosen tab may be cut on either side.
    var on = bar.querySelector("[aria-selected=true]");
    if (on && on.offsetLeft < bar.scrollLeft) bar.scrollLeft = on.offsetLeft;
    else if (on && on.offsetLeft + on.offsetWidth > bar.scrollLeft + bar.clientWidth)
      bar.scrollLeft = on.offsetLeft + on.offsetWidth - bar.clientWidth;
    tabEdges(bar);
  }
  function redraw() {
    if (!model) return;
    watchRatio();
    // An empty dock's + pressed out of edit mode: once edit mode is drawn, Add an app opens; edit mode going off
    // forgets it (Synapse_Overlay panel.html:3687-3688).
    var editing = !!model.view.edit;
    // Edit mode turning on shuts an open menu (Synapse_Overlay's menu window shuts for it).
    if (editing && !wasEditing && local.menu && local.menuMotion !== "leave") closeMenu();
    if (pendingAdd && editing) { pendingAdd = false; pickApps(); }
    else if (!editing && wasEditing) pendingAdd = false;
    wasEditing = editing;
    if (local.pick && !(local.menu && pickerOf(local.menu, local.pick))) local.pick = null;  // Its menu closed or changed.
    if (local.confirm && !(local.menu && warningOf(local.menu, local.confirm))) local.confirm = null;  // Its entry went.
    // The open menu is not drawn here: it has a window of its own (menuSay).
    var view = Object.assign({}, model.view, {menu: null, settings_ui: sui, monitor_ui: mui, camera_ui: cui,
                                              launcher_ui: lui, motion: local.motion, picking: appsOpen()});
    var f = model.view.frame || null;
    frame(f);
    // A field typed in keeps its focus and caret when the page draws again (Find narrows the list as it is typed).
    var keep = typing && typing.isConnected && typing.dataset.fid
      ? {fid: typing.dataset.fid, a: typing.selectionStart, b: typing.selectionEnd} : null;
    var scrolled = scrolls();
    redrawing = true;
    var out;
    try { out = SynapseDraw.draw(hud, Object.assign({}, model, {view: view}), typing); } finally { redrawing = false; }
    var dock = out.root;
    if (keep) {
      var again = hud.querySelector('[data-fid="' + CSS.escape(keep.fid) + '"]');
      typing = again;
      if (again) {
        redrawing = true;
        try { again.focus({preventScroll: true}); again.setSelectionRange(keep.a, keep.b); } catch (x) { /* not a text box */ }
        redrawing = false;
      }
    }
    if (f && f.size) { dock.style.setProperty("width", f.size.width + "px"); dock.style.setProperty("height", f.size.height + "px"); }
    if (f && f.min) { dock.style.setProperty("min-width", f.min.width + "px"); dock.style.setProperty("min-height", f.min.height + "px"); }
    // Never taller than the room its placement leaves it (frame.room): a panel holding more scrolls instead of being
    // pushed up over the dock it sits under (the Screens panel with three screens covered Control's keys).
    if (f && f.max) {
      dock.style.setProperty("max-width", f.max.width + "px");
      dock.style.setProperty("max-height", (f.room ? Math.min(f.max.height, f.room) : f.max.height) + "px");
    }
    if (f && f.size) dock.dataset.sized = "yes";  // A size the owner gave it: what it holds fills it (draw.css).
    rescroll(scrolled);
    hud.querySelectorAll(".mo-tabs").forEach(tabsInView);
    var dpr = window.devicePixelRatio || 1;
    // A dock of buttons in edit mode (Synapse_Overlay's toolbar): the host puts its title bar above its row, so the row
    // stays where it was; the bar is a whole number of device px tall, so the row is drawn on the same pixels, and the
    // row keeps the side the host names (frame.side) when the bar makes the dock wider.
    var bar = 0, rowWidth = null, tb = dock.classList && dock.classList.contains("tool") ? dock.querySelector(":scope > .tbar") : null;
    if (tb) {
      if (f && f.side === "right") dock.classList.add("at-right");
      var th = tb.getBoundingClientRect().height, whole = Math.ceil(th * dpr - 1e-6) / dpr;
      if (whole !== th) tb.style.setProperty("height", whole + "px");
      bar = tb.getBoundingClientRect().height;
      var cs = getComputedStyle(dock), row = dock.querySelector(":scope > .row").getBoundingClientRect();
      rowWidth = Math.ceil(row.width + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth));
    }
    var c = hud.getBoundingClientRect(), d = dock.getBoundingClientRect();
    var l = d.left, t = d.top, r = d.right, b = d.bottom;
    if (out.overlay) {
      var o = out.overlay.getBoundingClientRect();
      l = Math.min(l, o.left); t = Math.min(t, o.top); r = Math.max(r, o.right); b = Math.max(b, o.bottom);
    }
    // Shifted by whole device pixels, so an image (an app icon) is not drawn across two of them and blurred.
    var x = Math.floor((l - c.left) * dpr + 1e-6) / dpr, y = Math.floor((t - c.top) * dpr + 1e-6) / dpr;
    if (f) hud.style.setProperty("transform", "translate(" + (-x) + "px, " + (-y) + "px)");
    var msg = {type: "drawn", root: model.root, x: x, y: y, width: Math.ceil(r - l), height: Math.ceil(b - t),
               dock_width: Math.ceil(d.width), dock_height: Math.ceil(d.height), frame: f, ask: model.ask || null, seq: seq, ratio: window.devicePixelRatio};
    if (tb) { msg.bar = bar; msg.row_width = rowWidth; }
    // Each key's place in the dock (page px from the dock's top left): the host keeps a key Hide everything leaves
    // on the screen pixels it had, so a second click on the same spot shows everything again (Host.fit).
    // Measured against the dock as it is now: the translate above moved both since d was read.
    var keys = {}, dn = dock.getBoundingClientRect();
    (dock.querySelectorAll ? dock.querySelectorAll('[data-kind="button"][data-node]') : []).forEach(function (k) {
      var kr = k.getBoundingClientRect();
      keys[k.dataset.node] = [kr.left - dn.left, kr.top - dn.top];
    });
    msg.keys = keys;
    // Drawn by the page itself straight after the owner pressed on it (a right-click menu, a confirm line): how long from
    // that press, for the host's log. A draw the host asked for is timed by the host from his raw press.
    if (downAt !== null && !hostDrawing) { msg.local_ms = Math.round(performance.now() - downAt); downAt = null; }
    post(msg);
    tipSay();  // The key under the tooltip may have moved or gone.
    menuSay();
  }
  // The open menu has a window of its own (host.py MENU_DOCK), as Synapse_Overlay's right-click menu has (its Popup):
  // the page says which menu is open, its state (picker, warning, armed line, motion) and where its element, the dock
  // and the dock's title bar are in the frame (page px), and the host draws it there from this dock's model. Opening
  // or shutting it never changes the box this dock's window is cut to: when the menu was drawn here, one that opened
  // above the dock (a Programs key's) moved the window's origin, the page shifted the dock at once and the host moved
  // the window only after, so a click pressed in between did nothing (docs/evidence/menu-window). Said only when it
  // changes: what shows, where, or what it reads (the menu's lines, its element's record and state, and the look it is
  // drawn in: lookReads).
  var menuSaid = JSON.stringify({type: "menu_view", node: null});
  // The look the menu and tooltip windows draw in, from this dock's model (host.py tip, menu_view): a theme or look
  // changed while one shows is said again, so it is drawn again in the new look, not kept in the old one until the
  // pointer moves to another key.
  function lookReads(m) {
    return [m.styles, m.vars, m.theme, m.look, !!(m.view || {}).still];
  }
  function menuSay() {
    var id = local.menu, f = model && model.view.frame, msg = {type: "menu_view", node: null}, reads = "";
    var el = id && f && hud.querySelector ? hud.querySelector('[data-node="' + CSS.escape(id) + '"]') : null;
    var root = hud.firstChild;
    if (id && f && model.menus[id] && (el || root)) {
      // In edit mode a key's menu shows where the dock's ⋯ menu does (Synapse_Overlay's slot menu in the ⋯ menu).
      var anchor = (inDockMenu(id) && root) || el || root, dock = anchor.closest(".dock") || anchor;
      var c = hud.getBoundingClientRect();
      var box = function (r) { return [r.left - c.left, r.top - c.top, r.width, r.height]; };
      var tb = anchor === root && root.querySelector ? root.querySelector(".tbar") : null;
      msg = {type: "menu_view", node: id, pick: local.pick, confirm: local.confirm, armed: local.armed,
             field: local.field,
             motion: local.menuMotion, key: box(anchor.getBoundingClientRect()), dock: box(dock.getBoundingClientRect()),
             bar: tb ? tb.getBoundingClientRect().bottom - c.top : null, frame: f};
      var v = model.view || {};
      reads = JSON.stringify([model.menus[id], (model.nodes || {})[id], (v.states || {})[id], (v.values || {})[id],
                              lookReads(model)]);
    }
    var said = JSON.stringify(msg) + reads;
    if (said !== menuSaid) { menuSaid = said; post(msg); }
  }
  // An empty dock's + (draw.js emptyKey; Synapse_Overlay panel.html:1513-1531): while its Add an app is open it closes
  // it; in edit mode it opens the dock's menu at Add an app; out of edit mode it asks the host for edit mode (the owner's
  // click, checked there) and Add an app opens once edit mode is drawn (redraw).
  var pendingAdd = false, wasEditing = false;
  function appsEntry() {
    var m = model && model.menus[model.root], found = null;
    (m ? m.sections : []).forEach(function (s) { s.entries.forEach(function (x) { if (x.apps) found = x.id; }); });
    return found;
  }
  function appsOpen() { var a = appsEntry(); return !!(a && local.menu === model.root && local.pick === a); }
  function pickApps() {
    var a = appsEntry();
    if (!a) return;
    if (local.menu !== model.root) openMenu(model.root);
    local.pick = a; menuSay();
  }
  function addApp(e) {
    if (appsOpen()) { local.pick = null; menuSay(); redraw(); return; }
    if (model.view.edit) { pickApps(); redraw(); return; }
    pendingAdd = true;
    post(how(e, {type: "control", node: model.root, control: "add_app"}));
  }
  // The + reads its open words while Add an app is open: drawn again when that changes.
  function plusSay() { if (model && model.empty_key) redraw(); }
  // What the menu window says the owner did on it that only changes the menu (the host hands it here, the menu's owner):
  // open a picker, show a warning, arm a confirm line, or shut it. Only for the menu open now.
  function menuState(s) {
    if (!s || !local.menu || s.node !== local.menu) return false;
    if (s.close) { local.confirm = null; closeMenu(); return true; }
    if (typeof s.pick === "string" && pickerOf(local.menu, s.pick)) local.pick = s.pick;
    else if (typeof s.confirm === "string" && warningOf(local.menu, s.confirm)) local.confirm = s.confirm;
    else if (typeof s.armed === "string" && confirmLine(local.menu, s.armed)) local.armed = s.armed;
    // A Rename field the host opened for the owner's own click on its line (host.py open_field; menu_entry key_commit).
    else if (typeof s.field === "string" && keyField(local.menu, s.field)) local.field = s.field;
    else if (s.field === null && local.field) local.field = null;  // Committed: back to its line (host.py).
    else return false;
    menuSay(); plusSay();
    return true;
  }
  // A key's tooltip has a window of its own (host.py TIP_DOCK): the page says which key's tooltip shows, with the key's
  // and its dock's boxes in the frame (page px), and the host draws it there from this dock's model. Showing or hiding
  // it never draws the dock again or changes the box its window is cut to: when the tooltip was drawn here, one that
  // overhung the dock moved the dock in its window at once and the host moved the window only after, so a click
  // pressed in between landed on the next key and did nothing (docs/evidence/click-under-tooltip). Said only when it
  // changes: where it is, or what it reads (the key's record, state and value: Voice pressed under its tooltip reads
  // Unmute, as the dock's own drawing of it did; and the look it is drawn in: lookReads), so the host draws it again
  // from the dock's newer model.
  var tipSaid = JSON.stringify({type: "tip", node: null});
  function tipSay() {
    var msg = {type: "tip", node: local.tooltip || null}, f = model && model.view.frame, k = null, reads = "";
    if (msg.node && model) {
      var v = model.view || {};
      reads = JSON.stringify([(model.nodes || {})[msg.node], (v.states || {})[msg.node], (v.values || {})[msg.node],
                              lookReads(model)]);
    }
    if (msg.node && f) {
      (hud.querySelectorAll ? hud.querySelectorAll(".key[data-node]") : []).forEach(function (e) {
        if (e.dataset.node === msg.node) k = e;
      });
    }
    if (k) {
      var c = hud.getBoundingClientRect();
      var box = function (r) { return [r.left - c.left, r.top - c.top, r.width, r.height]; };
      msg.key = box(k.getBoundingClientRect()); msg.dock = box((k.closest(".dock") || k).getBoundingClientRect());
      msg.frame = f;
    }
    var said = JSON.stringify(msg) + reads;
    if (said !== tipSaid) { tipSaid = said; post(msg); }
  }
  // When the owner last pressed on the page (its event time), until that press's click or right-click has been handled:
  // only a drawing the page makes for that press is timed from it. hostDrawing: the host is drawing.
  var downAt = null, hostDrawing = false;
  ["click", "contextmenu"].forEach(function (t) { document.addEventListener(t, function () { downAt = null; }); });
  // A change the host sends is the parts of the model that differ from the one the page holds (host.py payload):
  // laid over a copy of it. Sent against a model the page does not hold, it asks for the whole model (resync).
  function applied(p) {
    if (!p || (p.full === undefined && p.base === undefined)) return p;  // A whole model as it is (tests, renders).
    if (p.full !== undefined) return p.full;
    if (!model || p.base !== seq) { post({type: "resync"}); return null; }
    var m = Object.assign({}, model), copied = {};
    function own(k) {
      if (!copied[k]) {
        var v = m[k];
        m[k] = v && typeof v === "object" && !Array.isArray(v) ? Object.assign({}, v) : {};
        copied[k] = true;
      }
      return m[k];
    }
    (p.del || []).forEach(function (path) {
      if (path.length === 1) delete m[path[0]]; else if (m[path[0]]) delete own(path[0])[path[1]];
    });
    (p.set || []).forEach(function (e) {
      var path = e[0];
      if (path.length === 1) { m[path[0]] = e[1]; copied[path[0]] = true; } else own(path[0])[path[1]] = e[1];
    });
    return m;
  }
  function nodeOf(e) { var k = e.target.closest("[data-node]"); return k ? k.dataset.node : null; }
  function monitorLogsOf(cardId) {  // The logs controls the monitor page drew on that card, or null.
    var found = null;
    ((model && model.monitor && model.monitor.tabs) || []).forEach(function (t) {
      t.cards.forEach(function (c) {
        if (c.id === cardId) c.blocks.forEach(function (b) { if (b.logs) found = b.logs; });
      });
    });
    return found;
  }
  // A picker entry of a node's menu that carries a list to pick from (Move to dock's docks), or null.
  function pickerOf(node, id) {
    var m = model && model.menus[node], found = null;
    (m ? m.sections : []).forEach(function (s) { s.entries.forEach(function (x) { if (x.id === id && x.options) found = x; }); });
    return found;
  }

  // Whether a node's menu entry is a field that commits on Enter, Tab or leaving it once opened (Rename).
  function keyField(node, id) {
    var m = model && model.menus[node], found = false;
    (m ? m.sections : []).forEach(function (s) {
      s.entries.forEach(function (x) { if (x.id === id && x.entry_type === "field" && x.key_commit) found = true; });
    });
    return found;
  }

  // The entry of a node's menu whose confirmation is a warning (Close's), or null.
  function warningOf(node, id) { return SynapseDraw.warningOf(model && model.menus[node], id); }

  // An image in the drawing (the attention panel's media) has loaded: draw again so the window fits it.
  window.addEventListener("synapse-relayout", function () { if (model) redraw(); });
  // Whether a node's menu entry is a confirmation line (a string confirm): it acts on a second click.
  function confirmLine(node, id) {
    var m = model && model.menus[node], found = false;
    (m ? m.sections : []).forEach(function (s) {
      s.entries.forEach(function (x) { if (x.id === id && typeof x.confirm === "string") found = true; });
    });
    return found;
  }

  // Where the pointer last was on the screen. A tooltip drawn in the dock's own window grew the window and redrew the
  // dock (a menu did too), so for a moment the dock sat elsewhere under a pointer that had not moved; the page then
  // got pointerover and pointerleave events at the same screen point. Those are not the pointer moving: acting on them took the tooltip away and brought it
  // back over and over while the pointer rested on a key (the owner, 16 November 2026).
  var pointerAt = null, keysDrawn = null;
  function stillPointer(e) {
    var same = pointerAt !== null && pointerAt.x === e.screenX && pointerAt.y === e.screenY;
    pointerAt = {x: e.screenX, y: e.screenY};
    return same;
  }
  hud.addEventListener("pointermove", function (e) { pointerAt = {x: e.screenX, y: e.screenY}; });
  hud.addEventListener("pointerover", function (e) {
    if (stillPointer(e)) return;
    var k = e.target.closest(".key");
    // Its tooltip already shows: drawing puts a new key under the still pointer, so drawing again for that would loop
    // and replace the key under every click (seen in the VM: real clicks lost while the pointer rested on a button).
    if (k && k.dataset.node === local.tooltip) return;
    clearTimeout(hoverTimer);
    // Off its key (onto the tooltip itself, or the dock between keys) the tooltip goes, so it never covers what is
    // under it: the cog's tooltip lay over the settings window's x (seen in the VM).
    if (!k && local.tooltip) { local.tooltip = null; tipSay(); }
    if (!k || local.menu || e.buttons) return;  // No tooltip starts while a button is held (see pointerdown).
    var delay = ((model.styles.button || {}).options || {}).tooltip_delay_ms || 0;  // From style.button.
    hoverTimer = setTimeout(function () { local.tooltip = k.dataset.node; tipSay(); }, delay);
  });
  hud.addEventListener("pointerleave", function (e) {
    if (stillPointer(e)) return;
    clearTimeout(hoverTimer);
    if (local.tooltip) { local.tooltip = null; tipSay(); }
  });
  // Menus open and close with the look's menu motion (Synapse_Overlay panel.html:997-1031): the enter plays once, and a
  // closing menu plays its leave for 70% of the motion before it goes. The dock is not drawn again for its menu: the
  // menu window is told (menuSay).
  function menuMs() { return model ? SynapseDraw.motionMs((model.look || {}).motion_menus, model.look) : 0; }
  function openMenu(id) {
    clearTimeout(menuTimer);
    var ms = menuMs();
    local.menu = id; local.pick = null; local.confirm = null; local.armed = null; local.field = null;
    local.tooltip = null; local.menuMotion = ms ? "enter" : null;
    tipSay(); menuSay();
    if (ms) menuTimer = setTimeout(function () { local.menuMotion = null; }, ms);  // Played: later draws do not replay it.
    post({type: "menu", node: id});
  }
  function shut() {  // The menu and all its state go.
    local.menu = null; local.pick = null; local.confirm = null; local.armed = null; local.field = null;
    local.menuMotion = null; menuSay(); plusSay();
  }
  function closeMenu() {
    if (!local.menu) return;
    clearTimeout(menuTimer);
    var ms = menuMs();
    if (!ms || local.menuMotion === "leave") { shut(); return; }
    local.menuMotion = "leave"; menuSay();
    menuTimer = setTimeout(shut, Math.round(ms * 0.7));
  }
  // A right-click opens a menu only on an app key of one of the owner's own docks (its menu says right_click), as
  // Synapse_Overlay's program slot (panel.html:1307-1321); anywhere else it does nothing (panel.html:4253). Again on
  // the same key while its menu shows, it shuts it.
  hud.addEventListener("contextmenu", function (e) {
    e.preventDefault();
    var id = nodeOf(e), m = id && model && model.menus[id];
    if (!m || !m.right_click) return;
    if (local.menu === id && local.menuMotion !== "leave") { closeMenu(); return; }
    openMenu(id);
    byPress = false;
  });
  // byPress: the open menu was opened by its key's own press (Theme, Docks), which a second press shuts.
  var byPress = false;
  // A key's run menu: its right-click menu out of edit mode, shown under the key in the menu window (in edit mode the
  // same menu shows where the dock's ⋯ menu does).
  function runMenu(id) { return !!(id && model && !model.view.edit && (model.menus[id] || {}).right_click); }
  function inDockMenu(id) { return !!(id && model && model.view.edit && (model.menus[id] || {}).right_click); }
  // How a click came: pointer, with the mouse (not a key, not a script), and where (page px). The host acts as the owner
  // only on a click its raw mouse input saw as his real one there; ask: the ask this page drew (the trusted surface).
  function how(e, msg) { return Object.assign(msg, {pointer: e.isTrusted && e.detail > 0, x: e.clientX, y: e.clientY}); }
  // A camera window's picture has come in (draw.js cameraView): drawn again at the stream's own shape, so the window fits it.
  hud.addEventListener("synapse-camera", function () { redraw(); });
  hud.addEventListener("wheel", function (e) {
    var bar = e.target.closest && e.target.closest(".mo-tabs");
    if (!bar || bar.scrollWidth <= bar.clientWidth || !e.deltaY) return;
    e.preventDefault();
    bar.scrollLeft += e.deltaY;
  }, {passive: false});
  hud.addEventListener("scroll", function (e) {  // Scroll does not bubble: caught on its way down.
    if (e.target.classList && e.target.classList.contains("mo-tabs")) tabEdges(e.target);
  }, true);
  hud.addEventListener("click", function (e) {
    // A menu's entries are drawn and clicked in the menu window (menu.js), never here.
    var control = e.target.closest("[data-control]");
    // The title bar's ⋯ opens the dock's menu, or shuts it, as a right-click does (Synapse_Overlay host.py's popup).
    if (control && control.dataset.control === "add_app") { addApp(e); return; }
    if (control && control.dataset.control === "menu") {
      var id = nodeOf(e);
      if (local.menu === id) closeMenu(); else if (id && model.menus[id]) openMenu(id);
      return;
    }
    if (control) { post(how(e, {type: "control", node: nodeOf(e), control: control.dataset.control})); return; }
    var cf = e.target.closest("[data-cfold]");  // A Cameras card folded or opened: the page's own, nothing is sent.
    if (cf) {
      var list = nodeOf(e), was = cui[list] || {}, open = cf.getAttribute("aria-expanded") === "true";
      cui[list] = Object.assign({}, was); cui[list][cf.dataset.cfold] = !open; redraw(); return;
    }
    var mt = e.target.closest("[data-mtab]");  // A tab picked: the page's own view; a thread's detail shown ends.
    if (mt) {
      if (model && model.monitor && model.monitor.detail) post(how(e, {type: "press", node: nodeOf(e), act: "back"}));
      if (mui.tab !== mt.dataset.mtab) { mui.tab = mt.dataset.mtab; redraw(); }
      return;
    }
    // A stack monitor row's control (Restart, Unload, Show, Logs): its card, the row by place and name, and which;
    // Logs also shows its tab here.
    var ma = e.target.closest("[data-mact]");
    if (ma) {  // Said before the page draws again: a redraw takes the clicked row out of the page.
      post(how(e, {type: "press", node: nodeOf(e), card: ma.dataset.mcard, row: Number(ma.dataset.mrow),
                   label: ma.dataset.mlabel, act: ma.dataset.mact}));
      if (ma.dataset.mgo) { mui.tab = ma.dataset.mgo; redraw(); }
      return;
    }
    var mb = e.target.closest("[data-mback]");  // Back from a thread's detail to the list.
    if (mb) { post(how(e, {type: "press", node: nodeOf(e), act: "back"})); return; }
    var ml = e.target.closest("[data-mlog]");  // A logs card's choice picked or Pause flipped: the page's until applied.
    if (ml) {
      var lc = ml.dataset.mcard; mui.logs[lc] = Object.assign({}, mui.logs[lc]);
      mui.logs[lc][ml.dataset.mlog] = JSON.parse(ml.dataset.value); redraw(); return;
    }
    // A card's heading control (Connect, Open T3, Check, Apply the filter); Apply sends the logs card's controls.
    var mc = e.target.closest("[data-mcact]");
    if (mc) {
      var cm = {type: "press", node: nodeOf(e), card: mc.dataset.mcard, act: mc.dataset.mcact};
      var drawnLogs = monitorLogsOf(mc.dataset.mcard);
      if (drawnLogs) {
        var mine = mui.logs[cm.card] || {}, fid = "mlog:" + cm.card + ":search";
        var pick = function (k, v) { return mine[k] !== undefined ? mine[k] : v; };
        cm.values = {source: pick("source", drawnLogs.source.value), level: pick("level", drawnLogs.level.value),
                     search: Object.prototype.hasOwnProperty.call(sui.drafts, fid) ? sui.drafts[fid] : drawnLogs.search.value || "",
                     paused: pick("paused", drawnLogs.pause.value)};
        delete mui.logs[cm.card]; delete sui.drafts[fid];
      }
      post(how(e, cm));
      return;
    }
    // A service list's control (Enable, Disable, Restart): the line it was drawn on, by place and name, and which. A
    // screen's switch on the Screens panel says the same of its card, and the value it turns to.
    var act = e.target.closest("[data-act]");
    if (act) {
      var pm = {type: "press", node: nodeOf(e), row: Number(act.dataset.row), label: act.dataset.label, act: act.dataset.act};
      if (act.dataset.value !== undefined) pm.value = JSON.parse(act.dataset.value);
      post(how(e, pm));
      return;
    }
    // The attention panel: Show an item, Back, one of its answers or Dismiss, naming the item and answer it drew there;
    // an answer carries what the comment box holds (typed text is only read here, at the owner's click).
    var aa = e.target.closest("[data-aact]");
    if (aa) {
      var am = {type: "press", node: nodeOf(e), act: aa.dataset.aact, item: aa.dataset.item};
      if (aa.dataset.n !== undefined) { am.n = Number(aa.dataset.n); am.label = aa.dataset.label; }
      var cf = "acomment:" + aa.dataset.item, box = hud.querySelector('[data-fid="' + CSS.escape(cf) + '"]');
      if (am.act === "answer") am.comment = box ? box.value : "";
      post(how(e, am));
      if (am.act === "answer" || am.act === "dismiss") delete sui.drafts[cf];
      return;
    }
    var s = e.target.closest(SETTINGS);
    if (s && s.dataset.sslider !== undefined) return;  // A slider says its value on release (change), not on click.
    if (s) { settingsClick(e, s); return; }
    var la = e.target.closest("[data-lact]");  // The Layout panel: a line's control or a switch, said as drawn.
    if (la) {
      var d = la.dataset, act = {type: "act", node: nodeOf(e), control: d.lcontrol, act: d.lact, label: d.llabel};
      if (d.lrow !== undefined) act.row = Number(d.lrow);
      if (d.value !== undefined) act.value = JSON.parse(d.value);
      post(how(e, act)); return;
    }
    var le = e.target.closest("[data-lentry]");  // A launcher command: run on the owner's click (the host checks it).
    if (le) {
      post(how(e, {type: "press", node: nodeOf(e), entry: le.dataset.lentry, label: le.dataset.llabel}));
      return;
    }
    var k = e.target.closest(".key");
    if (k) { post(how(e, {type: "press", node: k.dataset.node, ask: model && model.ask || null})); return; }
    if (sui.sure) { sui.sure = null; redraw(); }  // A click elsewhere: the question asked once is dropped.
    if (local.menu) closeMenu();  // A click on the dock off its keys shuts its menu (in the menu window).
  });

  // The settings window (draw.js settings): picking a group, folding a card, opening or shutting a list form and a
  // form's own choices are the page's; a change (data-sop) is the owner's click the host checks (by_owner) and the
  // registry saves. A button that asks first (data-sure: Reset, remove, clear) takes a second click.
  var SETTINGS = "[data-sgroup], [data-sfold], [data-sform], [data-scancel], [data-sdraft], [data-sop]";
  function settingsClick(e, b) {
    var d = b.dataset;
    if (d.sop === undefined) sui.sure = null;
    if (d.sgroup !== undefined) {
      sui.group = d.sgroup; sui.q = "";  // A group picked: Find is done with (panel.html swChoose).
      redraw();
      var m = hud.querySelector(".sw-main"); if (m) m.scrollTop = 0;
      return;
    }
    if (d.sfold !== undefined) { sui.open[d.sfold] = !sui.open[d.sfold]; redraw(); return; }
    if (d.sform !== undefined) { dropForm(); sui.form = {setting: d.sform, row: d.srow === "" ? null : Number(d.srow)}; redraw(); return; }
    if (d.scancel !== undefined) { dropForm(); redraw(); return; }
    if (d.sdraft !== undefined) { sui.drafts[d.sdraft] = JSON.parse(d.value); redraw(); return; }
    if (d.sure !== undefined && sui.sure !== d.sure) { sui.sure = d.sure; redraw(); return; }
    sui.sure = null;
    var msg = {type: "setting", node: nodeOf(e), setting: d.setting, op: d.sop};
    if (d.field !== undefined) msg.field = d.field;
    if (d.value !== undefined) msg.value = JSON.parse(d.value);
    if (d.srow !== undefined && d.srow !== "") msg.row = Number(d.srow);
    if (d.slabel !== undefined) msg.label = d.slabel;
    if (d.sact !== undefined) msg.act = d.sact;
    if (d.stext !== undefined) msg.text = d.stext;  // A live list's line names itself by its words too (kept items).
    if (d.skey !== undefined) msg.key = d.skey;  // And by its own identity (a kept item's id).
    if (d.sseen !== undefined) msg.seen = d.sseen;  // And by the ids its Delete covers (a kept session or All).
    if (d.sread !== undefined) {  // A text or secret row: what its field holds now.
      var f = hud.querySelector('[data-fid="' + CSS.escape(d.sread) + '"]');
      msg.value = f ? f.value : "";
    }
    if (d.sformsave !== undefined) msg.fields = formFields(b.closest(".lf"));
    post(how(e, msg));
    if (d.sread !== undefined) delete sui.drafts[d.sread];
    if (d.sformsave !== undefined) dropForm();
    redraw();
  }
  function formFields(form) {  // A list form's values: what was typed or chosen, else what it shows.
    var out = {};
    (form ? form.querySelectorAll("[data-sfield]") : []).forEach(function (line) {
      var id = line.dataset.sfid, v;
      if (Object.prototype.hasOwnProperty.call(sui.drafts, id)) v = sui.drafts[id];
      else {
        var x = line.querySelector("input"), t = line.querySelector(".tg"), on = line.querySelector(".s-seg .on");
        if (x) v = x.type === "range" ? Number(x.value) : x.value;
        else if (t) v = t.classList.contains("on");
        else if (on) v = JSON.parse(on.dataset.value);
        else return;
      }
      out[line.dataset.sfield] = v;
    });
    return out;
  }
  function dropForm() {
    if (!sui.form) return;
    var pre = "f:" + sui.form.setting + ":";
    Object.keys(sui.drafts).forEach(function (k) { if (k.indexOf(pre) === 0) delete sui.drafts[k]; });
    sui.form = null;
  }
  // A settings or Lights slider: the value shows as it moves; on release the page says the value, with where the mouse
  // button came up, so the host can match the owner's real press (bound to the mouse-down) and release. (A menu's slider
  // is in the menu window: menu.js.)
  var up = null;
  document.addEventListener("pointerup", function (e) {
    up = {pointer: e.isTrusted && e.pointerType === "mouse", x: e.clientX, y: e.clientY, t: e.timeStamp};
  }, true);
  function release(e) {  // The mouse button's release that made this change, or none (a key moved the slider).
    var u = up; up = null;
    return u && e.isTrusted && e.timeStamp - u.t < 1000 ? {pointer: u.pointer, x: u.x, y: u.y} : {pointer: false};
  }
  hud.addEventListener("input", function (e) {
    var r = e.target, d = r.dataset || {}, range = !!(r.matches && r.matches("input[type=range]"));
    var out = range && (d.sslider || d.lslider || d.fid) && r.parentNode.querySelector("output");
    if (out) out.textContent = Math.round(Number(r.value) * Number(d.scale || 1) * 100) / 100 + (d.unit || "");
    if (d.find) { sui.q = r.value; sui.sure = null; redraw(); return; }  // Find narrows the rows as it is typed.
    if (d.lsearch) { lui.q = r.value; lui.sel = 0; redraw(); return; }  // The launcher: first row highlighted again.
    if (d.fid && !d.sslider) sui.drafts[d.fid] = range ? Number(r.value) : r.value;
  });
  hud.addEventListener("change", function (e) {
    var d = e.target.dataset || {};
    if (d.sslider) {  // A settings slider, on release, with where the mouse button came up (as a menu's slider).
      var msg = {type: "setting", node: nodeOf(e), setting: d.setting, op: "set", value: Number(e.target.value)};
      if (d.field !== undefined) msg.field = d.field;
      post(Object.assign(msg, release(e)));
      return;
    }
    if (d.lslider) {  // The Lights panel's Brightness, on release, with where the mouse button came up.
      post(Object.assign({type: "act", node: nodeOf(e), control: d.lcontrol, act: "set", label: d.llabel,
                          value: Number(e.target.value)}, release(e)));
      return;
    }
    if (e.target.closest(".swin")) return;  // Its text is saved by its check icon, never by leaving the field.
    var id = nodeOf(e);
    if (id && e.target.matches("input, textarea")) {
      post({type: "change", node: id, value: e.target.type === "number" ? Number(e.target.value) : e.target.value});
    }
  });
  // The launcher's search field (Synapse_Overlay panel.html buildLauncher): Escape puts the launcher away, Up and Down
  // move the highlight, Enter asks the host to run the highlighted row (the host runs it only for the owner's own Enter
  // key while the launcher has the keyboard, and only a row whose by_key allows it), Tab stays.
  function launcherKey(e) {
    var node = e.target.dataset.lsearch;
    if (e.key === "Escape") { e.preventDefault(); post({type: "launcher", node: node, act: "dismiss"}); return; }
    if (e.key === "Tab") { e.preventDefault(); return; }
    var rows = SynapseDraw.launcherRows(((model && model.view.values) || {})[node], lui.q);
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.repeat) return;  // A held Enter's repeats (one held since another app had the keyboard) run nothing.
      var r = rows[Math.min(lui.sel, rows.length - 1)];
      if (r) post({type: "launch", node: node, entry: r.entry.id, label: r.entry.label});
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    lui.sel = Math.max(0, Math.min(rows.length - 1, lui.sel + (e.key === "ArrowDown" ? 1 : -1)));
    redraw();
    var on = hud.querySelector(".ln-row.sel");
    if (on && on.scrollIntoView) on.scrollIntoView({block: "nearest"});
  }
  function launcherNode() {
    var nodes = (model && model.nodes) || {};
    return Object.keys(nodes).filter(function (id) { return nodes[id].kind === "launcher"; })[0] || null;
  }
  // A mouse-down anywhere in the launcher but its search field keeps the keyboard there (a row's click still runs it,
  // its list still scrolls): a blurred search gives the foreground back, which would put the launcher away.
  document.addEventListener("mousedown", function (e) {
    if (e.target.closest && e.target.closest(".ln") && !e.target.closest("[data-lsearch]")) e.preventDefault();
  });
  // The launcher's window lost the keyboard: the host puts it away if another app has it now (dismiss_on_blur).
  window.addEventListener("blur", function () {
    var n = launcherNode();
    if (n) post({type: "launcher", node: n, act: "blur"});
  });
  document.addEventListener("keydown", function (e) {
    if (e.target.dataset && e.target.dataset.lsearch) { launcherKey(e); return; }
    // A text field's keys, as Synapse_Overlay's panel.html hookField: Escape puts back the value it had when it took
    // focus, and Tab, or Enter outside a multi-line box, mean done; each blurs it, so the host gives focus back.
    if (e.target.matches && e.target.matches(FIELD)) {
      if ((e.target.dataset || {}).hotkey && e.key !== "Escape") { hotkeyKey(e); return; }
      if (e.key === "Escape") {
        e.target.value = before; e.preventDefault(); e.target.blur();
        var d = e.target.dataset || {};
        if (d.find) { sui.q = before; redraw(); } else if (d.fid) { delete sui.drafts[d.fid]; }
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && e.target.tagName !== "TEXTAREA")) { e.preventDefault(); e.target.blur(); return; }
    }
    if (e.key === "Escape" && local.menu) { if (local.pick) { local.pick = null; menuSay(); plusSay(); } else closeMenu(); }
  });

  // For the window host: a mouse-down brings the window forward; the title bar and the grip drag it in edit mode, or
  // any time for a dock whose frame.moves_any_time says so (the settings window, as Synapse_Overlay's).
  document.addEventListener("pointerdown", function (e) {
    var by = {pointer: e.isTrusted && e.pointerType === "mouse", x: e.clientX, y: e.clientY};
    downAt = e.timeStamp;
    // A press puts off the tooltip still to come, and none starts while a button is held (pointerover): a key pressed
    // is being used, not looked at (docs/evidence/click-under-tooltip).
    clearTimeout(hoverTimer);
    post(Object.assign({type: "down", button: e.button}, by));  // Every one: the host binds the owner's real press to it.
    // A press on the dock off the key whose run menu is open shuts it; a right-click on that key toggles it instead,
    // and so does a press on a key whose own press opened it (Synapse_Overlay panel.html:1398-1404, cog.py 569-580).
    // The host shuts it for a press anywhere else.
    if (runMenu(local.menu) && local.menuMotion !== "leave") {
      var pk = e.target.closest && e.target.closest("[data-node]");
      if (!((e.button === 2 || byPress) && pk && pk.dataset.node === local.menu)) closeMenu();
    }
    var root = model && model.nodes[model.root], any = !!(root && ((root.settings || {}).frame || {}).moves_any_time);
    if (e.button !== 0 || !model || !(model.view.edit || any)) return;
    if (e.target.closest(".grip")) { post(Object.assign({type: "drag", what: "resize"}, by)); return; }
    // The title bar moves the window, but not from its own controls (a camera window's Start or Stop among them).
    if (e.target.closest(".tbar") && !e.target.closest("[data-control], [data-act], input")) post(Object.assign({type: "drag", what: "move"}, by));
  }, true);
  // Text fields: the host makes the window able to take focus only while the pointer is over one, and decides
  // whether a page focus is real (its window must be the foreground).
  var FIELD = "input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea", hovered = null, before = "";
  var typing = null, redrawing = false;  // The field typed in, kept across a draw (its focus moved by the page, not the owner).
  document.addEventListener("pointerover", function (e) {
    var f = e.target.closest(FIELD);
    if (f && f !== hovered) { hovered = f; post({type: "field", on: true}); }
  });
  document.addEventListener("pointerout", function (e) {
    if (hovered && !(e.relatedTarget && hovered.contains(e.relatedTarget))) { hovered = null; post({type: "field", on: false}); }
  });
  document.addEventListener("focusin", function (e) {
    if (!e.target.matches(FIELD) || redrawing) return;
    typing = e.target; before = e.target.value; post({type: "focus"});  // What Escape puts back.
    if ((e.target.dataset || {}).hotkey) {  // A keycap waits on a key: the host lets go of Synapse's keys so it reaches here.
      var k = (model && model.settings && model.settings.hotkeys) || {words: {}};
      e.target.value = ""; e.target.placeholder = k.words.press || "";
      post({type: "keys", on: true});
    }
  });
  document.addEventListener("focusout", function (e) {
    if (!e.target.matches(FIELD) || redrawing) return;
    typing = null; post({type: "blur"});
    if ((e.target.dataset || {}).hotkey) {  // Done waiting: it shows the key pressed (to save by its check icon) or its own.
      var d = e.target.dataset;
      if (!e.target.value) e.target.value = Object.prototype.hasOwnProperty.call(sui.drafts, d.fid) ? sui.drafts[d.fid] : d.was;
      e.target.placeholder = "";
      post({type: "keys", on: false});
    }
  });
  // A keycap waiting on a key (draw.js settingRow, REQ-0032, Synapse_Overlay panel.html:1995-2007): Tab moves on, a
  // modifier alone waits, a key a hotkey cannot end in or one with no Ctrl, Alt or Win is said on it; any other is
  // named on it and kept as typed text is (drafts), for its check icon to save. Escape puts back the key it had.
  function hotkeyKey(e) {
    var f = e.target, k = model && model.settings && model.settings.hotkeys;
    if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); f.blur(); return; }
    e.preventDefault(); e.stopPropagation();
    if (!k || /^(Control|Alt|Shift|Meta|OS|AltGraph)$/.test(e.key)) return;
    var name = SynapseDraw.keyName(e, k);
    if (name === null || name === "") {
      f.value = ""; f.placeholder = name === null ? k.words.not_supported : k.words.add_modifier;
      delete sui.drafts[f.dataset.fid];
      return;
    }
    f.value = name; sui.drafts[f.dataset.fid] = name;
  }

  // A short soft tone (the button style's chime: pitch, length, loudness); false when the page may not play sound.
  var chimed = null;
  function chime(c) {
    try {
      var A = window.AudioContext || window.webkitAudioContext, ac = new A(), o = ac.createOscillator(), gn = ac.createGain();
      var s = (Number(c.ms) || 550) / 1000;
      o.frequency.value = Number(c.hz) || 880;
      gn.gain.setValueAtTime(0.0001, ac.currentTime);
      gn.gain.exponentialRampToValueAtTime(Number(c.gain) || 0.15, ac.currentTime + 0.02);
      gn.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + s - 0.05);
      o.connect(gn); gn.connect(ac.destination);
      o.start(); o.stop(ac.currentTime + s);
      setTimeout(function () { ac.close(); }, s * 1000 + 250);
      return ac.state !== "suspended";
    } catch (x) { return false; }
  }

  window.synapseHud = {
    draw: function (p, n) {
      var m = applied(p);
      if (!m) return false;
      model = m; seq = n || 0;
      downAt = null;  // The host times this one from the owner's raw press.
      hostDrawing = true;
      try { return drawModel(m); } finally { hostDrawing = false; }
    },
    // What the owner did on this dock's menu in the menu window that only changes the menu (menuState).
    menuState: menuState,
    // The launcher shown, its window in front: a fresh search, which takes the keyboard (Synapse_Overlay ta.open).
    launcherOpen: function () {
      lui = {q: "", sel: 0};
      redraw();
      var s = hud.querySelector("[data-lsearch]");
      if (s) { s.value = ""; s.focus(); }
      return !!s;
    },
    // The host is putting the window away: its closing motion plays first (Synapse_Overlay host.py _leave).
    leave: function (ms) {
      clearTimeout(motionTimer);
      local.motion = "leave"; redraw();
      motionTimer = setTimeout(function () { local.motion = null; }, ms + 50);
      return true;
    }
  };
  function drawModel(m) {
      // The keys drawn changed (Show everything brought the bell and Mute back): a still pointer now rests on another
      // key, so the tooltip it showed goes until the pointer moves, as the overlay's Windows tooltip does. It read
      // Hide everything over the bell (seen in the VM, 16 November 2026).
      var omit = m.view.omit || [], keys = Object.keys(m.nodes || {}).filter(function (id) {
        return m.nodes[id].kind === "button" && omit.indexOf(id) < 0;
      }).join(",");
      if (keysDrawn !== null && keys !== keysDrawn) local.tooltip = null;
      keysDrawn = keys;
      // A menu a behaviour opened (Theme's picker): opened once per opening, then it is the page's like a right-click.
      // Pressed again while its menu shows, the key shuts it, as Synapse_Overlay's second press does (cog.py 569-580);
      // the menu kept opening again instead (comparison report, 16 November 2026; seen in a VM with Theme).
      var o = m.view.open, again = false;
      if (o && o.n !== opened) {
        opened = o.n;
        if (m.menus[o.node]) {
          again = local.menu === o.node && local.menuMotion !== "leave";
          // An opening may come at an entry's warning (a running script's key: its Close warning, as the overlay's).
          if (!again) { local.menu = o.node; local.tooltip = null; local.confirm = o.confirm || null; byPress = true; }
        }
      }
      // A press on another window (Notepad, the desktop) closes the open menu, as a click outside any menu does.
      if (m.view.close && m.view.close !== closed) { closed = m.view.close; if (!(o && o.n > closed)) closeMenu(); }
      if (local.menu && !m.menus[local.menu]) { local.menu = null; local.menuMotion = null; }
      // The settings window opened afresh: its open motion plays once (Synapse_Overlay panel.html motion), and any
      // question asked once is dropped.
      if (m.view.shown_n !== undefined && m.view.shown_n !== shown) {
        shown = m.view.shown_n; sui.sure = null; clearTimeout(motionTimer);
        var ms = SynapseDraw.motionMs((m.look || {}).motion_panels, m.look);
        local.motion = ms ? "enter" : null;
        if (ms) motionTimer = setTimeout(function () { local.motion = null; }, ms);
      }
      // An agent's settings_open: that group shown, once; the owner picks another as usual (cog.open_at, focus).
      var g = m.view.focus;
      if (g && g.n !== focused) { focused = g.n; sui.group = g.group; sui.open[g.group] = true; sui.q = ""; }
      // The bell's chime (Synapse_Overlay panel.html chime): once per new item that needs the owner, while Sound is on.
      var ch = m.view.chime;
      if (ch && ch.n !== chimed && m.nodes[ch.node]) {
        chimed = ch.n;
        post({type: "chimed", n: ch.n, ok: chime(((m.styles.button || {}).options || {}).chime || {})});
      }
      if (again) closeMenu(); else redraw();  // closeMenu draws too, with the menu's leave motion.
      return true;
  }
  post({type: "ready"});  // Directly, never from an animation frame: a hidden page gets none.
})();
