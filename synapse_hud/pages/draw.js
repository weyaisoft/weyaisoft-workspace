/* The drawing engine (ARC-0010): one drawing path for the live HUD window (hud.html) and the render tool.
   SynapseDraw.draw(container, model) draws a model from synapse_hud/core/drawing.py into container: the theme tokens
   and style values as custom properties on the container, then the root node with the render function its kind
   names, then the open menu or tooltip the view asks for.

   Nothing is ever parsed as markup: text is set as text, icons are built element by element from the checked SVG tree
   the model carries (allowed shapes and attributes only, checked here again), images are data URLs only, and custom
   properties are set through the CSSOM. The page code keeps no records of its own: every label, icon, look and size
   comes from the model. */
(function () {
  "use strict";
  var SVG = "http://www.w3.org/2000/svg";
  var SVG_TAGS = ["svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon"];
  var SVG_ATTRS = ["viewBox", "d", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "width", "height",
                   "points", "transform", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin",
                   "opacity", "fill-rule", "clip-rule", "fill-opacity", "stroke-opacity", "stroke-dasharray"];
  var VAR = /^--[a-z][a-z0-9-]{0,47}$/;
  var IMAGE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
  var FLAG = /^[a-z]{1,16}$/, FLAG_VALUE = /^[a-z0-9_]{1,32}$/;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = String(text);
    return e;
  }
  function vars(target, map) {
    Object.keys(map || {}).forEach(function (k) { if (VAR.test(k)) target.style.setProperty(k, String(map[k])); });
  }
  function svgNode(t) {
    if (!t || SVG_TAGS.indexOf(t.tag) < 0) return null;
    var e = document.createElementNS(SVG, t.tag);
    Object.keys(t.attrs || {}).forEach(function (k) {
      var v = String(t.attrs[k]);
      if (SVG_ATTRS.indexOf(k) >= 0 && !/url|script|:/i.test(v)) e.setAttribute(k, v);
    });
    (t.children || []).forEach(function (c) { var n = svgNode(c); if (n) e.appendChild(n); });
    return e;
  }
  // An icon from the model's assets, or null when it is missing or not drawable.
  function icon(ctx, id) {
    var a = id ? ctx.model.assets[id] : null;
    if (!a) return null;
    if (a.svg) {
      var s = svgNode(a.svg);
      if (!s) return null;
      s.setAttribute("class", "i"); s.setAttribute("aria-hidden", "true");
      if (!s.getAttribute("viewBox")) s.setAttribute("viewBox", "0 0 24 24");
      return s;
    }
    if (a.image && IMAGE.test(a.image)) { var img = el("img", "i"); img.alt = ""; img.src = a.image; return img; }
    return null;
  }
  function icSpan(ctx, id) { var sp = el("span", "ic"), s = icon(ctx, id); if (s) sp.appendChild(s); return sp; }
  function style(ctx, kind) { return ctx.model.styles[kind] || {looks: {}, options: {}}; }
  // Puts a node in one of its kind's looks: the look's custom properties, its switches as look-* classes.
  function look(ctx, e, kind, name) {
    var st = style(ctx, kind), fb = st.options.fallback_look;
    var pick = st.looks[name] ? name : fb && st.looks[fb] ? fb : null;
    if (!pick) return null;
    var lk = st.looks[pick];
    vars(e, lk.vars);
    (lk.flags || []).forEach(function (f) { e.classList.add("look-" + f); });
    e.dataset.look = pick;
    return lk;
  }
  function fill(text, value) { return String(text).split("{value}").join(value === undefined || value === null ? "" : String(value)); }

  // ---- docks

  function dock(ctx, n) {
    var s = n.settings, d = el("section", "dock"), st = style(ctx, "dock"), o = st.options;
    var frame = s.frame || {}, edit = !!ctx.view.edit;
    d.dataset.orientation = s.orientation || "row";
    if (frame.locked) d.classList.add("locked");
    d.setAttribute("aria-label", String(o.aria_label || "{label}").split("{label}").join(n.fields.title || n.label));
    if (typeof frame.opacity === "number") d.style.setProperty("--d-frame", String(frame.opacity));
    look(ctx, d, "dock", edit ? "edit" : "normal");
    var kids = n.children.map(function (id) { return ctx.model.nodes[id]; });
    var layer = kids.length > 0 && kids.every(function (k) { return (o.layer_kinds || []).indexOf(k.kind) >= 0; });
    if (layer) d.classList.add("layer");
    var bar = s.title_bar === "always" || (s.title_bar === "edit_mode" && edit);
    if (bar) {
      var tb = el("div", "tbar");
      tb.appendChild(el("span", "ttl", n.fields.title || n.label));
      var grp = el("span", "grp");
      (o.title_bar || []).forEach(function (c) {
        if (c.when && !at(s, c.when)) return;  // Shown only while the dock's setting says so (the control dock's x).
        var on = c.setting ? !!at(s, c.setting) : false;
        var label = (on && c.label_on ? c.label_on : c.label).split("{label}").join(n.label);
        var b = el("button", "ib"); b.type = "button"; b.title = label; b.setAttribute("aria-label", label);
        b.dataset.control = c.id;
        var i = icon(ctx, on && c.icon_on ? c.icon_on : c.icon); if (i) b.appendChild(i);
        grp.appendChild(b);
      });
      tb.appendChild(grp); d.appendChild(tb);
    }
    var row = el("div", "row");
    kids.forEach(function (k) { row.appendChild(node(ctx, k.id)); });
    if (layer) {  // A marks layer is as big as its marks reach (or the size the view gives).
      var size = ctx.view.size || extent(kids, style(ctx, kids[0].kind).options.extent || {});
      row.style.width = size.width + "px"; row.style.height = size.height + "px";
    }
    d.appendChild(row);
    if ((edit || frame.move_any_time) && !frame.locked && !layer && (s.sizing || {}).resizable) { var g = el("span", "grip"); var gi = icon(ctx, o.grip_icon); if (gi) g.appendChild(gi); d.appendChild(g); }
    return d;
  }
  function at(obj, dotted) {
    return dotted.split(".").reduce(function (h, p) { return h && typeof h === "object" ? h[p] : undefined; }, obj);
  }
  // How far a marks layer's marks reach, with room for their labels (the marks style's options.extent).
  function extent(marks, o) {
    var w = 0, h = 0, lw = o.label_width || 0, sw = o.spot_label_width || 0, lh = o.label_height || 0;
    marks.forEach(function (m) {
      var f = m.fields;
      var xs = [f.x || 0, (f.x || 0) + (f.width || 0) + lw, f.from_x || 0, f.to_x || 0, (f.x || 0) + (f.radius || 0) * 2 + sw];
      var ys = [(f.y || 0) + (f.height || 0), (f.y || 0) + lh, f.from_y || 0, f.to_y || 0, (f.y || 0) + (f.radius || 0)];
      w = Math.max.apply(null, [w].concat(xs)); h = Math.max.apply(null, [h].concat(ys));
    });
    return {width: Math.ceil(w + (o.margin || 0)), height: Math.ceil(h + (o.margin || 0))};
  }

  // ---- buttons

  function faceOf(ctx, n) {
    var state = ctx.view.states[n.id], f = n.fields, st = (f.states || {})[state] || {};
    var value = ctx.view.values.hasOwnProperty(n.id) ? ctx.view.values[n.id] : f.value;
    return {state: state || null, look: st.look || state || null, value: value, label: fill(st.label || f.label || n.label, value),
            icon: st.icon || f.icon, tooltip: st.tooltip || f.tooltip || n.description};
  }
  function button(ctx, n) {
    var face = faceOf(ctx, n), b = el("button", "key"), show = n.settings.item_style || "icons";
    var o = style(ctx, "button").options;
    b.type = "button"; b.dataset.show = show; b.setAttribute("aria-label", face.label);
    if (face.state) b.dataset.state = face.state;
    if (ctx.view.force[n.id]) b.dataset.force = ctx.view.force[n.id];
    var lk = look(ctx, b, "button", face.look) || {vars: {}, flags: []};
    if (show !== "labels") {
      var glyph = icon(ctx, face.icon);
      if (glyph) { var sp = el("span", "ic"); sp.appendChild(glyph); b.appendChild(sp); }
      else b.appendChild(el("span", "letter", (face.label.trim().charAt(0) || o.letter_fallback || "").toUpperCase()));
    }
    if (show !== "icons") b.appendChild(el("span", "lb", face.label));
    if (lk.vars["--k-pip"]) b.appendChild(el("span", "pip"));
    if (lk.flags.indexOf("badge") >= 0 && typeof face.value === "number" && face.value > 0) {
      var max = o.badge_max;
      b.appendChild(el("span", "badge", typeof max === "number" && face.value > max ? max + "+" : face.value));
    }
    return b;
  }

  // ---- content elements

  function content(ctx, n, cls) {
    var c = el("div", "content " + cls);
    look(ctx, c, n.kind, n.fields.tone || "plain");
    return c;
  }
  function heading(ctx, n) {
    var c = content(ctx, n, ""), h = el("h3", "c-heading");
    if (n.fields.icon) { var i = icon(ctx, n.fields.icon); if (i) { var sp = el("span", "ic"); sp.appendChild(i); h.appendChild(sp); } }
    h.appendChild(el("span", null, n.fields.text)); c.appendChild(h); return c;
  }
  function text(ctx, n) { var c = content(ctx, n, ""); c.appendChild(el("p", "c-text", n.fields.text)); return c; }
  function list(ctx, n) {
    var c = content(ctx, n, ""), l = el(n.fields.numbered ? "ol" : "ul", "c-list");
    (n.fields.items || []).forEach(function (t) { l.appendChild(el("li", null, t)); });
    c.appendChild(l); return c;
  }
  function code(ctx, n) { var c = content(ctx, n, ""); c.appendChild(el("pre", "c-code", n.fields.text)); return c; }
  function status(ctx, n) {
    var c = content(ctx, n, "c-status"), row = el("div", "st"), p = n.fields.progress;
    row.appendChild(el("b", null, n.fields.text));
    if (typeof p === "number") row.appendChild(el("span", "pc", Math.round(p * 100) + "%"));
    c.appendChild(row);
    if (typeof p === "number") {
      var bar = el("div", "bar"), i = el("i");
      bar.setAttribute("role", "progressbar"); bar.setAttribute("aria-valuenow", String(Math.round(p * 100)));
      bar.setAttribute("aria-valuemin", "0"); bar.setAttribute("aria-valuemax", "100");
      i.style.setProperty("width", Math.max(0, Math.min(1, p)) * 100 + "%");
      bar.appendChild(i); c.appendChild(bar);
    }
    return c;
  }
  function control(ctx, n, part) {
    var c = content(ctx, n, ""), row = el("label", "c-control");
    row.appendChild(el("span", "lab", n.fields.label || n.label));
    row.appendChild(part); c.appendChild(row); return c;
  }
  function toggle(ctx, n) {
    var t = el("span", "tg" + (n.fields.value ? " on" : ""));
    t.setAttribute("role", "switch"); t.setAttribute("aria-checked", String(!!n.fields.value)); t.tabIndex = 0;
    return control(ctx, n, t);
  }
  function choice(ctx, n) {
    var o = el("span", "opts"); o.setAttribute("role", "radiogroup");
    (n.fields.options || []).forEach(function (x) {
      var s = el("span", x.id === n.fields.value ? "on" : "", x.label);
      s.setAttribute("role", "radio"); s.setAttribute("aria-checked", String(x.id === n.fields.value)); s.dataset.option = x.id;
      o.appendChild(s);
    });
    return control(ctx, n, o);
  }
  function textInput(ctx, n) {
    var f = n.fields, i = el(f.multiline ? "textarea" : "input", "fld");
    if (!f.multiline) i.type = "text";
    i.value = f.value || ""; if (f.placeholder) i.placeholder = f.placeholder; if (f.max_length) i.maxLength = f.max_length;
    i.setAttribute("aria-label", f.label || n.label);
    return control(ctx, n, i);
  }
  function numberInput(ctx, n) {
    var f = n.fields, i = el("input", "fld"); i.type = "number";
    if (typeof f.minimum === "number") i.min = f.minimum; if (typeof f.maximum === "number") i.max = f.maximum;
    i.step = typeof f.step === "number" ? f.step : f.integer ? 1 : "any";
    i.value = f.value === null || f.value === undefined ? "" : f.value;
    i.setAttribute("aria-label", f.label || n.label);
    return control(ctx, n, i);
  }

  // ---- the service list (the Services panel): one line per service, from the window host's lines (view values)

  function serviceList(ctx, n) {
    var f = n.fields, v = ctx.view.values[n.id] || {}, lines = v.lines || [];
    var c = el("div", "svl"); c.setAttribute("role", "group"); c.setAttribute("aria-label", f.heading);
    if (v.notice) { var nt = el("p", "sl-notice", v.notice); nt.setAttribute("role", "alert"); c.appendChild(nt); }
    if (f.heading) c.appendChild(el("div", "sl-head", f.heading));
    if (!lines.length) { c.appendChild(el("p", "sl-empty", f.empty)); return c; }
    lines.forEach(function (ln, i) {
      var row = el("div", "sl-line"); row.dataset.row = i; row.dataset.state = ln.state;
      look(ctx, row, "service_list", ln.state);
      var txt = el("div", "sl-txt");
      txt.appendChild(el("span", "sl-name", ln.label));
      txt.appendChild(el("span", "sl-status", ln.status));
      row.appendChild(txt);
      var acts = el("span", "sl-acts");
      (ln.acts || []).forEach(function (a) {
        var tip = a.label + " " + ln.label;
        var b = el("button", "ib"); b.type = "button"; b.title = tip; b.setAttribute("aria-label", tip);
        b.dataset.act = a.id; b.dataset.row = i; b.dataset.label = ln.label;
        var ic = icon(ctx, a.icon);
        if (ic) b.appendChild(ic); else b.appendChild(el("span", "sl-word", a.label));
        acts.appendChild(b);
      });
      row.appendChild(acts);
      c.appendChild(row);
    });
    return c;
  }

  // ---- marks (positions relative to the dock)

  function mark(ctx, n, cls) {
    var m = el("div", "mk " + cls);
    look(ctx, m, n.kind, n.fields.tone || null);
    m.setAttribute("role", "img"); m.setAttribute("aria-label", n.fields.label || n.fields.text || n.label);
    return m;
  }
  function px(e, prop, v) { e.style.setProperty(prop, Number(v) + "px"); }
  function tag(m, label) { if (label) m.appendChild(el("span", "mk-tag", label)); }
  function markBox(ctx, n) {
    var f = n.fields, m = mark(ctx, n, "mk-box");
    px(m, "left", f.x); px(m, "top", f.y); px(m, "width", f.width); px(m, "height", f.height);
    tag(m, f.label); return m;
  }
  function markSpot(ctx, n) {
    var f = n.fields, m = mark(ctx, n, "mk-spot");
    px(m, "left", f.x - f.radius); px(m, "top", f.y - f.radius); px(m, "width", f.radius * 2); px(m, "height", f.radius * 2);
    tag(m, f.label); return m;
  }
  function markLabel(ctx, n) {
    var f = n.fields, m = mark(ctx, n, "mk-label-wrap");
    px(m, "left", f.x); px(m, "top", f.y);
    m.appendChild(el("span", "mk-label", f.text)); return m;
  }
  function markArrow(ctx, n) {
    var f = n.fields, m = mark(ctx, n, "mk-arrow-wrap"), o = style(ctx, n.kind).options.arrow || {};
    var pad = o.margin || 0, head = o.head || 0, back = o.spread || 0, gap = o.label_gap || 0;
    var x0 = Math.min(f.from_x, f.to_x) - pad, y0 = Math.min(f.from_y, f.to_y) - pad;
    var w = Math.abs(f.to_x - f.from_x) + 2 * pad, h = Math.abs(f.to_y - f.from_y) + 2 * pad;
    px(m, "left", x0); px(m, "top", y0); px(m, "width", w); px(m, "height", h);
    var s = document.createElementNS(SVG, "svg");
    s.setAttribute("class", "mk-arrow"); s.setAttribute("width", w); s.setAttribute("height", h);
    s.setAttribute("viewBox", "0 0 " + w + " " + h); s.setAttribute("aria-hidden", "true");
    var ax = f.from_x - x0, ay = f.from_y - y0, bx = f.to_x - x0, by = f.to_y - y0;
    var ang = Math.atan2(by - ay, bx - ax), shaft = head * (o.shaft || 0);
    var line = document.createElementNS(SVG, "line");
    line.setAttribute("x1", ax); line.setAttribute("y1", ay);
    line.setAttribute("x2", bx - Math.cos(ang) * shaft); line.setAttribute("y2", by - Math.sin(ang) * shaft);
    var tip = document.createElementNS(SVG, "polygon");
    tip.setAttribute("points", [bx, by, bx - head * Math.cos(ang - back), by - head * Math.sin(ang - back),
                                bx - head * Math.cos(ang + back), by - head * Math.sin(ang + back)].join(" "));
    s.appendChild(line); s.appendChild(tip); m.appendChild(s);
    if (f.label) {
      var t = el("span", "mk-label", f.label);
      px(t, "left", ax); px(t, "top", ay);
      t.style.setProperty("transform", "translate(" + (bx >= ax ? "-100%" : "0") + ", -50%) translate(" + (bx >= ax ? -gap : gap) + "px, 0)");
      m.appendChild(t);
    }
    return m;
  }

  // ---- the menu kind and the tooltip, drawn over the frame

  function menuBox(ctx, id) {
    var n = ctx.model.nodes[id], m = ctx.model.menus[id], st = style(ctx, "menu"), o = st.options;
    if (!n || !m) return null;
    var box = el("div", "menu"); box.setAttribute("role", "menu");
    box.setAttribute("aria-label", String(o.aria_label || "{title}").split("{title}").join(m.title));
    box.dataset.menuFor = id;
    var face = n.kind === "button" ? faceOf(ctx, n) : {icon: n.fields.icon, state: null};
    var warn = warningOf(m, ctx.view.confirm);
    var mt = el("div", "mt"), ti = icon(ctx, face.icon);
    if (ti) { var tsp = el("span", "ic"); tsp.appendChild(ti); mt.appendChild(tsp); }
    mt.appendChild(el("span", null, warn ? warn.confirm.title : m.title));
    if (!warn && face.state && (o.open_states || []).indexOf(face.state) >= 0) mt.appendChild(el("small", null, o.open_label));
    box.appendChild(mt);
    if (warn) {
      // An entry's warning (Synapse_Overlay's close warning) in place of the sections: its words, then its two
      // buttons. The first runs the entry; the second shuts the menu and runs nothing.
      var ws = el("div", "sec warn"), acts = el("div", "acts");
      ws.appendChild(el("p", "wt", warn.confirm.text));
      [["yes", o.warn_yes_look], ["no", o.warn_no_look]].forEach(function (b) {
        var x = el("button", "mb", warn.confirm[b[0]]); x.type = "button";
        if (b[0] === "yes") { x.dataset.entry = warn.id; x.dataset.confirmed = "yes"; } else x.dataset.cancel = "yes";
        look(ctx, x, "menu", b[1]);
        acts.appendChild(x);
      });
      ws.appendChild(acts); box.appendChild(ws);
      return box;
    }
    var picked = pickerOf(m, ctx.view.pick);
    if (picked) {
      // An open picker (Move to dock): its list in place of the sections, one row per node it offers.
      var ps = el("div", "sec");
      ps.appendChild(el("div", "sh", picked.label));
      picked.options.forEach(function (x) { ps.appendChild(row(ctx, picked, x)); });
      box.appendChild(ps);
      return box;
    }
    m.sections.forEach(function (sec) {
      var s = el("div", "sec");
      if (sec.label) s.appendChild(el("div", "sh", sec.label));
      sec.entries.forEach(function (e) {
        if (e.inline && e.options) e.options.forEach(function (x) { s.appendChild(row(ctx, e, x)); });
        else s.appendChild(entry(ctx, e, o));
      });
      box.appendChild(s);
    });
    return box;
  }
  // One line of a picker's list (Move to dock's docks, the docks list): choosing it picks that node.
  function row(ctx, e, x) {
    var mi = el("button", "mi"); mi.type = "button"; mi.setAttribute("role", "menuitem");
    mi.dataset.entry = e.id; mi.dataset.option = x.id;
    look(ctx, mi, "menu", "normal");
    mi.appendChild(icSpan(ctx, e.icon)); mi.appendChild(el("span", "lb", x.label));
    var trail = el("span", "val");
    if (x.state) trail.appendChild(el("span", null, x.state));
    mi.appendChild(trail);
    return mi;
  }
  // The entry of menu m named id whose confirmation is a warning (title, words, buttons), or null.
  function warningOf(m, id) {
    var found = null;
    if (!m || !id) return null;
    m.sections.forEach(function (s) {
      s.entries.forEach(function (e) { if (e.id === id && e.confirm && typeof e.confirm === "object") found = e; });
    });
    return found;
  }
  // The picker entry of menu m named id that carries a list (options), or null.
  function pickerOf(m, id) {
    var found = null;
    if (!m || !id) return null;
    m.sections.forEach(function (s) { s.entries.forEach(function (e) { if (e.id === id && e.options) found = e; }); });
    return found;
  }
  function entry(ctx, e, o) {
    // A slider or a field holds its own control, which a button may not contain: that line is not a button.
    var holds = e.entry_type === "slider" || e.entry_type === "field";
    var mi = el(holds ? "div" : "button", "mi"); if (!holds) mi.type = "button";
    mi.setAttribute("role", "menuitem"); mi.dataset.entry = e.id; mi.dataset.type = e.entry_type;
    var line = typeof e.confirm === "string";  // A confirmation line; a warning (an object) shows when chosen.
    look(ctx, mi, "menu", line ? o.confirm_look : "normal");
    if (e.tip) mi.title = e.tip;
    if (line) mi.title = e.confirm;
    mi.appendChild(icSpan(ctx, e.icon)); mi.appendChild(el("span", "lb", e.label));
    var trail = el("span"), t = e.entry_type;
    if (t === "toggle") {
      mi.setAttribute("role", "menuitemcheckbox"); mi.setAttribute("aria-checked", String(!!e.value));
      trail = el("span", "tg" + (e.value ? " on" : ""));
    } else if (t === "choice") {
      trail = el("span", "opts");
      (e.options || []).forEach(function (x) { trail.appendChild(el("span", x.id === e.value ? "on" : "", x.label)); });
    } else if (t === "picker") {
      trail = el("span", "val");
      if (e.value !== undefined && e.value !== null) trail.appendChild(el("span", null, e.value));
      trail.appendChild(icSpan(ctx, o.picker_icon));
    } else if (t === "slider") {
      trail = el("span", "rng"); var r = el("input"); r.type = "range";
      r.min = e.minimum; r.max = e.maximum; r.step = e.step; r.value = e.value === null || e.value === undefined ? e.minimum : e.value;
      r.setAttribute("aria-label", e.label);
      r.dataset.scale = e.scale || 1; r.dataset.unit = e.unit || "";  // The page shows the value as it moves.
      trail.appendChild(r); trail.appendChild(el("output", null, e.shown || ""));
    } else if (t === "field") {
      trail = el("input", "fld"); trail.type = "text"; trail.value = e.value === null || e.value === undefined ? "" : e.value;
      if (e.max_length) trail.maxLength = e.max_length; trail.setAttribute("aria-label", e.label);
    }
    mi.appendChild(trail);
    return mi;
  }
  function tooltipBox(ctx, id) {
    var n = ctx.model.nodes[id];
    if (!n) return null;
    var face = n.kind === "button" ? faceOf(ctx, n) : {label: n.fields.label || n.label, tooltip: n.fields.tooltip || n.description};
    var parts = style(ctx, "button").options.tooltip || ["label", "hotkey", "description"];
    var tip = el("div", "tip"); tip.setAttribute("role", "tooltip");
    var tl = el("div", "tl");
    if (parts.indexOf("label") >= 0) tl.appendChild(el("span", null, face.label));
    if (parts.indexOf("hotkey") >= 0 && n.fields.hotkey) tl.appendChild(el("kbd", null, n.fields.hotkey));
    tip.appendChild(tl);
    if (parts.indexOf("description") >= 0) tip.appendChild(el("div", "d", face.tooltip));
    return tip;
  }
  // Places an overlay under (or, with no room, over) the element it belongs to, inside the frame: the menu style's
  // edge (kept clear of the frame's sides) and gap (from the dock), the button style's tooltip_gap (from the key).
  function place(ctx, box, anchor, mode) {
    var container = ctx.container, mo = style(ctx, "menu").options, bo = style(ctx, "button").options;
    var edge = mo.edge || 0, gap = mo.gap || 0, tipGap = bo.tooltip_gap || 0;
    var c = container.getBoundingClientRect(), a = anchor.getBoundingClientRect();
    var dk = (anchor.closest(".dock") || anchor).getBoundingClientRect();
    var w = box.offsetWidth, h = box.offsetHeight;
    var left = mode === "tip" ? a.left - c.left + a.width / 2 - w / 2 : a.left - c.left - edge;
    left = Math.max(edge, Math.min(left, Math.max(edge, c.width - w - edge)));
    var below = mode === "tip" ? a.bottom - c.top + tipGap : dk.bottom - c.top + gap;
    var up = c.height > 0 && below + h > c.height - edge && dk.top - c.top - h - gap >= 0;
    // On the screen (the live window's frame), a menu taller than the room both below and above the dock takes the
    // larger room and scrolls, so it is never cut off and the dock never moves for it (seen with the theme picker
    // on a 760 px work area). A render has no frame and draws the menu whole.
    var roomBelow = c.height - edge - below, roomAbove = dk.top - c.top - gap - edge;
    // A tall dock's own menu (its title bar's ...: the Services panel's) that fits neither below nor above opens
    // under its title bar, over the dock, as Synapse_Overlay's panel menu does, rather than squeezed beside it.
    var bar = anchor === ctx.container.firstChild && anchor.querySelector(".tbar");
    var under = bar ? bar.getBoundingClientRect().bottom - c.top + gap : null;
    if (mode !== "tip" && ctx.view.frame && c.height > 0 && h > roomBelow && h > roomAbove && under !== null
        && c.height - edge - under > Math.max(roomBelow, roomAbove)) {
      var roomUnder = c.height - edge - under;
      if (h > roomUnder) { box.style.setProperty("max-height", Math.floor(roomUnder) + "px"); box.classList.add("scroll"); }
      box.style.setProperty("left", Math.max(edge, Math.min(left, c.width - box.offsetWidth - edge)) + "px");
      box.style.setProperty("top", under + "px");
      return;
    }
    if (mode !== "tip" && ctx.view.frame && c.height > 0 && h > roomBelow && h > roomAbove) {
      up = roomAbove > roomBelow;
      box.style.setProperty("max-height", Math.max(0, Math.floor(up ? roomAbove : roomBelow)) + "px");
      box.classList.add("scroll");
      h = box.offsetHeight;
    }
    box.style.setProperty("left", left + "px");
    box.style.setProperty("top", (up ? dk.top - c.top - h - gap : below) + "px");
  }
  // The theme effects style.theme switches on (border style, corner, scanlines, grid, gradient header) as data-t-*
  // attributes on the frame; the ones a previous draw set are cleared first.
  function flags(container, map) {
    Array.prototype.slice.call(container.attributes).forEach(function (a) {
      if (a.name.indexOf("data-t-") === 0) container.removeAttribute(a.name);
    });
    Object.keys(map || {}).forEach(function (k) {
      var v = map[k];
      if (FLAG.test(k) && (typeof v === "boolean" || FLAG_VALUE.test(String(v)))) container.setAttribute("data-t-" + k, String(v));
    });
  }

  // Material noise: a grain layer under a frame's content, drawn by fractal noise in grey (the dock style's
  // options.grain: frequency, octaves, tone); how strong it shows is the theme's noise token (draw.css).
  var grains = 0;
  function grain(ctx, frame) {
    var o = style(ctx, "dock").options.grain || {}, id = "hud-grain-" + (++grains), tone = String(Number(o.tone) || 0);
    var s = document.createElementNS(SVG, "svg"), f = document.createElementNS(SVG, "filter");
    var t = document.createElementNS(SVG, "feTurbulence"), m = document.createElementNS(SVG, "feColorMatrix");
    var r = document.createElementNS(SVG, "rect");
    s.setAttribute("class", "grain"); s.setAttribute("aria-hidden", "true");
    f.setAttribute("id", id); ["x", "y"].forEach(function (k) { f.setAttribute(k, "0"); });
    ["width", "height"].forEach(function (k) { f.setAttribute(k, "100%"); r.setAttribute(k, "100%"); });
    t.setAttribute("type", "fractalNoise"); t.setAttribute("stitchTiles", "stitch");
    t.setAttribute("baseFrequency", String(Number(o.frequency) || 0)); t.setAttribute("numOctaves", String(Number(o.octaves) || 1));
    m.setAttribute("values", ["0 0 0 0", tone, "0 0 0 0", tone, "0 0 0 0", tone, "0 0 0 1 0"].join(" "));
    f.appendChild(t); f.appendChild(m); s.appendChild(f);
    r.setAttribute("filter", "url(#" + id + ")"); s.appendChild(r);
    frame.insertBefore(s, frame.firstChild);
  }

  var RENDER = {dock: dock, button: button, heading: heading, text: text, list: list, code: code, status: status,
                toggle: toggle, choice: choice, text_input: textInput, number_input: numberInput, service_list: serviceList,
                mark_box: markBox, mark_arrow: markArrow, mark_label: markLabel, mark_spot: markSpot};

  function node(ctx, id) {
    var n = ctx.model.nodes[id], kind = ctx.model.kinds[n.kind], fn = kind && RENDER[kind.render];
    var e = fn ? fn(ctx, n) : el("div", "unknown", n.label);
    e.dataset.node = id; e.dataset.kind = n.kind;
    return e;
  }

  function draw(container, model) {
    var view = model.view || {};
    view.states = view.states || {}; view.values = view.values || {}; view.force = view.force || {};
    var ctx = {model: model, view: view, container: container};
    container.replaceChildren();
    container.classList.add("hud-frame");
    container.classList.toggle("still", !!view.still);
    vars(container, model.vars);
    container.dataset.theme = model.theme.id;
    flags(container, model.theme.flags);
    var root = node(ctx, model.root);
    container.appendChild(root);
    var overlay = null, anchor = null, mode = null;
    if (view.menu) { overlay = menuBox(ctx, view.menu); mode = "menu"; }
    else if (view.tooltip) { overlay = tooltipBox(ctx, view.tooltip); mode = "tip"; }
    if (overlay) {
      anchor = container.querySelector('[data-node="' + CSS.escape(view.menu || view.tooltip) + '"]') || root;
      container.appendChild(overlay);
      place(ctx, overlay, anchor, mode);
    }
    if ((model.theme.flags || {}).grain === true) {
      if (!root.classList.contains("layer")) grain(ctx, root);
      if (overlay) grain(ctx, overlay);
    }
    return {root: root, overlay: overlay};
  }

  window.SynapseDraw = {draw: draw, render: RENDER, warningOf: warningOf};
})();
