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
  // The menu's entry named id, as drawn.
  function entryOf(m, id) {
    var found = null;
    (m.sections || []).forEach(function (s) { s.entries.forEach(function (e) { if (e.id === id) found = e; }); });
    return found;
  }
  hud.addEventListener("click", function (e) {
    var v = view(), node = v.menu, m = model && node && model.menus[node];
    if (!m) return;
    if (e.target.closest("[data-cancel]")) { state({close: true}); return; }  // Runs nothing.
    var entry = e.target.closest("[data-entry]");
    if (!entry || entry.dataset.type === "slider") return;  // A slider's range says what changed, on release (change).
    var id = entry.dataset.entry;
    var chose = {type: "choose", node: node, entry: id};
    if (entry.dataset.type === "opens") {  // Rename's line: the owner's own click opens its field (host.py open_field).
      post(how(e, {type: "field_open", node: node, entry: id}));
      return;
    }
    if (entry.dataset.type === "field") {  // A field acts by its check icon, with the text typed.
      if (!e.target.closest("[data-save]")) return;
      var input = entry.querySelector("input");
      chose.value = input ? input.value : "";
      post(how(e, chose));
      state({close: true});
      return;
    }
    // One of a choice's radio options (Behaviour, Layout): chosen with that option, and the menu stays open with the
    // new one marked once the host has it; the one already marked does nothing (Synapse_Overlay panel.html choiceLine).
    if (entry.dataset.type === "choice") {
      var opt = e.target.closest("[data-option]");
      if (!opt || !entry.contains(opt) || opt.getAttribute("aria-checked") === "true") return;
      chose.option = opt.dataset.option;
      post(how(e, chose));
      return;
    }
    if (!entry.dataset.confirmed && SynapseDraw.warningOf(m, id)) { state({confirm: id}); return; }  // Its warning first.
    if (entry.dataset.option === undefined && SynapseDraw.pickerOf(m, id)) { state({pick: id}); return; }  // Its list.
    if (v.armed !== id && confirmLine(m, id)) { state({armed: id}); return; }  // Its confirm words; a second click runs it.
    if (entry.dataset.option !== undefined) chose.option = entry.dataset.option;
    post(how(e, chose));
    if (!(entryOf(m, id) || {}).keeps_open) state({close: true});  // Fill stays open, so its note line shows.
  });
  // Text fields (Rename, Add an app's search): the host lets this window take the keyboard only while the pointer is
  // over one and decides whether a page focus is real, as a dock's window does (hud.js). What is typed is kept here
  // across draws (typed: field id -> text; the search's text filters the app list, view.query), and starts afresh
  // when another menu or list opens.
  var FIELD = "input[type=text]", hovered = null, before = "", typed = {}, typedFor = null, last = null;
  document.addEventListener("pointerover", function (e) {
    var f = e.target.closest(FIELD);
    if (f && f !== hovered) { hovered = f; post({type: "field", on: true}); }
  });
  document.addEventListener("pointerout", function (e) {
    if (hovered && !(e.relatedTarget && hovered.contains(e.relatedTarget))) { hovered = null; post({type: "field", on: false}); }
  });
  document.addEventListener("focusin", function (e) {
    if (!(e.target.matches && e.target.matches(FIELD))) return;
    before = e.target.value; post({type: "focus"});
    // Each focus is a new edit: after Escape (or leaving it unchanged) Rename commits again; the host still takes one
    // commit per opening.
    if (e.target.dataset && e.target.dataset.commit === "keys") delete e.target.dataset.done;
  });
  // Rename alone (key_commit, data-commit keys) commits its text on Enter, Tab or leaving it, once, if changed; the
  // host takes it only for the field the owner's click opened (the owner, 19 November 2026: Rename alone commits on Enter,
  // Tab or blur). Escape puts the old text back and commits nothing. Every other field saves nothing by a key.
  function keyCommit(f, close) {
    if (!f.dataset || f.dataset.commit !== "keys" || f.dataset.done) return;
    f.dataset.done = "yes";
    var entry = f.closest("[data-entry]"), node = view().menu;
    if (!entry || !node || f.value.trim() === String(f.dataset.was || "").trim()) return;
    post({type: "choose", node: node, entry: entry.dataset.entry, value: f.value, key: true});
    if (close) state({close: true});
  }
  document.addEventListener("focusout", function (e) {
    if (!(e.target.matches && e.target.matches(FIELD))) return;
    keyCommit(e.target, false);
    post({type: "blur"});
  });
  document.addEventListener("keydown", function (e) {
    if (!(e.target.matches && e.target.matches(FIELD))) return;
    if (e.key === "Escape") {  // Puts back the text it had when it took focus.
      e.target.value = before; e.preventDefault(); note(e.target);
      if (e.target.dataset) e.target.dataset.done = "yes";  // Nothing to commit.
      e.target.blur();
    } else if (e.key === "Enter" || e.key === "Tab") {  // Done: Rename commits it; any other field saves nothing.
      e.preventDefault(); keyCommit(e.target, true); e.target.blur();
    }
  });
  function note(f) {  // Keep what a field holds; the search's text filters the list at once.
    if (!f.dataset.fid) return;
    typed[f.dataset.fid] = f.value;
    if (f.dataset.search !== undefined && last) window.synapseHud.draw(last.p, last.n);
  }
  hud.addEventListener("input", function (e) { if (e.target.matches && e.target.matches(FIELD)) note(e.target); });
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
      last = {p: p, n: n};
      var key = m.view.menu + " " + (m.view.pick || "");
      if (key !== typedFor) { typed = {}; typedFor = key; }  // Another menu or list: nothing typed yet.
      var search = Object.keys(typed).filter(function (k) { return k.indexOf("search:") === 0; })[0];
      m = Object.assign({}, m, {view: Object.assign({}, m.view, {query: search ? typed[search] : ""})});
      var active = document.activeElement, at = active && active.dataset && active.dataset.fid ?
        {fid: active.dataset.fid, start: active.selectionStart, end: active.selectionEnd} : null;
      model = m;
      var s = hud.style;
      ["transform", "padding-left", "padding-top"].forEach(function (k) { s.removeProperty(k); });
      s.setProperty("box-sizing", "border-box");
      s.setProperty("width", f.width + "px"); s.setProperty("height", f.height + "px");  // The dock's frame.
      var box = SynapseDraw.menu(hud, m);
      if (!box) return true;
      if (kept) box.scrollTop = kept;  // A long menu drawn again (a line armed) keeps its scroll.
      Array.prototype.forEach.call(box.querySelectorAll("input[data-fid]"), function (i) {
        if (Object.prototype.hasOwnProperty.call(typed, i.dataset.fid) && i.value !== typed[i.dataset.fid]) i.value = typed[i.dataset.fid];
        if (at && i.dataset.fid === at.fid && document.activeElement !== i) {  // Drawn again while typing in it.
          i.focus();
          try { i.setSelectionRange(at.start, at.end); } catch (err) { /* a field with no caret */ }
        }
      });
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
