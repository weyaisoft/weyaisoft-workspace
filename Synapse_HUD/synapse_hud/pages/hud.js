/* The live dock window (IMP-0010 hosts it): the host hands the page a model from synapse_hud/core/drawing.py with
   window.synapseHud.draw(model, seq); the page draws it with SynapseDraw (the render tool draws with the same code) and
   reports what the user does as messages: press, menu, choose (a slider's with its value), change, control (the
   title bar's ⋯ is the page's own: it opens the dock's menu), and drawn with the box it needs
   (the dock's size, and the box of the dock with its open menu or tooltip). For the window host: down (a mouse-down anywhere, which brings
   the window to the front), drag (the title bar or the corner grip in edit mode), and field, focus and blur for text
   fields. Hover tooltips and the open menu are the page's own view of the model. Text-field focus is the host's to
   decide (IMP-0003): the page says what happened and never reads document.activeElement. */
(function () {
  "use strict";
  var hud = document.getElementById("hud");
  var model = null, seq = 0, local = {tooltip: null, menu: null, pick: null, confirm: null}, hoverTimer = 0, waiting = [], opened = 0, closed = 0;

  // Messages go to the host through pywebview's js_api (page_message); until pywebview has injected it (its
  // pywebviewready event, never an animation frame) they wait in order.
  function api() { return window.pywebview && window.pywebview.api && window.pywebview.api.page_message ? window.pywebview.api : null; }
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
  // there, so an open menu or tooltip goes where the screen has room (SynapseDraw puts it over the dock when there is
  // none below), then reports the box the dock and its menu or tooltip need and shows that box at the window's top
  // left. The host cuts the window to that box, so the dock itself never moves when a menu opens.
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
  function redraw() {
    if (!model) return;
    watchRatio();
    if (local.pick && !(local.menu && pickerOf(local.menu, local.pick))) local.pick = null;  // Its menu closed or changed.
    if (local.confirm && !(local.menu && warningOf(local.menu, local.confirm))) local.confirm = null;  // Its entry went.
    var view = Object.assign({}, model.view, {tooltip: local.tooltip || model.view.tooltip, menu: local.menu || model.view.menu,
                                              pick: local.pick, confirm: local.confirm});
    var f = model.view.frame || null;
    frame(f);
    var out = SynapseDraw.draw(hud, Object.assign({}, model, {view: view})), dock = out.root;
    if (f && f.size) { dock.style.setProperty("width", f.size.width + "px"); dock.style.setProperty("height", f.size.height + "px"); }
    if (f && f.min) { dock.style.setProperty("min-width", f.min.width + "px"); dock.style.setProperty("min-height", f.min.height + "px"); }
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
    post(msg);
  }
  function nodeOf(e) { var k = e.target.closest("[data-node]"); return k ? k.dataset.node : null; }
  // A picker entry of a node's menu that carries a list to pick from (Move to dock's docks), or null.
  function pickerOf(node, id) {
    var m = model && model.menus[node], found = null;
    (m ? m.sections : []).forEach(function (s) { s.entries.forEach(function (x) { if (x.id === id && x.options) found = x; }); });
    return found;
  }

  // The entry of a node's menu whose confirmation is a warning (Close's), or null.
  function warningOf(node, id) { return SynapseDraw.warningOf(model && model.menus[node], id); }

  hud.addEventListener("pointerover", function (e) {
    var k = e.target.closest(".key");
    // Its tooltip already shows: drawing puts a new key under the still pointer, so drawing again for that would loop
    // and replace the key under every click (seen in the VM: real clicks lost while the pointer rested on a button).
    if (k && k.dataset.node === local.tooltip) return;
    clearTimeout(hoverTimer);
    if (!k || local.menu) return;
    var delay = ((model.styles.button || {}).options || {}).tooltip_delay_ms || 0;  // From style.button.
    hoverTimer = setTimeout(function () { local.tooltip = k.dataset.node; redraw(); }, delay);
  });
  hud.addEventListener("pointerleave", function () {
    clearTimeout(hoverTimer);
    if (local.tooltip) { local.tooltip = null; redraw(); }
  });
  function openMenu(id) {
    local.menu = id; local.pick = null; local.confirm = null; local.tooltip = null; redraw();
    post({type: "menu", node: id});
  }
  hud.addEventListener("contextmenu", function (e) {
    e.preventDefault();
    var id = nodeOf(e);
    if (!id || !model.menus[id]) return;
    openMenu(id);
  });
  // How a click came: pointer, with the mouse (not a key, not a script), and where (page px). The host acts as the owner
  // only on a click its raw mouse input saw as his real one there; ask: the ask this page drew (the trusted surface).
  function how(e, msg) { return Object.assign(msg, {pointer: e.isTrusted && e.detail > 0, x: e.clientX, y: e.clientY}); }
  hud.addEventListener("click", function (e) {
    if (e.target.closest("[data-cancel]")) { local.menu = null; local.confirm = null; redraw(); return; }  // Runs nothing.
    var entry = e.target.closest("[data-entry]");
    if (entry && entry.dataset.type === "slider") return;  // Its range says what changed, on release (change).
    if (entry && !entry.dataset.confirmed && warningOf(local.menu, entry.dataset.entry)) {
      local.confirm = entry.dataset.entry; redraw(); return;  // Its warning first; the warning's first button runs it.
    }
    if (entry && entry.dataset.option === undefined && pickerOf(local.menu, entry.dataset.entry)) {
      local.pick = entry.dataset.entry; redraw(); return;  // Opens its list; a row of the list is what is chosen.
    }
    if (entry) {
      var chose = {type: "choose", node: local.menu, entry: entry.dataset.entry};
      if (entry.dataset.option !== undefined) chose.option = entry.dataset.option;
      post(how(e, chose)); local.menu = null; local.pick = null; local.confirm = null; redraw(); return;
    }
    var control = e.target.closest("[data-control]");
    // The title bar's ⋯ opens the dock's menu, or shuts it, as a right-click does (Synapse_Overlay host.py's popup).
    if (control && control.dataset.control === "menu") {
      var id = nodeOf(e);
      if (local.menu === id) { local.menu = null; local.pick = null; redraw(); } else if (id && model.menus[id]) openMenu(id);
      return;
    }
    if (control) { post(how(e, {type: "control", node: nodeOf(e), control: control.dataset.control})); return; }
    var k = e.target.closest(".key");
    if (k) { post(how(e, {type: "press", node: k.dataset.node, ask: model && model.ask || null})); return; }
    if (local.menu && !e.target.closest(".menu")) { local.menu = null; redraw(); }
  });
  // A menu's slider (a dock's Opacity): the value shows as it moves; on release the page says the value, with where
  // the mouse button came up, so the host can match the owner's real press (bound to the mouse-down) and release.
  var up = null;
  document.addEventListener("pointerup", function (e) {
    up = {pointer: e.isTrusted && e.pointerType === "mouse", x: e.clientX, y: e.clientY, t: e.timeStamp};
  }, true);
  function release(e) {  // The mouse button's release that made this change, or none (a key moved the slider).
    var u = up; up = null;
    return u && e.isTrusted && e.timeStamp - u.t < 1000 ? {pointer: u.pointer, x: u.x, y: u.y} : {pointer: false};
  }
  function sliderOf(e) { return e.target.matches("input[type=range]") ? e.target.closest("[data-entry]") : null; }
  hud.addEventListener("input", function (e) {
    var r = e.target, out = sliderOf(e) && r.parentNode.querySelector("output");
    if (out) out.textContent = Math.round(Number(r.value) * Number(r.dataset.scale || 1) * 100) / 100 + (r.dataset.unit || "");
  });
  hud.addEventListener("change", function (e) {
    var slider = sliderOf(e);
    if (slider && local.menu) {
      post(Object.assign({type: "choose", node: local.menu, entry: slider.dataset.entry, value: Number(e.target.value)},
                         release(e)));
      return;
    }
    var id = nodeOf(e);
    if (id && e.target.matches("input, textarea")) {
      post({type: "change", node: id, value: e.target.type === "number" ? Number(e.target.value) : e.target.value});
    }
  });
  document.addEventListener("keydown", function (e) {
    // A text field's keys, as Synapse_Overlay's panel.html hookField: Escape puts back the value it had when it took
    // focus, and Tab, or Enter outside a multi-line box, mean done; each blurs it, so the host gives focus back.
    if (e.target.matches && e.target.matches(FIELD)) {
      if (e.key === "Escape") { e.target.value = before; e.preventDefault(); e.target.blur(); return; }
      if (e.key === "Tab" || (e.key === "Enter" && e.target.tagName !== "TEXTAREA")) { e.preventDefault(); e.target.blur(); return; }
    }
    if (e.key === "Escape" && local.menu) {
      if (local.pick) local.pick = null; else { local.menu = null; local.confirm = null; }
      redraw();
    }
  });

  // For the window host: a mouse-down brings the window forward; the title bar and the grip drag it in edit mode.
  document.addEventListener("pointerdown", function (e) {
    var by = {pointer: e.isTrusted && e.pointerType === "mouse", x: e.clientX, y: e.clientY};
    post(Object.assign({type: "down", button: e.button}, by));  // Every one: the host binds the owner's real press to it.
    if (e.button !== 0 || !model || !model.view.edit) return;
    if (e.target.closest(".grip")) { post(Object.assign({type: "drag", what: "resize"}, by)); return; }
    if (e.target.closest(".tbar") && !e.target.closest("[data-control]")) post(Object.assign({type: "drag", what: "move"}, by));
  }, true);
  // Text fields: the host makes the window able to take focus only while the pointer is over one, and decides
  // whether a page focus is real (its window must be the foreground).
  var FIELD = "input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea", hovered = null, before = "";
  document.addEventListener("pointerover", function (e) {
    var f = e.target.closest(FIELD);
    if (f && f !== hovered) { hovered = f; post({type: "field", on: true}); }
  });
  document.addEventListener("pointerout", function (e) {
    if (hovered && !(e.relatedTarget && hovered.contains(e.relatedTarget))) { hovered = null; post({type: "field", on: false}); }
  });
  document.addEventListener("focusin", function (e) {
    if (e.target.matches(FIELD)) { before = e.target.value; post({type: "focus"}); }  // What Escape puts back.
  });
  document.addEventListener("focusout", function (e) { if (e.target.matches(FIELD)) post({type: "blur"}); });

  window.synapseHud = {
    draw: function (m, n) {
      model = m; seq = n || 0;
      // A menu a behaviour opened (Theme's picker): opened once per opening, then it is the page's like a right-click.
      var o = m.view.open;
      if (o && o.n !== opened) { opened = o.n; if (m.menus[o.node]) { local.menu = o.node; local.tooltip = null; } }
      // A press on another window (Notepad, the desktop) closes the open menu, as a click outside any menu does.
      if (m.view.close && m.view.close !== closed) { closed = m.view.close; if (!(o && o.n > closed)) local.menu = null; }
      if (local.menu && !m.menus[local.menu]) local.menu = null;
      redraw(); return true;
    }
  };
  post({type: "ready"});  // Directly, never from an animation frame: a hidden page gets none.
})();
