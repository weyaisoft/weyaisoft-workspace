
/* VM-only probe (never committed): each pointer/mouse event and each change of #hud's transform, with the window's
   screen position, to the host log through the chimed message. */
(function () {
  function p(s) {
    var a = window.pywebview && window.pywebview.api;
    if (a && a.page_message) a.page_message({type: "chimed", n: s, ok: false});
  }
  function at() { return " win=" + window.screenX + "," + window.screenY + " " + window.innerWidth + "x" + window.innerHeight; }
  ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "pointercancel", "lostpointercapture", "pointerover",
   "pointerout", "pointerleave", "pointerenter", "mouseleave"].forEach(function (t) {
    document.addEventListener(t, function (e) {
      var k = e.target && e.target.closest ? e.target.closest("[data-node]") : null;
      p("PROBE " + t + " t=" + Math.round(e.timeStamp) + " tgt=" + (e.target.className || e.target.nodeName) +
        " node=" + (k ? k.dataset.node : "-") + " c=" + e.clientX + "," + e.clientY + " s=" + e.screenX + "," +
        e.screenY + " btns=" + e.buttons + at());
    }, true);
  });
  var hud = document.getElementById("hud"), last = null;
  new MutationObserver(function () {
    var tr = hud.style.transform, tip = !!hud.querySelector(".tip");
    var now = tr + " tip=" + tip;
    if (now !== last) { last = now; p("PROBE draw t=" + Math.round(performance.now()) + " " + now + at()); }
  }).observe(hud, {attributes: true, childList: true, subtree: true});
})();
