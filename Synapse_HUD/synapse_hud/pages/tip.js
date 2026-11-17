/* The tooltip window's page (host.py TIP_DOCK): the host hands it a dock's model with view.tip (the key, and the
   key's and its dock's boxes in the dock's frame) and view.frame; it draws that key's tooltip with SynapseDraw.tip, as
   the dock would place it, shows it at the window's top left and reports where it is in the frame (drawn), so the host
   puts the window there. Its window is click-through and never takes focus: the page reads no input. */
(function () {
  "use strict";
  var hud = document.getElementById("hud"), waiting = [];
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
  window.synapseHud = {
    draw: function (p, n) {
      var m = p && p.full !== undefined ? p.full : p, f = m && m.view && m.view.frame;
      if (!f || !m.view.tip) return false;
      var s = hud.style;
      ["transform", "padding-left", "padding-top"].forEach(function (k) { s.removeProperty(k); });
      s.setProperty("box-sizing", "border-box");
      s.setProperty("width", f.width + "px"); s.setProperty("height", f.height + "px");  // The dock's frame.
      var box = SynapseDraw.tip(hud, m);
      if (!box) return true;
      // Shifted by whole device pixels, as the dock is (hud.js redraw), so its text is not drawn across two of them.
      var dpr = window.devicePixelRatio || 1, c = hud.getBoundingClientRect(), o = box.getBoundingClientRect();
      var x = Math.floor((o.left - c.left) * dpr + 1e-6) / dpr, y = Math.floor((o.top - c.top) * dpr + 1e-6) / dpr;
      s.setProperty("transform", "translate(" + (-x) + "px, " + (-y) + "px)");
      post({type: "drawn", node: m.view.tip.node, x: x, y: y, width: Math.ceil(o.right - c.left - x),
            height: Math.ceil(o.bottom - c.top - y), frame: f, seq: n || 0, ratio: dpr});
      return true;
    }
  };
  post({type: "ready"});  // Directly, never from an animation frame: a hidden page gets none.
})();
