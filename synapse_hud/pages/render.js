/* The render tool's page (ARC-0012, REQ-0015): draws one render job (window.JOB, from synapse_hud/core/renders.py) and
   leaves the result in window.RENDER = {done, width, height, scale, report} for capture.py to capture.

   - sheet: tiles of HUD drawings, each drawn by SynapseDraw.draw (draw.js, the live window's own drawing code) from a
     model of the records, captioned with its node, state and theme; then the layers asked for, from the page's own
     measurements and the job's data: ids, bounds (sizes, gaps, alignment guides), storyboard (arrows from tile to
     tile along a row), wiring, sources and problems (cut off, clipped, overlapping, leaving the tile, no icon, low
     contrast). Problems are always looked for and reported; they are drawn when the layer is on.
   - compare: two renders side by side with the areas that changed outlined on both.
   - saved: a saved render with its labels and its comments pinned to a spot or an element.

   Nothing is parsed as markup: text is set as text, images are data URLs, styles go through the CSSOM. Every colour and
   size comes from style.render as --r-* custom properties. */
(function () {
  "use strict";
  var job = window.JOB, st = job.style, o = st.options, words = o.words || {};
  var sheet = document.getElementById("sheet");
  var SVG = "http://www.w3.org/2000/svg";
  var VAR = /^--[a-z][a-z0-9-]{0,47}$/, IMAGE = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = String(text);
    return e;
  }
  function svg(tag, attrs) {
    var e = document.createElementNS(SVG, tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, String(attrs[k])); });
    return e;
  }
  function fill(text, map) {
    return Object.keys(map).reduce(function (t, k) { return t.split("{" + k + "}").join(String(map[k])); }, String(text || ""));
  }
  function setVars(target, map) {
    Object.keys(map || {}).forEach(function (k) { if (VAR.test(k)) target.style.setProperty(k, String(map[k])); });
  }
  function px(e, prop, v) { e.style.setProperty(prop, Math.round(v * 10) / 10 + "px"); }
  function place(e, x, y, w, h) {
    px(e, "left", x); px(e, "top", y);
    if (w !== undefined) px(e, "width", w);
    if (h !== undefined) px(e, "height", h);
    return e;
  }
  function when(iso) {
    try {
      return new Date(iso).toLocaleString("en-GB", {timeZone: o.time_zone || undefined, day: "numeric", month: "short",
                                                     year: "numeric", hour: "2-digit", minute: "2-digit"});
    } catch (e) { return iso; }
  }
  function head(title, note) {
    var h = el("header", "head");
    h.appendChild(el("h1", null, title));
    if (note) h.appendChild(el("p", null, note));
    sheet.appendChild(h);
    return h;
  }
  function rel(r, base) { return {left: r.left - base.left, top: r.top - base.top, right: r.right - base.left,
                                  bottom: r.bottom - base.top, width: r.width, height: r.height}; }
  function abs(r) { return [r.left + window.scrollX, r.top + window.scrollY, r.width, r.height].map(function (v) { return Math.round(v * 10) / 10; }); }
  function text(r) { return Math.round(r.width) + "×" + Math.round(r.height); }

  // ---- colours as the screen shows them (for contrast): computed colours painted in order on one pixel.

  var pxc = document.createElement("canvas"); pxc.width = pxc.height = 1;
  var pen = pxc.getContext("2d", {willReadFrequently: true});
  function paint(desk, layers) {
    pen.globalCompositeOperation = "copy"; pen.fillStyle = desk; pen.fillRect(0, 0, 1, 1);
    pen.globalCompositeOperation = "source-over";
    layers.forEach(function (c) { if (c) { pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); } });
    return Array.prototype.slice.call(pen.getImageData(0, 0, 1, 1).data, 0, 3);
  }
  function lum(c) {
    var l = c.map(function (v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
  }
  function ratio(a, b) { var x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  // The colours under e, from the stage down, each layer a list of the colours it may be at that spot: a flat colour,
  // or a gradient's colour stops (a theme's gradient header); a key's tint is laid over its fill. null when something
  // under e is a picture (url()), which colours cannot measure.
  function backs(e, stop) {
    var layers = [];
    for (var n = e; n && n.nodeType === 1 && n !== stop; n = n.parentElement) {
      var cs = getComputedStyle(n), key = n.classList.contains("key"), mine = [[cs.backgroundColor]];
      if (cs.backgroundImage !== "none" && !key) {
        var stops = cs.backgroundImage.match(/\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^()]*\)/g);
        if (/url\(/.test(cs.backgroundImage) || !stops) return null;
        mine.push(stops);
      }
      layers.unshift.apply(layers, mine.concat(key ? keyTint(n).map(function (c) { return [c]; }) : []));
    }
    return layers;
  }
  function picks(layers, fn) {  // fn(flat colours) for every pick of one colour per layer.
    (function go(i, picked) {
      if (i === layers.length) return fn(picked);
      layers[i].forEach(function (c) { go(i + 1, picked.concat([c])); });
    })(0, []);
  }
  // The worst contrast of e's colour over what lies under it, over each of the desk's colours (the desk is a gradient)
  // and each colour stop of a gradient under it.
  function worst(e, stage) {
    var fg = getComputedStyle(e).color, layers = backs(e, stage), cs = getComputedStyle(stage), low = Infinity;
    if (layers === null) return Infinity;
    var desk = stage.classList.contains("light") ? ["--r-desk-light-1", "--r-desk-light-2", "--r-desk-light-3"] : ["--r-desk-1", "--r-desk-2", "--r-desk-3"];
    desk.forEach(function (v) {
      var d = cs.getPropertyValue(v).trim();
      picks(layers, function (flat) { low = Math.min(low, ratio(paint(d, flat.concat([fg])), paint(d, flat))); });
    });
    return low;
  }
  function keyTint(k) {  // The key's tint over its fill, which the background colour alone leaves out.
    var probe = document.createElement("i"), out = [];
    probe.style.setProperty("position", "absolute");
    k.appendChild(probe);
    ["--k-tint"].concat(k.dataset.force === "hover" ? ["--b-hover-tint"] : k.dataset.force === "pressed" ? ["--b-pressed-tint"] : [])
      .forEach(function (v) { probe.style.setProperty("background-color", "var(" + v + ")"); out.push(getComputedStyle(probe).backgroundColor); });
    k.removeChild(probe);
    return out;
  }

  // ---- problems

  function overlap(a, b) { return a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1; }
  function owner(e) { var n = e.closest("[data-node]"); return n ? n.dataset.node : (e.closest("[data-menu-for]") || {dataset: {}}).dataset.menuFor || "frame"; }

  function problems(stage, models) {
    var out = [], seen = {}, sr = stage.getBoundingClientRect(), p = o.problems || {};
    function add(e, what) {
      var key = what + "|" + owner(e);
      if (seen[key]) return;
      seen[key] = true; out.push({el: e, what: what, node: owner(e)});
    }
    if (p.text) stage.querySelectorAll(p.text).forEach(function (e) {
      var cs = getComputedStyle(e);
      if (e.scrollWidth > e.clientWidth + 1 && cs.overflow !== "visible") add(e, "cut off: " + e.textContent.slice(0, 40));
      else if (e.textContent.trim() && cs.visibility !== "hidden") {
        var r = worst(e, stage);
        if (r < (p.text_contrast || 0)) add(e, "low contrast text " + r.toFixed(2) + ": " + e.textContent.slice(0, 30));
      }
    });
    stage.querySelectorAll("[data-node]").forEach(function (e) {
      var cs = getComputedStyle(e);
      if (cs.overflow !== "visible" && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)) add(e, "clipped: " + e.dataset.node);
    });
    var parts = Array.prototype.slice.call(stage.querySelectorAll(".hud-frame > .dock, .hud-frame > .menu, .hud-frame > .tip"));
    parts.forEach(function (a, i) {
      var r = a.getBoundingClientRect();
      if (r.left < sr.left - 1 || r.top < sr.top - 1 || r.right > sr.right + 1 || r.bottom > sr.bottom + 1) add(a, "leaves the tile: " + owner(a));
      for (var j = i + 1; j < parts.length; j++) {
        if (a.parentNode === parts[j].parentNode) continue;  // A menu or tooltip over its own dock is the point.
        if (overlap(r, parts[j].getBoundingClientRect())) add(a, "overlap: " + owner(a) + " / " + owner(parts[j]));
      }
    });
    stage.querySelectorAll(".row").forEach(function (row) {
      if (row.parentElement.classList.contains("layer")) return;  // Marks lie over each other on purpose.
      var kids = Array.prototype.filter.call(row.children, function (c) { return c.dataset && c.dataset.node; });
      kids.forEach(function (a, i) {
        for (var j = i + 1; j < kids.length; j++)
          if (overlap(a.getBoundingClientRect(), kids[j].getBoundingClientRect())) add(a, "overlap: " + a.dataset.node + " / " + kids[j].dataset.node);
      });
    });
    stage.querySelectorAll(".key").forEach(function (k) {
      if (k.querySelector(".letter")) { add(k, "no icon: " + k.dataset.node); return; }
      if (!k.querySelector(".ic")) return;
      var r = worst(k, stage);
      if (r < (p.icon_contrast || 0)) add(k, "low contrast icon " + r.toFixed(2) + ": " + k.dataset.node);
    });
    models.forEach(function (m) { (m.problems || []).forEach(function (t) { out.push({el: null, what: t, node: t.split(":")[0]}); }); });
    return out;
  }

  // ---- layers, drawn into the stage's layer in the stage's own coordinates

  function tag(layer, cls, label, x, y, align) {
    var t = el("span", "l-tag " + cls, label);
    layer.appendChild(t);
    var w = t.offsetWidth, h = t.offsetHeight;
    var left = align === "right" ? x - w : align === "centre" ? x - w / 2 : x;
    place(t, left, y);
    return {el: t, w: w, h: h};
  }
  function lead(layer, x, y1, y2) {
    var top = Math.min(y1, y2), l = el("i", "l-lead");
    place(l, x, top, 1, Math.abs(y2 - y1)); layer.appendChild(l);
  }
  function orientation(e) { var d = e.parentElement && e.parentElement.closest(".dock"); return d ? d.dataset.orientation : "row"; }
  // Each element's place among its drawn siblings, so labels alternate near and far and do not run into each other.
  function sibIndex(e) {
    var row = e.parentElement, i = 0;
    if (!row) return 0;
    for (var c = row.firstElementChild; c && c !== e; c = c.nextElementSibling) if (c.dataset && c.dataset.node) i++;
    return i;
  }

  // An id is shown against the element's own dock (the outermost drawn node holding it).
  function shortId(id, e) {
    var top = e;
    for (var n = e.parentElement; n; n = n.parentElement) if (n.dataset && n.dataset.node) top = n;
    var root = top.dataset.node;
    return id !== root && id.indexOf(root + ".") === 0 ? id.slice(root.length + 1) : id;
  }
  // A label kept inside a stage that cannot grow (a monitor).
  function clamp(t, stage) {
    if (!stage.classList.contains("monitor")) return;
    var x = parseFloat(t.el.style.left) || 0, y = parseFloat(t.el.style.top) || 0;
    place(t.el, Math.max(0, Math.min(x, stage.clientWidth - t.w)), Math.max(0, Math.min(y, stage.clientHeight - t.h)));
  }
  function layerIds(layer, stage, sr) {
    var gap = parseFloat(getComputedStyle(sheet).getPropertyValue("--r-leader")) || 0;
    stage.querySelectorAll("[data-node]").forEach(function (e) {
      var id = e.dataset.node, r = rel(e.getBoundingClientRect(), sr), short = shortId(id, e);
      var outer = !e.parentElement.closest("[data-node]");
      if (outer) { var t = tag(layer, "l-id", short, r.left, 0, "left"); place(t.el, r.left, r.top - gap - t.h); clamp(t, stage); return; }
      if (orientation(e) === "column") {
        var c = tag(layer, "l-id", short, 0, 0); place(c.el, r.right + gap, r.top + r.height / 2 - c.h / 2); clamp(c, stage); return;
      }
      var far = sibIndex(e) % 2 === 1, probe = tag(layer, "l-id", short, 0, 0), y = r.bottom + gap + (far ? probe.h + gap / 2 : 0);
      place(probe.el, r.left + r.width / 2 - probe.w / 2, y);
      clamp(probe, stage);
      lead(layer, r.left + r.width / 2, r.bottom, parseFloat(probe.el.style.top) || y);
    });
  }

  function layerBounds(layer, stage, sr) {
    var gap = parseFloat(getComputedStyle(sheet).getPropertyValue("--r-leader")) || 0;
    // Each row's most common size is said once, in the row's summary; an element shows its own size only when it
    // differs from that.
    stage.querySelectorAll(".row").forEach(function (row) {
      var count = {}, best = null;
      Array.prototype.forEach.call(row.children, function (c) {
        if (!(c.dataset && c.dataset.node)) return;
        var k = text(c.getBoundingClientRect()); count[k] = (count[k] || 0) + 1;
        if (!best || count[k] > count[best]) best = k;
      });
      row.dataset.size = best && count[best] > 1 ? best : "";
    });
    stage.querySelectorAll("[data-node]").forEach(function (e) {
      var r = rel(e.getBoundingClientRect(), sr), b = el("i", "l-box");
      place(b, r.left, r.top, r.width, r.height); layer.appendChild(b);
      var outer = !e.parentElement.closest("[data-node]");
      if (!outer && e.parentElement.dataset.size === text(r)) return;
      var t = tag(layer, "l-size", text(r), 0, 0);
      if (outer) { place(t.el, r.right - t.w, r.top - gap - t.h); clamp(t, stage); return; }
      if (orientation(e) === "column") { place(t.el, r.left - gap - t.w, r.top + r.height / 2 - t.h / 2); clamp(t, stage); return; }
      place(t.el, r.left + r.width / 2 - t.w / 2, r.top - gap - t.h);
      clamp(t, stage);
    });
    // Gaps between neighbours and the edges they line up on, per row of a dock.
    stage.querySelectorAll(".row").forEach(function (row) {
      if (row.parentElement.classList.contains("layer")) return;
      var kids = Array.prototype.filter.call(row.children, function (c) { return c.dataset && c.dataset.node; });
      if (kids.length < 2) return;
      var column = getComputedStyle(row).flexDirection === "column", gaps = [], rs = kids.map(function (k) { return rel(k.getBoundingClientRect(), sr); });
      for (var i = 1; i < rs.length; i++) {
        var a = rs[i - 1], b = rs[i], g = column ? b.top - a.bottom : b.left - a.right, tick = el("i", "l-tick");
        gaps.push(Math.round(g));
        if (column) place(tick, a.left + Math.min(a.width, b.width) / 2 - 1, a.bottom, 2, Math.max(1, g));
        else place(tick, a.right, a.top + a.height / 2 - 1, Math.max(1, g), 2);
        layer.appendChild(tick);
      }
      var uniq = gaps.filter(function (g, i) { return gaps.indexOf(g) === i; });
      var last = rs[rs.length - 1], dock = rel(row.closest(".dock").getBoundingClientRect(), sr);
      var label = (row.dataset.size ? row.dataset.size + " · " : "") + (words.gap || "gap") + " " + uniq.join(", ");
      if (column) clamp(tag(layer, "l-gap", label, dock.left, dock.bottom + gap), stage);
      else { var t = tag(layer, "l-gap", label, dock.right + gap, 0); place(t.el, dock.right + gap, last.top + last.height / 2 - t.h / 2); clamp(t, stage); }
      guides(layer, rs, column, stage);
    });
  }
  function guides(layer, rs, column, stage) {
    var w = stage.clientWidth, h = stage.clientHeight, lines = {};
    var keys = column ? ["left", "right"] : ["top", "bottom"];
    keys.forEach(function (k) {
      var counts = {};
      rs.forEach(function (r) { var v = Math.round(r[k]); counts[v] = (counts[v] || 0) + 1; });
      Object.keys(counts).forEach(function (v) { if (counts[v] > 1) lines[v] = true; });
    });
    Object.keys(lines).forEach(function (v) {
      var g = el("i", "l-guide " + (column ? "v" : "h"));
      if (column) place(g, +v, 0, 0, h); else place(g, 0, +v, w, 0);
      layer.appendChild(g);
    });
  }

  function arrow(s, cls, x1, y1, x2, y2, bend) {
    var mx = (x1 + x2) / 2, my = (y1 + y2) / 2 + (bend || 0);
    s.appendChild(svg("path", {"class": cls, d: "M" + x1 + " " + y1 + " Q" + mx + " " + my + " " + x2 + " " + y2}));
    var ang = Math.atan2(y2 - my, x2 - mx), hd = 8, sp = 0.45;
    s.appendChild(svg("polygon", {"class": cls + "-head", points: [x2, y2, x2 - hd * Math.cos(ang - sp), y2 - hd * Math.sin(ang - sp),
                                                                     x2 - hd * Math.cos(ang + sp), y2 - hd * Math.sin(ang + sp)].join(" ")}));
  }
  function layerWiring(layer, stage, sr, tile) {
    var s = svg("svg", {"class": "l-svg", width: stage.offsetWidth, height: stage.offsetHeight});
    function box(id) { var e = stage.querySelector('[data-node="' + CSS.escape(id) + '"]'); return e ? rel(e.getBoundingClientRect(), sr) : null; }
    (tile.wiring || []).forEach(function (w) {
      var a = box(w.from);
      if (!a) return;
      w.to.forEach(function (t) { var b = box(t); if (b) arrow(s, "wire", a.left + a.width / 2, a.bottom, b.left + b.width / 2, b.top, 40); });
      w.controls.forEach(function (c) { var b = box(c.control); if (b) arrow(s, "wire", b.left + b.width / 2, b.top, a.left + a.width / 2, a.bottom, -30); });
    });
    layer.appendChild(s);
  }

  function legend(tile, found, layers) {
    var box = el("div", "legend"), any = false;
    function section(title, rows) {
      if (!rows.length) return;
      any = true;
      box.appendChild(el("h2", null, title));
      var ul = el("ul");
      rows.forEach(function (r) { ul.appendChild(r); });
      box.appendChild(ul);
    }
    function row(parts) {
      var li = el("li");
      parts.forEach(function (p) { li.appendChild(typeof p === "string" ? document.createTextNode(p) : p); });
      return li;
    }
    if (layers.indexOf("problems") >= 0) section(words.problems || "Problems", found.map(function (f) {
      var li = row([f.what]); li.className = "bad"; return li;
    }));
    function short(id) { var r = tile.root; return id !== r && id.indexOf(r + ".") === 0 ? id.slice(r.length + 1) : id; }
    // Rows that say the same of several elements are one row naming them all.
    function grouped(items, key, idOf) {
      var order = [], by = {};
      items.forEach(function (it) { var k = key(it); if (!by[k]) { by[k] = {item: it, ids: []}; order.push(k); } by[k].ids.push(idOf(it)); });
      return order.map(function (k) { return by[k]; });
    }
    function names(ids) { return ids.length > 1 ? ids.map(short).join(", ") : ids[0]; }
    if (layers.indexOf("wiring") >= 0) section(words.wiring || "Wiring", grouped(tile.wiring || [], function (w) {
      return JSON.stringify([w.capability, w.to, w.controls, w.settings]);
    }, function (w) { return w.from; }).map(function (g) {
      var w = g.item, parts = [el("code", null, names(g.ids)), " → " + w.capability];
      if (w.to.length) parts.push(" → ", el("code", null, w.to.join(", ")));
      w.controls.forEach(function (c) { parts.push("; " + c.input + " ← ", el("code", null, c.control)); });
      w.settings.forEach(function (c) { parts.push("; " + c.input + " ← setting " + c.setting); });
      return row(parts);
    }));
    var src = Object.keys(tile.sources || {}).map(function (id) { return {id: id, s: tile.sources[id]}; });
    if (layers.indexOf("sources") >= 0) section(words.sources || "Sources", grouped(src, function (x) { return JSON.stringify(x.s); },
                                                                                   function (x) { return x.id; }).map(function (g) {
      var s = g.item.s, parts = [el("code", null, names(g.ids)), ": "];
      if (s.own.length) parts.push((words.own || "set here") + " " + s.own.join(", "));
      Object.keys(s.from).forEach(function (src, i) {
        if (s.own.length || i) parts.push("; ");
        parts.push("from ", el("code", null, src), " " + s.from[src].join(", "));
      });
      parts.push("; " + (words["default"] || "defaults") + ": " + s.defaults);
      return row(parts);
    }));
    return any ? box : null;
  }

  // ---- one tile

  function frameFor(stage, f) {
    var c = el("div");
    stage.appendChild(c);
    SynapseDraw.draw(c, f.model);
    // A menu or tooltip drawn over the dock may reach past it: the frame grows to hold it, so the tile does too.
    var over = c.querySelector(":scope > .menu, :scope > .tip");
    if (over) {
      var cr = c.getBoundingClientRect(), r = over.getBoundingClientRect();
      if (r.bottom > cr.bottom) px(c, "min-height", r.bottom - cr.top);
      if (r.right > cr.right) px(c, "min-width", r.right - cr.left);
    }
    return c;
  }
  function placeOnMonitor(stage, frames, tile) {
    var W = tile.monitor.width, H = tile.monitor.height;
    px(stage, "width", W); px(stage, "height", H);
    // As the window host places them (synapse_hud/host/place.py dock_rect): a dock beside another goes after it.
    var at = {}, order = frames.map(function (c, i) { return i; });
    order.sort(function (i, j) { return !!(tile.frames[i].place || {}).beside - !!(tile.frames[j].place || {}).beside; });
    order.forEach(function (i) {
      var c = frames[i], p = tile.frames[i].place || {}, dock = c.querySelector(":scope > .dock") || c, w = dock.offsetWidth, h = dock.offsetHeight;
      var a = p.anchor || "top_left", x = 0, y = 0, b = p.beside && at[p.beside.dock];
      if (b && p.beside.direction === "column") {  // Below that dock, above it when it is anchored at the bottom.
        x = /right/.test(b.a) ? b.x + b.w - w : /left/.test(b.a) ? b.x : b.x + (b.w - w) / 2;
        y = /^bottom/.test(b.a) ? b.y - (p.beside.gap || 0) - h : b.y + b.h + (p.beside.gap || 0);
      } else if (b) {
        x = /left/.test(a) ? b.x + b.w + (p.beside.gap || 0) : b.x - (p.beside.gap || 0) - w;
        y = /top/.test(a) ? b.y : /bottom/.test(a) ? b.y + b.h - h : b.y + (b.h - h) / 2;
      } else if (p.region) { x = p.region.x * W; y = p.region.y * H; }
      else {
        x = /left/.test(a) || a === "full" ? 0 : /right/.test(a) ? W - w : (W - w) / 2;
        y = /top/.test(a) || a === "full" ? 0 : /bottom/.test(a) ? H - h : (H - h) / 2;
        if (a === "left" || a === "right") y = (H - h) / 2;
        if (a === "top" || a === "bottom") x = (W - w) / 2;
      }
      x += p.offset_x || 0; y += p.offset_y || 0;
      at[tile.frames[i].model.root] = {x: x, y: y, w: w, h: h, a: p.anchor || "top_right"};
      place(c, x, y);
    });
  }

  function drawLayers(stage, tile, layers) {
    var old = stage.querySelector(":scope > .layer");
    if (old) stage.removeChild(old);
    var layer = el("div", "layer"), sr = stage.getBoundingClientRect();
    stage.appendChild(layer);
    if (layers.indexOf("bounds") >= 0) layerBounds(layer, stage, sr);
    if (layers.indexOf("ids") >= 0) layerIds(layer, stage, sr);
    if (layers.indexOf("wiring") >= 0) layerWiring(layer, stage, sr, tile);
    return layer;
  }
  function drawProblems(layer, stage, found) {
    var sr = stage.getBoundingClientRect();
    found.forEach(function (f) {
      if (!f.el) return;
      var r = rel(f.el.getBoundingClientRect(), sr), b = el("i", "l-box bad");
      place(b, r.left - 2, r.top - 2, r.width + 4, r.height + 4); layer.appendChild(b);
      var t = tag(layer, "l-bad", f.what.split(":")[0], 0, 0); place(t.el, r.left - 2, r.top - 2 - t.h);
    });
  }
  // The layers' labels may reach past the stage: the stage grows by what they need and the layers are drawn again.
  function makeRoom(stage, layer) {
    if (stage.classList.contains("monitor")) return;
    var sr = stage.getBoundingClientRect(), need = {left: 0, top: 0, right: 0, bottom: 0};
    layer.querySelectorAll(".l-tag").forEach(function (t) {
      var r = t.getBoundingClientRect();
      need.left = Math.max(need.left, sr.left - r.left); need.top = Math.max(need.top, sr.top - r.top);
      need.right = Math.max(need.right, r.right - sr.right); need.bottom = Math.max(need.bottom, r.bottom - sr.bottom);
    });
    var pad = parseFloat(getComputedStyle(stage).paddingLeft) || 0;
    var cs = getComputedStyle(stage);
    ["left", "top", "right", "bottom"].forEach(function (k) {
      if (need[k] > 0) px(stage, "padding-" + k, (parseFloat(cs.getPropertyValue("padding-" + k)) || pad) + need[k] + pad / 2);
    });
  }

  function tileOf(grid, tile, i, s) {
    var fig = el("figure", "tile"), cap = el("figcaption", "cap"), c = tile.caption;
    fig.dataset.tile = i;
    cap.appendChild(el("b", null, c.node));
    cap.appendChild(el("span", null, [fill((o.caption || {}).state || "{state}", c), fill((o.caption || {}).theme || "{theme}", c)].join(" · ")));
    fig.appendChild(cap);
    var stage = el("div", "stage" + (tile.light ? " light" : "") + (tile.monitor ? " monitor" : ""));
    fig.appendChild(stage);
    grid.appendChild(fig);
    var frames = tile.frames.map(function (f) { return frameFor(stage, f); });
    if (tile.monitor) placeOnMonitor(stage, frames, tile);
    var models = tile.frames.map(function (f) { return f.model; });
    var found = problems(stage, models);
    var layer = drawLayers(stage, tile, s.layers);
    if (s.layers.indexOf("problems") >= 0) drawProblems(layer, stage, found);
    makeRoom(stage, layer);
    found = problems(stage, models);  // Again in the stage's final size.
    layer = drawLayers(stage, tile, s.layers);
    if (s.layers.indexOf("problems") >= 0) drawProblems(layer, stage, found);
    var lg = legend(tile, found, s.layers);
    if (lg) fig.appendChild(lg);
    return {fig: fig, stage: stage, found: found};
  }

  function drawSheet() {
    var s = job.sheet;
    head(job.title, job.note);
    var grid = el("div", "grid" + (s.storyboard ? " story" : ""));
    grid.style.setProperty("grid-template-columns", "repeat(" + Math.max(1, s.columns | 0) + ", max-content)");
    sheet.appendChild(grid);
    var built = s.tiles.map(function (t, i) { return tileOf(grid, t, i, s); });
    if (s.storyboard) storyboard(built, s.columns);
    var report = {tiles: [], problems: []};
    built.forEach(function (b, i) {
      var c = s.tiles[i].caption, nodes = {};
      b.stage.querySelectorAll("[data-node]").forEach(function (e) { if (!nodes[e.dataset.node]) nodes[e.dataset.node] = abs(e.getBoundingClientRect()); });
      var list = b.found.map(function (f) { return f.what; });
      report.tiles.push({caption: c, box: abs(b.fig.getBoundingClientRect()), nodes: nodes, problems: list});
      list.forEach(function (p) { report.problems.push("tile " + i + " (" + c.node + " · " + c.state + " · " + c.theme + "): " + p); });
    });
    return report;
  }
  function storyboard(built, columns) {
    var over = svg("svg", {"class": "l-svg", width: sheet.scrollWidth, height: sheet.scrollHeight}), base = sheet.getBoundingClientRect();
    for (var i = 1; i < built.length; i++) {
      if (i % columns === 0) continue;  // Each row is one interaction, read left to right.
      var a = rel(built[i - 1].stage.getBoundingClientRect(), base), b = rel(built[i].stage.getBoundingClientRect(), base);
      var y = Math.min(a.top + a.height / 2, b.top + b.height / 2), gap = (b.left - a.right) / 4;
      arrow(over, "story", a.right + gap, y, b.left - gap, y, 0);
    }
    sheet.appendChild(over);
  }

  // ---- before and after

  function load(src) {
    return new Promise(function (ok, bad) {
      if (!IMAGE.test(src)) { bad(new Error("not a PNG data URL")); return; }
      var img = new Image(); img.onload = function () { ok(img); }; img.onerror = function () { bad(new Error("the image did not load")); };
      img.src = src;
    });
  }
  function pixels(img, w, h) {
    var c = document.createElement("canvas"); c.width = w; c.height = h;
    var g = c.getContext("2d", {willReadFrequently: true}); g.drawImage(img, 0, 0);
    return g.getImageData(0, 0, w, h).data;
  }
  // Changed areas: cells of options.diff.cell pixels where any channel differs by more than threshold (or only one
  // image reaches), joined with neighbours up to join cells apart, as boxes padded by pad pixels.
  function changes(a, b) {
    var d = o.diff || {}, cell = d.cell || 6, thr = d.threshold || 0, join = d.join || 0, pad = d.pad || 0;
    var W = Math.max(a.naturalWidth, b.naturalWidth), H = Math.max(a.naturalHeight, b.naturalHeight);
    var pa = pixels(a, W, H), pb = pixels(b, W, H), cw = Math.ceil(W / cell), ch = Math.ceil(H / cell), hit = new Uint8Array(cw * ch);
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
      var k = (y * W + x) * 4, inA = x < a.naturalWidth && y < a.naturalHeight, inB = x < b.naturalWidth && y < b.naturalHeight;
      if (inA !== inB || Math.abs(pa[k] - pb[k]) > thr || Math.abs(pa[k + 1] - pb[k + 1]) > thr || Math.abs(pa[k + 2] - pb[k + 2]) > thr)
        hit[Math.floor(y / cell) * cw + Math.floor(x / cell)] = 1;
    }
    var seen = new Uint8Array(cw * ch), boxes = [];
    for (var i = 0; i < hit.length; i++) {
      if (!hit[i] || seen[i]) continue;
      var stack = [i], x0 = cw, y0 = ch, x1 = 0, y1 = 0; seen[i] = 1;
      while (stack.length) {
        var n = stack.pop(), cx = n % cw, cy = (n - cx) / cw;
        x0 = Math.min(x0, cx); y0 = Math.min(y0, cy); x1 = Math.max(x1, cx); y1 = Math.max(y1, cy);
        for (var dy = -join - 1; dy <= join + 1; dy++) for (var dx = -join - 1; dx <= join + 1; dx++) {
          var nx = cx + dx, ny = cy + dy, m = ny * cw + nx;
          if (nx >= 0 && ny >= 0 && nx < cw && ny < ch && hit[m] && !seen[m]) { seen[m] = 1; stack.push(m); }
        }
      }
      var bx = Math.max(0, x0 * cell - pad), by = Math.max(0, y0 * cell - pad);
      boxes.push([bx, by, Math.min(W, (x1 + 1) * cell + pad) - bx, Math.min(H, (y1 + 1) * cell + pad) - by]);
    }
    return boxes;
  }
  function shot(holder, img, caption, at, boxes, scale) {
    var f = el("figure", "shot"), c = el("figcaption", "cap"), pic = el("div", "pic");
    f.style.setProperty("margin", "0");
    c.appendChild(el("b", null, caption)); c.appendChild(el("span", null, when(at)));
    f.appendChild(c);
    img.alt = caption; px(img, "width", img.naturalWidth / scale); px(img, "height", img.naturalHeight / scale);
    pic.appendChild(img);
    boxes.forEach(function (bx) { var r = el("i", "change"); place(r, bx[0] / scale, bx[1] / scale, bx[2] / scale, bx[3] / scale); pic.appendChild(r); });
    f.appendChild(pic); holder.appendChild(f);
  }
  function drawCompare() {
    var cmp = job.compare, scale = job.scale || 1;
    return Promise.all([load(cmp.before.src), load(cmp.after.src)]).then(function (imgs) {
      var boxes = changes(imgs[0], imgs[1]);
      head(job.title, boxes.length ? fill(words.changes || "{n}", {n: boxes.length}) : words.no_changes);
      var pair = el("div", "pair");
      sheet.appendChild(pair);
      shot(pair, imgs[0], cmp.before.caption, cmp.before.at, boxes, scale);
      shot(pair, imgs[1], cmp.after.caption, cmp.after.at, boxes, scale);
      return {changes: boxes};
    });
  }

  // ---- a saved render with its labels and comments

  function drawSaved() {
    var sv = job.saved;
    return load(sv.src).then(function (img) {
      var h = head(job.title, sv.id + " · " + fill(words.made || "{by}, {at}", {by: sv.by, at: when(sv.at)}));
      var chips = el("div", "chips");
      sv.labels.forEach(function (l) { chips.appendChild(el("span", "chip", l)); });
      if (sv.labels.length) h.appendChild(chips);
      var body = el("div", "saved"), pic = el("div", "pic"), wrap = el("figure", "shot");
      wrap.style.setProperty("margin", "0");
      img.alt = job.title; px(img, "width", img.naturalWidth); px(img, "height", img.naturalHeight);
      pic.appendChild(img); wrap.appendChild(pic); body.appendChild(wrap);
      var side = el("aside", "side"), list = el("ol");
      side.appendChild(el("h2", null, words.comments || "Comments"));
      sv.comments.forEach(function (c) {
        var x = null, y = null;
        if (c.pin && c.pin.box) {
          var b = c.pin.box, ring = el("i", "pinned"); place(ring, b[0] - 3, b[1] - 3, b[2] + 6, b[3] + 6); pic.appendChild(ring);
          x = b[0] + b[2]; y = b[1];
        } else if (c.pin) { x = c.pin.x; y = c.pin.y; }
        if (x !== null) { var p = el("span", "pin", c.n); place(p, x, y); pic.appendChild(p); }
        var li = el("li"), txt = el("div");
        li.appendChild(el("span", "pin", c.n));
        txt.appendChild(el("p", null, c.text));
        txt.appendChild(el("small", null, (c.node ? c.node + " · " : "") + fill(words.made || "{by}, {at}", {by: c.by, at: when(c.at)})));
        li.appendChild(txt); list.appendChild(li);
      });
      side.appendChild(list); body.appendChild(side); sheet.appendChild(body);
      return {};
    });
  }

  function finish(report) {
    var r = sheet.getBoundingClientRect();
    window.RENDER = {done: true, width: Math.ceil(Math.max(r.width, sheet.scrollWidth)),
                     height: Math.ceil(Math.max(r.height, sheet.scrollHeight)), scale: job.scale || 1, report: report};
  }
  function fail(e) { window.RENDER = {done: true, error: String(e && e.message || e)}; }

  setVars(document.documentElement, st.vars);
  try {
    if (job.mode === "sheet") finish(drawSheet());
    else if (job.mode === "compare") drawCompare().then(finish, fail);
    else if (job.mode === "saved") drawSaved().then(finish, fail);
    else fail("unknown render mode");
  } catch (e) { fail(e); }
})();
