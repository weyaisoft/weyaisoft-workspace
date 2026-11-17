/* The menu window's page (host.py MENU_DOCK): the host hands it the model of the dock whose menu is open, with
   view.menu (the menu's node), view.menu_at (the node's element's and its dock's boxes in the dock's frame, and the
   dock's title bar's bottom), the menu's state as the dock's page holds it (pick, confirm, armed, menu_motion) and
   view.frame. It draws that menu with SynapseDraw.menu where the dock would have, shows it at the window's top left
   and reports where it is in the frame (drawn), so the host puts the window there. What the owner does on it goes to the
   host: a mouse-down (down: the host binds his real press to it), a choice (choose: it acts as the owner only on his real
   press and release in this window, where this page got the click), and what only changes the menu (menu_state: open
   a picker, show a warning, arm a confirm line, shut it), which the host hands to the dock's page, the menu's owner.
   The menu's entries act as they did when the dock's page drew them (hud.js before docs/evidence/menu-window). */
(function () {
  "use strict";
  var hud = document.getElementById("hud"), waiting = [], model = null;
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
  function view() { return (model && model.view) || {}; }
  // Whether the menu's entry id is a confirmation line (a string confirm): it acts on a second click.
  function confirmLine(m, id) {
    var found = false;
    (m.sections || []).forEach(function (s) {
      s.entries.forEach(function (e) { if (e.id === id && typeof e.confirm === "string") found = true; });
    });
    return found;
  }
  // How a click came: pointer, with the mouse (not a key, not a script), and where (page px). The host acts as the owner
  // only on a click its raw mouse input saw as his real one there.
  function how(e, msg) { return Object.assign(msg, {pointer: e.isTrusted && e.detail > 0, x: e.clientX, y: e.clientY}); }
  function state(s) { post(Object.assign({type: "menu_state", node: view().menu}, s)); }
  hud.addEventListener("contextmenu", function (e) { e.preventDefault(); });  // A right-click on a menu opens nothing.
  hud.addEventListener("click", function (e) {
    var v = view(), node = v.menu, m = model && node && model.menus[node];
    if (!m) return;
    if (e.target.closest("[data-cancel]")) { state({close: true}); return; }  // Runs nothing.
    var entry = e.target.closest("[data-entry]");
    if (!entry || entry.dataset.type === "slider") return;  // A slider's range says what changed, on release (change).
    var id = entry.dataset.entry;
    if (!entry.dataset.confirmed && SynapseDraw.warningOf(m, id)) { state({confirm: id}); return; }  // Its warning first.
    if (entry.dataset.option === undefined && SynapseDraw.pickerOf(m, id)) { state({pick: id}); return; }  // Its list.
    if (v.armed !== id && confirmLine(m, id)) { state({armed: id}); return; }  // Its confirm words; a second click runs it.
    var chose = {type: "choose", node: node, entry: id};
    if (entry.dataset.option !== undefined) chose.option = entry.dataset.option;
    post(how(e, chose));
    state({close: true});
  });
  // A menu's slider (a dock's Opacity): the value shows as it moves; on release the page says the value, with where the
  // mouse button came up, so the host can match the owner's real press (bound to the mouse-down) and release. The menu
  // stays open.
  var up = null;
  document.addEventListener("pointerup", function (e) {
    up = {pointer: e.isTrusted && e.pointerType === "mouse", x: e.clientX, y: e.clientY, t: e.timeStamp};
  }, true);
  function release(e) {  // The mouse button's release that made this change, or none (a key moved the slider).
    var u = up; up = null;
    return u && e.isTrusted && e.timeStamp - u.t < 1000 ? {pointer: u.pointer, x: u.x, y: u.y} : {pointer: false};
  }
  function sliderOf(e) { return e.target.matches && e.target.matches("input[type=range]") ? e.target.closest("[data-entry]") : null; }
  hud.addEventListener("input", function (e) {
    var r = e.target, out = sliderOf(e) && r.parentNode.querySelector("output");
    if (out) out.textContent = Math.round(Number(r.value) * Number(r.dataset.scale || 1) * 100) / 100 + (r.dataset.unit || "");
  });
  hud.addEventListener("change", function (e) {
    var slider = sliderOf(e), node = view().menu;
    if (!slider || !node) return;
    post(Object.assign({type: "choose", node: node, entry: slider.dataset.entry, value: Number(e.target.value)}, release(e)));
  });
  // Every mouse-down: the host binds the owner's real press to it.
  document.addEventListener("pointerdown", function (e) {
    post({type: "down", button: e.button, pointer: e.isTrusted && e.pointerType === "mouse", x: e.clientX, y: e.clientY});
  }, true);
  window.synapseHud = {
    draw: function (p, n) {
      var m = p && p.full !== undefined ? p.full : p, f = m && m.view && m.view.frame;
      if (!f || !m.view.menu) return false;
      var was = hud.firstChild, kept = was && model && model.view.menu === m.view.menu ? was.scrollTop : 0;
      model = m;
      var s = hud.style;
      ["transform", "padding-left", "padding-top"].forEach(function (k) { s.removeProperty(k); });
      s.setProperty("box-sizing", "border-box");
      s.setProperty("width", f.width + "px"); s.setProperty("height", f.height + "px");  // The dock's frame.
      var box = SynapseDraw.menu(hud, m);
      if (!box) return true;
      if (kept) box.scrollTop = kept;  // A long menu drawn again (a line armed) keeps its scroll.
      // Shifted by whole device pixels, as the dock is (hud.js redraw), so its text is not drawn across two of them.
      var dpr = window.devicePixelRatio || 1, c = hud.getBoundingClientRect(), o = box.getBoundingClientRect();
      var x = Math.floor((o.left - c.left) * dpr + 1e-6) / dpr, y = Math.floor((o.top - c.top) * dpr + 1e-6) / dpr;
      s.setProperty("transform", "translate(" + (-x) + "px, " + (-y) + "px)");
      post({type: "drawn", node: m.view.menu, x: x, y: y, width: Math.ceil(o.right - c.left - x),
            height: Math.ceil(o.bottom - c.top - y), frame: f, seq: n || 0, ratio: dpr});
      return true;
    }
  };
  post({type: "ready"});  // Directly, never from an animation frame: a hidden page gets none.
})();
