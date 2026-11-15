/* The render sheet (test harness only): lays out the frames of one sheet from window.SHEETS on a desk and draws each
   with SynapseDraw.draw, the HUD's own drawing code, then looks for problems: cut-off text, frames or overlays that
   overlap or leave the sheet, icons that fell back to a letter, and icons with too little contrast. */
(function () {
  "use strict";
  var sheet = document.getElementById("sheet");
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }

  function show(i) {
    var s = window.SHEETS[i];
    sheet.replaceChildren();
    sheet.className = "sheet" + (s.light ? " light" : "");
    var head = el("header", "head"); head.appendChild(el("h1", null, s.title)); head.appendChild(el("p", null, s.note));
    sheet.appendChild(head);
    var holder = sheet;
    if (s.layout === "grid") {
      holder = el("div", "grid " + s.id.split("-")[0]); holder.style.gridTemplateColumns = "repeat(" + s.columns + ", minmax(0, 1fr))";
      sheet.appendChild(holder);
    }
    s.frames.forEach(function (f) {
      if (f.anchor === "app") { var w = el("div", "appwin"); for (var k = 0; k < 4; k++) w.appendChild(el("i")); sheet.appendChild(w); }
      var fig = el("figure", "fig " + (f.anchor || "")), cap = el("div", "cap");
      cap.appendChild(el("b", null, f.caption)); if (f.note) cap.appendChild(el("span", null, f.note));
      fig.appendChild(cap);
      if (f.span) fig.style.gridColumn = "span " + f.span;
      if (f.tall) fig.classList.add("tall");
      ["left", "right", "top", "bottom"].forEach(function (p) { if (typeof f[p] === "number") fig.style[p] = f[p] + "px"; });
      var row = el("div", "pair"), box = el("div", "box");
      if (f.extra) { var b2 = el("div", "box"); row.appendChild(b2); }
      row.appendChild(box); fig.appendChild(row); holder.appendChild(fig);
      if (f.extra) SynapseDraw.draw(b2, f.extra);
      SynapseDraw.draw(box, f.model);
    });
    return {problems: problems(s), frames: Array.prototype.map.call(sheet.querySelectorAll(".fig"), function (f) {
      var r = f.getBoundingClientRect(); return [Math.floor(r.left), Math.floor(r.top), Math.ceil(r.right), Math.ceil(r.bottom)];
    })};
  }

  function rgb(str) {
    var m = String(str).match(/[\d.]+/g); return m ? m.slice(0, 3).map(Number) : null;
  }
  function hex(h) { var v = parseInt(h.slice(1), 16); return [v >> 16, (v >> 8) & 255, v & 255]; }
  function lum(c) {
    var l = c.map(function (v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
  }
  function ratio(a, b) { var x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  function overlap(a, b) { return a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1; }

  function problems(s) {
    var out = [], bounds = sheet.getBoundingClientRect();
    var cut = ".lb, .ttl, .c-control .lab, .mk-label, .mk-tag, .opts span, .hud-frame kbd, .tip .tl span, .c-heading span, .cap b, .cap span";
    sheet.querySelectorAll(cut).forEach(function (e) {
      if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== "visible") out.push("cut off: " + e.textContent.slice(0, 40));
    });
    var parts = Array.prototype.slice.call(sheet.querySelectorAll(".hud-frame > .dock, .hud-frame > .menu, .hud-frame > .tip, .cap"));
    parts.forEach(function (p, i) {
      var r = p.getBoundingClientRect();
      if (r.left < bounds.left || r.top < bounds.top || r.right > bounds.right || r.bottom > bounds.bottom) out.push("leaves the sheet: " + (p.dataset.node || p.className));
      for (var j = i + 1; j < parts.length; j++) {
        var q = parts[j];
        if (p.parentNode === q.parentNode) continue;  // A menu or tooltip over its own dock is the point.
        if (overlap(r, q.getBoundingClientRect())) out.push("overlap: " + (p.dataset.node || p.className) + " / " + (q.dataset.node || q.className));
      }
    });
    sheet.querySelectorAll(".key").forEach(function (k) {
      var box = k.closest(".hud-frame"), paper = box.style.getPropertyValue("--t-paper").trim();
      if (k.querySelector(".letter")) out.push("letter fallback: " + k.dataset.node);
      var c = rgb(getComputedStyle(k).color);
      if (c && /^#[0-9a-f]{6}$/i.test(paper) && ratio(c, hex(paper)) < 3) out.push("low contrast icon: " + k.dataset.node + " in " + box.dataset.theme + " (" + ratio(c, hex(paper)).toFixed(2) + ")");
    });
    return out;
  }

  window.showSheet = show;
  window.sheetCount = function () { return window.SHEETS.length; };
})();
