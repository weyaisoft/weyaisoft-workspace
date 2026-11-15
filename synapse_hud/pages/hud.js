/* The live dock window (IMP-0010 hosts it): the host hands the page a model from synapse_hud/core/drawing.py with
   window.synapseHud.draw(model); the page draws it with SynapseDraw (the render tool draws with the same code) and
   reports what the user does as messages: press, menu, choose, change, control, and drawn with the size it needs
   (the dock's own and with its open menu or tooltip). For the window host: down (a mouse-down anywhere, which brings
   the window to the front), drag (the title bar or the corner grip in edit mode), and field, focus and blur for text
   fields. Hover tooltips and the open menu are the page's own view of the model. Text-field focus is the host's to
   decide (IMP-0003): the page says what happened and never reads document.activeElement. */
(function () {
  "use strict";
  var hud = document.getElementById("hud");
  var model = null, local = {tooltip: null, menu: null}, hoverTimer = 0, waiting = [];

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
  function redraw() {
    if (!model) return;
    var view = Object.assign({}, model.view, {tooltip: local.tooltip || model.view.tooltip, menu: local.menu || model.view.menu});
    SynapseDraw.draw(hud, Object.assign({}, model, {view: view}));
    var r = hud.getBoundingClientRect(), w = r.width, h = r.height;
    Array.prototype.forEach.call(hud.querySelectorAll(".menu, .tip"), function (o) {
      var b = o.getBoundingClientRect(); w = Math.max(w, b.right - r.left); h = Math.max(h, b.bottom - r.top);
    });
    post({type: "drawn", root: model.root, width: Math.ceil(w), height: Math.ceil(h),
          dock_width: Math.ceil(r.width), dock_height: Math.ceil(r.height)});
  }
  function nodeOf(e) { var k = e.target.closest("[data-node]"); return k ? k.dataset.node : null; }

  hud.addEventListener("pointerover", function (e) {
    var k = e.target.closest(".key");
    clearTimeout(hoverTimer);
    if (!k || local.menu) return;
    var delay = ((model.styles.button || {}).options || {}).tooltip_delay_ms || 0;  // From style.button.
    hoverTimer = setTimeout(function () { local.tooltip = k.dataset.node; redraw(); }, delay);
  });
  hud.addEventListener("pointerleave", function () {
    clearTimeout(hoverTimer);
    if (local.tooltip) { local.tooltip = null; redraw(); }
  });
  hud.addEventListener("contextmenu", function (e) {
    e.preventDefault();
    var id = nodeOf(e);
    if (!id || !model.menus[id]) return;
    local.menu = id; local.tooltip = null; redraw();
    post({type: "menu", node: id});
  });
  hud.addEventListener("click", function (e) {
    var entry = e.target.closest("[data-entry]");
    if (entry) { post({type: "choose", node: local.menu, entry: entry.dataset.entry}); local.menu = null; redraw(); return; }
    var control = e.target.closest("[data-control]");
    if (control) { post({type: "control", node: nodeOf(e), control: control.dataset.control}); return; }
    var k = e.target.closest(".key");
    // pointer: a real click with the mouse (not a key, not a script); the trusted ask surface needs it.
    if (k) { post({type: "press", node: k.dataset.node, pointer: e.isTrusted && e.detail > 0}); return; }
    if (local.menu && !e.target.closest(".menu")) { local.menu = null; redraw(); }
  });
  hud.addEventListener("change", function (e) {
    var id = nodeOf(e);
    if (id && e.target.matches("input, textarea")) {
      post({type: "change", node: id, value: e.target.type === "number" ? Number(e.target.value) : e.target.value});
    }
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && local.menu) { local.menu = null; redraw(); }
    if (e.key === "Enter" && e.target.matches("input")) e.target.blur();  // Done typing: the host gives focus back.
  });

  // For the window host: a mouse-down brings the window forward; the title bar and the grip drag it in edit mode.
  document.addEventListener("pointerdown", function (e) {
    post({type: "down", button: e.button});
    if (e.button !== 0 || !model || !model.view.edit) return;
    if (e.target.closest(".grip")) { post({type: "drag", what: "resize"}); return; }
    if (e.target.closest(".tbar") && !e.target.closest("[data-control]")) post({type: "drag", what: "move"});
  }, true);
  // Text fields: the host makes the window able to take focus only while the pointer is over one, and decides
  // whether a page focus is real (its window must be the foreground).
  var FIELD = "input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea", hovered = null;
  document.addEventListener("pointerover", function (e) {
    var f = e.target.closest(FIELD);
    if (f && f !== hovered) { hovered = f; post({type: "field", on: true}); }
  });
  document.addEventListener("pointerout", function (e) {
    if (hovered && !(e.relatedTarget && hovered.contains(e.relatedTarget))) { hovered = null; post({type: "field", on: false}); }
  });
  document.addEventListener("focusin", function (e) { if (e.target.matches(FIELD)) post({type: "focus"}); });
  document.addEventListener("focusout", function (e) { if (e.target.matches(FIELD)) post({type: "blur"}); });

  window.synapseHud = {
    draw: function (m) { model = m; if (local.menu && !m.menus[local.menu]) local.menu = null; redraw(); return true; }
  };
  post({type: "ready"});  // Directly, never from an animation frame: a hidden page gets none.
})();
