// The TV's camera panel (Synapse_Overlay camera/page/panel.js). Asks /camera/state every 2 s with its serial and token;
// sets the picture's stream only when its address changes (the pick or the mode changed), so it never reconnects for
// nothing; the x posts overlay_close to /screen/act, which removes the panel. The x is hidden until the state's close
// says this screen has a touch screen and is not a TV: a TV remote cannot reach a panel. Words are the state's (the
// screen list's page words); text through textContent only.
(function () {
  "use strict";
  var Q = new URLSearchParams(location.search), SERIAL = Q.get("s") || "", TOKEN = Q.get("t") || "";
  var TOKENVAR = /^--t-[a-z0-9-]{1,40}$/, words = {};
  var cam = document.getElementById("cam"), msg = document.getElementById("msg"), nm = document.getElementById("name");
  var close = document.getElementById("close"), src = null;

  function style(s) {
    var r = document.documentElement.style;
    Object.keys(s || {}).forEach(function (k) {
      var v = s[k];
      if (TOKENVAR.test(k) && typeof v === "string" && v.length < 400 && !/[;{}<>]/.test(v)) r.setProperty(k, v);
    });
  }
  function got(c) {
    words = c.words || {};
    style(c.style);
    close.hidden = c.close !== true;  // The PC's word, not the browser's.
    close.setAttribute("aria-label", words.panel_close || "");
    nm.textContent = c.name || words.tab_camera || "";
    cam.alt = words.live_camera || "";
    msg.textContent = c.state === "running" && c.src ? "" : c.text;
    if (c.src !== src) {
      src = c.src;
      if (src) cam.src = src; else cam.removeAttribute("src");
    }
  }
  function poll() {
    fetch("/camera/state?s=" + encodeURIComponent(SERIAL) + "&t=" + encodeURIComponent(TOKEN), {cache: "no-store"})
      .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
      .then(got, function () { msg.textContent = words.disconnected || "…"; });
  }
  close.addEventListener("click", function () {
    cam.removeAttribute("src");
    fetch("/screen/act", {method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({s: SERIAL, t: TOKEN, action: "overlay_close", panel: "camera"})});
  });
  cam.addEventListener("error", function () { if (src) setTimeout(function () { if (src) cam.src = src; }, 2000); });
  poll();
  setInterval(poll, 2000);
})();
