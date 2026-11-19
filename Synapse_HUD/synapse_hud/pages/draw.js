/* The drawing engine (ARC-0010): one drawing path for the live HUD window (hud.html) and the render tool.
   SynapseDraw.draw(container, model) draws a model from synapse_hud/core/drawing.py into container: the theme tokens
   and style values as custom properties on the container, then the root node with the render function its kind
   names, then the open menu or tooltip the view asks for.

   Nothing is ever parsed as markup: text is set as text, icons are built element by element from the checked SVG tree
   the model carries (allowed shapes and attributes only, checked here again), images are data URLs only (but a
   camera window's picture: its stream on this PC's loopback, address checked), and custom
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
    var moves = edit || !!frame.moves_any_time;  // The settings window moves and resizes any time (Synapse_Overlay).
    if (!moves) d.classList.add("fixed");  // Out of edit mode a title bar shown always does not move the dock.
    d.setAttribute("aria-label", String(o.aria_label || "{label}").split("{label}").join(n.fields.title || n.label));
    if (typeof frame.opacity === "number") d.style.setProperty("--d-frame", String(frame.opacity));
    look(ctx, d, "dock", edit ? "edit" : "normal");
    var kids = n.children.map(function (id) { return ctx.model.nodes[id]; });
    var layer = kids.length > 0 && kids.every(function (k) { return (o.layer_kinds || []).indexOf(k.kind) >= 0; });
    if (layer) d.classList.add("layer");
    var bar = s.title_bar === "always" || (s.title_bar === "edit_mode" && edit);
    ctx.dock = d; ctx.tbar = null;
    if (bar) {
      var tb = el("div", "tbar");
      ctx.tbar = tb;
      tb.appendChild(el("span", "ttl", n.fields.title || n.label));
      var grp = el("span", "grp");
      (o.title_bar || []).forEach(function (c) {
        if (c.when && !whenHolds(s, c.when)) return;  // Shown only while the dock's setting says so (the control dock's x).
        var on = c.setting ? !!at(s, c.setting) : false;
        var label = (on && c.label_on ? c.label_on : c.label).split("{label}").join(n.label);
        var b = el("button", "ib"); b.type = "button"; b.title = label; b.setAttribute("aria-label", label);
        b.dataset.control = c.id;
        var i = icon(ctx, on && c.icon_on ? c.icon_on : c.icon); if (i) b.appendChild(i);
        grp.appendChild(b);
      });
      tb.appendChild(grp); d.appendChild(tb);
      // A dock of buttons: the bar sits above its row, which keeps its own size and side (Synapse_Overlay's toolbar).
      if (!(s.sizing || {}).resizable) d.classList.add("tool");
    }
    // span grid cells wide (sizing.span; Synapse_Overlay's control dock is its region's width, layout.py region), its
    // keys spread evenly across it (panel.html .bare .dock justify-content:space-between).
    var span = (s.sizing || {}).span, g = s.grid;
    if (span && g && !layer) {
      d.style.setProperty("width", span * (g.cell + g.frame) + (span - 1) * g.gap + "px");
      d.classList.add("spread");
    }
    var row = el("div", "row");
    kids.forEach(function (k) { row.appendChild(node(ctx, k.id)); });
    if (!kids.length && ctx.model.empty_key && n.id === ctx.model.root) row.appendChild(emptyKey(ctx, o.empty_key || {}, !!frame.locked));
    if (layer) {  // A marks layer is as big as its marks reach (or the size the view gives).
      var size = ctx.view.size || extent(kids, style(ctx, kids[0].kind).options.extent || {});
      row.style.width = size.width + "px"; row.style.height = size.height + "px";
    }
    d.appendChild(row);
    if (moves && !frame.locked && !layer && (s.sizing || {}).resizable) { var g = el("span", "grip"); var gi = icon(ctx, o.grip_icon); if (gi) g.appendChild(gi); d.appendChild(g); }
    return d;
  }
  // An empty dock of the owner's is one key (Synapse_Overlay panel.html buildUserDock, style.dock options.empty_key): a +
  // that opens Add an app, reading its open words while Add an app is open in edit mode (view.picking); locked, a
  // blank key whose words say how to add apps. Its words show as the title bar controls' do.
  function emptyKey(ctx, w, locked) {
    var b = el(locked ? "div" : "button", "key"), picking = !!ctx.view.picking && !!ctx.view.edit;
    var label = (locked ? w.locked_label : picking ? w.label_open : w.label) || "";
    b.dataset.show = "icons"; b.dataset.empty = locked ? "locked" : "add";
    b.title = label; b.setAttribute("aria-label", label);
    look(ctx, b, "button", "normal");
    if (locked) return b;
    b.type = "button"; b.dataset.control = "add_app"; b.setAttribute("aria-expanded", picking ? "true" : "false");
    var i = icon(ctx, w.icon);
    if (i) { var sp = el("span", "ic"); sp.appendChild(i); b.appendChild(sp); }
    return b;
  }
  function at(obj, dotted) {
    return dotted.split(".").reduce(function (h, p) { return h && typeof h === "object" ? h[p] : undefined; }, obj);
  }
  // A title bar control's when: a setting that must be true, "setting=value", or a list of those (any holds).
  function whenHolds(s, when) {
    return [].concat(when).some(function (w) {
      var eq = String(w).split("=");
      return eq.length > 1 ? String(at(s, eq[0])) === eq[1] : !!at(s, eq[0]);
    });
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
  function text(ctx, n) {  // {value} in its text is the window host's value for it (the speaking panel's sentence).
    var c = content(ctx, n, ""), v = ctx.view.values[n.id];
    c.appendChild(el("p", "c-text", fill(n.fields.text, v))); return c;
  }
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

  // ---- the attention list (the attention panel): the open items as the window host hands them (view values), as a
  // list grouped by thread or sender, or one item in full with its answers (Synapse_Overlay attention._list, _detail).
  // An HTML mock is its own page on the tool server, sent with its own policy (inline styles and data: images only) and
  // framed with an empty sandbox: no scripts, network, forms, navigation or origin (REQ-0018, attention_pages.py).

  var MOCK_SRC = /^http:\/\/127\.0\.0\.1:\d{1,5}\/attention\/mock\?i=[0-9a-f]{16}&m=\d{1,2}&k=[0-9a-f]{64}$/;
  var MEDIA_IMAGE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
  // An image's size once it has loaded (item id:index), so the panel is laid out, and measured for its window, with
  // it; the first load of each asks the page to draw again (event synapse-relayout on window).
  var SHOT_SIZES = {};
  function aButton(ctx, iconId, name, data, word) {
    var b = el("button", "ib a-ib"); b.type = "button"; b.title = name; b.setAttribute("aria-label", name);
    Object.keys(data).forEach(function (k) { b.dataset[k] = String(data[k]); });
    var i = icon(ctx, iconId); if (i) b.appendChild(i); else word = word || name;
    if (word) { b.classList.add("a-worded"); b.appendChild(el("span", "a-word", word)); }
    return b;
  }
  function draftOf(ctx, id) {
    var d = (ctx.view.settings_ui || {}).drafts || {};
    return Object.prototype.hasOwnProperty.call(d, id) ? d[id] : "";
  }
  function attention(ctx, n) {
    var v = ctx.view.values[n.id] || {}, o = style(ctx, "attention_list").options;
    var c = el("div", "attn"); c.setAttribute("role", "group"); c.setAttribute("aria-label", n.label);
    if (v.notice) { var nt = el("p", "a-notice", v.notice); nt.setAttribute("role", "alert"); c.appendChild(nt); }
    var it = v.mode === "detail" ? v.item : null;
    if (it) {
      var head = el("div", "a-head");
      head.appendChild(aButton(ctx, o.back_icon, v.back, {aact: "back", item: it.id}));
      head.appendChild(el("span", "a-meta", it.meta));
      c.appendChild(head);
      var t = el("div", "a-title", it.title); look(ctx, t, "attention_list", it.tone); c.appendChild(t);
      if (it.body) c.appendChild(el("p", "a-body", it.body));
      if (it.where) c.appendChild(el("p", "a-hint", it.where));
      if (it.media_gone) c.appendChild(el("p", "a-hint", it.media_gone));
      (it.media || []).forEach(function (m, i) {
        if (m.type === "image" && MEDIA_IMAGE.test(m.src)) {
          var img = el("img", "a-shot"), key = it.id + ":" + i, known = SHOT_SIZES[key];
          img.alt = "";
          if (known) { img.width = known[0]; img.height = known[1]; }
          else img.addEventListener("load", function () {
            SHOT_SIZES[key] = [img.naturalWidth, img.naturalHeight];
            window.dispatchEvent(new CustomEvent("synapse-relayout"));
          }, {once: true});
          img.src = m.src; c.appendChild(img);
        } else if (m.type === "mock" && typeof m.src === "string" && MOCK_SRC.test(m.src)) {
          var f = el("iframe", "a-mock"); f.setAttribute("sandbox", ""); f.setAttribute("referrerpolicy", "no-referrer");
          f.title = m.label; f.src = m.src; c.appendChild(f);
        }
      });
      if (it.comment) {
        var fid = "acomment:" + it.id, box = el("label", "a-comment");
        box.appendChild(el("span", "a-hint", it.comment.label));
        var ta = el("textarea", "fld a-fld"); ta.maxLength = it.comment.max; ta.dataset.fid = fid; ta.dataset.acomment = "1";
        ta.value = draftOf(ctx, fid); ta.setAttribute("aria-label", it.comment.label);
        box.appendChild(ta); c.appendChild(box);
      }
      var acts = el("div", "a-acts");
      (it.acts || []).forEach(function (a) {
        var data = {aact: a.act, item: it.id, n: a.n, label: a.label};
        if (a.act === "dismiss") { acts.appendChild(aButton(ctx, o.dismiss_icon, a.label, data, a.label)); return; }
        var b = el("button", "a-ans", a.label); b.type = "button";
        Object.keys(data).forEach(function (k) { b.dataset[k] = String(data[k]); });
        acts.appendChild(b);
      });
      c.appendChild(acts);
      return c;
    }
    if (v.sub) c.appendChild(el("div", "a-sub", v.sub));
    if (v.empty) c.appendChild(el("p", "a-empty", v.empty));
    (v.groups || []).forEach(function (g) {
      c.appendChild(el("div", "a-group", g.label));
      g.rows.forEach(function (r) {
        var row = el("div", "a-row"); row.dataset.item = r.id;
        var txt = el("div", "a-txt");
        txt.appendChild(el("span", "a-name", r.title)); txt.appendChild(el("span", "a-meta", r.meta));
        row.appendChild(txt);
        var chip = el("span", "a-chip", r.chip); look(ctx, chip, "attention_list", r.tone); row.appendChild(chip);
        row.appendChild(aButton(ctx, o.show_icon, r.tip, {aact: "show", item: r.id}));
        c.appendChild(row);
      });
    });
    if (v.more) c.appendChild(el("p", "a-hint", v.more));
    return c;
  }

  // ---- the PC's feed panel (Synapse_Overlay feed.py FeedPanel): the window host's view values for it, the PC panel
  // layout's name, then each pane a heading and its rows newest first (an entry's line over its sender, kind and time;
  // a partial one marked live), or the pane's empty words. Every word comes from the host as text; no buttons.
  function feedPanel(ctx, n) {
    var v = ctx.view.values[n.id] || {}, c = el("div", "fp");
    c.setAttribute("role", "group"); c.setAttribute("aria-label", n.label);
    if (v.sub) c.appendChild(el("div", "fp-sub", v.sub));
    (v.panes || []).forEach(function (p) {
      c.appendChild(el("div", "fp-pane", p.label));
      if (!p.rows.length) { c.appendChild(el("p", "fp-empty", p.empty)); return; }
      p.rows.forEach(function (r) {
        var row = el("div", "fp-row"); row.dataset.entry = r.id;
        var line = el("div", "fp-line", r.label);
        if (r.state) { var live = el("span", "fp-live", r.state); line.appendChild(live); }
        row.appendChild(line); row.appendChild(el("div", "fp-meta", r.sub));
        c.appendChild(row);
      });
    });
    return c;
  }

  // ---- the camera list (the Cameras panel): Synapse_Overlay's menu panel cards (panel.html groupBlock, itemsRow) from
  // the window host's lines (view values): a card "Your cameras" with Automatic first, then each camera's line (its
  // name, its type to the right, its controls as icons, its status under it), and a card of the cameras not connected,
  // shut until opened. A card open or shut is the page's own (view.camera_ui), never sent to the host.

  function words2(text, map) {
    var t = String(text);
    Object.keys(map || {}).forEach(function (k) { t = t.split("{" + k + "}").join(String(map[k])); });
    return t;
  }
  function cameraCard(ctx, n, key, label, summary, open, body) {
    var o = style(ctx, "camera_list").options, card = el("section", "cl-card"), h = el("button", "cl-head");
    h.type = "button"; h.dataset.cfold = key; h.setAttribute("aria-expanded", String(open));
    h.appendChild(el("span", "cl-fold", open ? o.fold_open : o.fold_shut));
    h.appendChild(el("span", "t", label));
    if (summary && !open) h.appendChild(el("span", "s", summary));
    if (n.fields.words.fold) h.title = n.fields.words.fold;
    card.appendChild(h);
    body.hidden = !open; card.appendChild(body);
    return card;
  }
  function cameraList(ctx, n) {
    var f = n.fields, v = ctx.view.values[n.id] || {}, lines = v.lines || {}, items = lines.items || [];
    var o = style(ctx, "camera_list").options, ui = (ctx.view.camera_ui || {})[n.id] || {};
    var c = el("div", "cml"); c.setAttribute("role", "group"); c.setAttribute("aria-label", f.heading);
    if (v.notice) { var nt = el("p", "cl-notice", v.notice); nt.setAttribute("role", "alert"); c.appendChild(nt); }
    if (!items.length) { c.appendChild(el("p", "cl-empty", lines.empty || f.empty)); return c; }
    var body = el("div", "cl-body");
    items.forEach(function (it, i) {
      var row = el("div", "cl-line"), name = el("span", "cl-name");
      if (it.current) { row.setAttribute("aria-current", "true"); name.appendChild(el("span", "cl-mark", o.current_mark)); }
      name.appendChild(document.createTextNode(it.label));
      row.appendChild(name);
      if (it.text) row.appendChild(el("span", "cl-text", it.text));
      (it.acts || []).forEach(function (a) {  // Icons, each named by its tooltip (the overlay's act tips).
        var b = el("button", "ib"); b.type = "button"; b.title = a.tip; b.setAttribute("aria-label", a.tip);
        b.dataset.act = a.id; b.dataset.row = i; b.dataset.label = it.label;
        var ic = icon(ctx, a.icon);
        if (ic) b.appendChild(ic); else b.appendChild(el("span", "cl-word", a.label));
        row.appendChild(b);
      });
      body.appendChild(row);
      if (it.status) {
        var st = el("div", "cl-status", it.status.text); st.dataset.state = it.status.state; st.setAttribute("role", "status");
        look(ctx, st, "camera_list", it.status.state);
        body.appendChild(st);
      }
    });
    c.appendChild(cameraCard(ctx, n, "list", f.heading, "", ui.list !== false, body));
    var gone = lines.gone || [];
    if (gone.length) {
      var gb = el("div", "cl-body");
      gone.forEach(function (it) {
        var row = el("div", "cl-line"); row.appendChild(el("span", "cl-name", it.label));
        if (it.text) row.appendChild(el("span", "cl-text", it.text));
        gb.appendChild(row);
      });
      var sum = words2(gone.length === 1 ? f.words.gone_one : f.words.gone_many, {n: gone.length});
      c.appendChild(cameraCard(ctx, n, "gone", f.gone_heading, sum, ui.gone === true, gb));
    }
    return c;
  }

  // ---- the screen list (the Screens panel): Synapse_Overlay's menu panel groups (control.py _screens, cog _field) from
  // the window host's lines (view values): one card per screen titled with its name, a row per switch it has (its label
  // and switch, its help under it). A card open or shut is the page's own (view.camera_ui, by list node), never sent;
  // a switch's click says its card (place and name), its field and the value it turns to.

  function screenList(ctx, n) {
    var f = n.fields, v = ctx.view.values[n.id] || {}, lines = v.lines || {}, cards = lines.cards || [];
    var o = style(ctx, "screen_list").options, ui = (ctx.view.camera_ui || {})[n.id] || {};
    var c = el("div", "scl"); c.setAttribute("role", "group"); c.setAttribute("aria-label", n.label);
    if (v.notice) { var nt = el("p", "sc-notice", v.notice); nt.setAttribute("role", "alert"); c.appendChild(nt); }
    if (!cards.length) { c.appendChild(el("p", "sc-empty", lines.empty || f.empty)); return c; }
    cards.forEach(function (card, i) {
      var key = "screen-" + i, open = ui[key] !== false, box = el("section", "sc-card"), h = el("button", "sc-head");
      h.type = "button"; h.dataset.cfold = key; h.setAttribute("aria-expanded", String(open));
      h.appendChild(el("span", "sc-fold", open ? o.fold_open : o.fold_shut));
      h.appendChild(el("span", "t", card.name));
      box.appendChild(h);
      var body = el("div", "sc-body"); body.hidden = !open;
      card.switches.forEach(function (s) {
        var row = el("div", "sc-row"), head = el("div", "sc-line");
        head.appendChild(el("span", "sc-label", s.label));
        var t = switchEl(s.label, s.on);
        t.dataset.act = s.field; t.dataset.row = i; t.dataset.label = card.name; t.dataset.value = JSON.stringify(!s.on);
        head.appendChild(t);
        row.appendChild(head);
        if (s.help) row.appendChild(el("div", "sc-help", s.help));
        body.appendChild(row);
      });
      box.appendChild(body);
      c.appendChild(box);
    });
    return c;
  }

  // ---- a camera window's picture (Synapse_Overlay panel.html cameraBlock, camFit): the stream fills the window edge to
  // edge on black at the stream's shape, as big as its share of the screen allows; without a stream, why not. Its Start
  // or Stop goes in the window's title bar. A picture is kept across draws (by its address), so drawing again never
  // reconnects its stream; one no longer drawn has its address taken away, which ends the stream.

  var CAMERA_SRC = /^http:\/\/127\.0\.0\.1:\d{1,5}\/camera\/stream\?c=[A-Za-z0-9._-]{1,72}&k=[0-9a-f]{64}&n=\d{1,12}$/;
  var cams = {}, camsUsed = {};
  function cameraView(ctx, n) {
    var f = n.fields, v = ctx.view.values[n.id] || {}, o = style(ctx, "camera_view").options, fr = ctx.view.frame || {};
    var box = el("div", "camv"); box.setAttribute("role", "img"); box.setAttribute("aria-label", v.name || n.label);
    look(ctx, box, "camera_view", v.state || "stopped");
    if (ctx.tbar) {  // Start while stopped, Stop while on (panels.json camera actions), before the window's own controls.
      var a = (f.acts || []).filter(function (x) { return x.id === (v.running ? "stop" : "start"); })[0];
      if (a) {
        var b = el("button", "ib cv-act"); b.type = "button"; b.title = a.tip; b.setAttribute("aria-label", a.tip);
        b.dataset.act = a.id; b.dataset.node = n.id;
        var ic = icon(ctx, a.icon); if (ic) b.appendChild(ic); else b.appendChild(el("span", "cl-word", a.label));
        ctx.tbar.insertBefore(b, ctx.tbar.querySelector(".grp"));
      }
      if (v.state === "failed" || v.running) {  // Live, or why there is no picture, beside the title (panel.html ttl-s).
        var said = el("span", "cv-st", v.text); look(ctx, said, "camera_view", v.state);
        ctx.tbar.insertBefore(said, ctx.tbar.querySelector(".cv-act") || ctx.tbar.querySelector(".grp"));
      }
    }
    var src = typeof v.src === "string" && CAMERA_SRC.test(v.src) ? v.src : null, img = src ? cams[src] : null;
    var shape = img && img.naturalWidth > 0 && img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : o.shape;
    // Its room: the size the owner gave the window by its corner, else its share of the screen (the overlay's region).
    var rw = fr.size ? fr.size.width : (fr.width || 1280) * o.share, rh = fr.size ? fr.size.height : (fr.height || 800) * o.share;
    var w = Math.max(1, Math.floor(Math.min(rw, (rh - (o.bar || 0)) * shape))), h = Math.max(1, Math.floor(w / shape));
    if (src) {
      if (!img) {
        img = el("img", "cv-pic"); img.alt = "";
        img.addEventListener("error", function () { img.style.visibility = "hidden"; });  // Black, no broken icon.
        img.addEventListener("load", function () { ctx.container.dispatchEvent(new CustomEvent("synapse-camera")); },
                             {once: true});  // Its shape is known now: the window is drawn again at it.
        img.src = src; cams[src] = img;
      }
      camsUsed[src] = true;
      img.style.setProperty("width", w + "px"); img.style.setProperty("height", h + "px");
      box.appendChild(img);
    } else {
      var off = el("div", "cv-off", v.state === "running" ? f.words.connecting : v.text);
      off.style.setProperty("width", w + "px"); off.style.setProperty("height", h + "px");
      box.appendChild(off);
    }
    return box;
  }
  function dropCams() {  // After a draw: a picture no longer drawn stops its stream.
    Object.keys(cams).forEach(function (src) {
      if (!camsUsed[src]) { cams[src].removeAttribute("src"); delete cams[src]; }
    });
    camsUsed = {};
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
      if (picked.apps) appsList(ctx, ps, picked);
      else picked.options.forEach(function (x) { ps.appendChild(row(ctx, picked, x)); });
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
    // The menu's note line (Synapse_Overlay's dock note): what a run from it is doing, or its refusal.
    if (m.note) box.appendChild(el("div", "mnote", m.note));
    return box;
  }
  // Add an app's list (Synapse_Overlay panel.html pickerBox): a search field, then each of the Start menu's apps whose
  // name holds what is typed there (view.query, which the menu window's page keeps), and its words while the apps are
  // read, when there are none, when none matches and when they could not be read.
  function appsList(ctx, sec, e) {
    var w = e.apps, listing = e.listing || {}, query = String(ctx.view.query || ""), q = query.trim().toLowerCase();
    var f = el("input", "fld srch"); f.type = "text"; f.maxLength = 60; f.placeholder = w.search; f.value = query;
    f.spellcheck = false; f.autocomplete = "off"; f.setAttribute("aria-label", w.search);
    f.dataset.fid = "search:" + e.id; f.dataset.search = e.id;
    sec.appendChild(f);
    var shown = 0;
    e.options.forEach(function (x) {
      if (q && x.label.toLowerCase().indexOf(q) < 0) return;
      sec.appendChild(row(ctx, e, x)); shown++;
    });
    var say = listing.state === "loading" ? w.loading
      : listing.state === "failed" ? w.failed.split("{reason}").join(listing.reason || "")
      : !e.options.length ? w.none : !shown ? w.no_match : null;
    if (say) sec.appendChild(el("div", "mnote", say));
  }
  // One line of a picker's list (Move to dock's docks, the docks list): choosing it picks that node.
  function row(ctx, e, x) {
    var mi = el("button", "mi"); mi.type = "button"; mi.setAttribute("role", "menuitem");
    mi.dataset.entry = e.id; mi.dataset.option = x.id;
    look(ctx, mi, "menu", "normal");
    mi.appendChild(icSpan(ctx, e.icon)); mi.appendChild(el("span", "lb", x.label));
    var trail = el("span", "val");
    if (x.text) trail.appendChild(el("span", "tx", x.text));  // What the line makes (Scripts run hidden).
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
  // The picker entry of menu m named id that carries a list (options), or null. A choice's options are on its own
  // line, never a list behind it.
  function pickerOf(m, id) {
    var found = null;
    if (!m || !id) return null;
    m.sections.forEach(function (s) {
      s.entries.forEach(function (e) { if (e.id === id && e.options && e.entry_type !== "choice") found = e; });
    });
    return found;
  }
  function entry(ctx, e, o) {
    // A field that commits on keys (Rename) is its line until the owner's click opens it (view.field: host.py
    // open_field), as Synapse_Overlay's Rename turns into its field when clicked.
    var shut = e.entry_type === "field" && e.key_commit && ctx.view.field !== e.id;
    // A slider, a field or a choice holds its own controls, which a button may not contain: that line is not a button.
    var holds = !shut && (e.entry_type === "slider" || e.entry_type === "field" || e.entry_type === "choice");
    var mi = el(holds ? "div" : "button", "mi"); if (!holds) mi.type = "button";
    mi.setAttribute("role", "menuitem"); mi.dataset.entry = e.id; mi.dataset.type = shut ? "opens" : e.entry_type;
    // A confirmation line (a string confirm) acts on a second click, as Synapse_Overlay's (panel.html dockUi.confirm):
    // the first click arms it, and armed it reads its confirm words in the confirm look. A warning (an object) shows
    // as a form when chosen.
    var armed = typeof e.confirm === "string" && ctx.view.armed === e.id;
    look(ctx, mi, "menu", armed ? o.confirm_look : "normal");
    if (e.tip) mi.title = e.tip;
    mi.appendChild(icSpan(ctx, e.icon)); mi.appendChild(el("span", "lb", armed ? e.confirm : e.label));
    var trail = el("span"), t = shut ? "opens" : e.entry_type;
    if (t === "opens") {  // Its line shows what the field holds (the dock's name).
      trail = el("span", "val");
      if (e.value !== undefined && e.value !== null) trail.appendChild(el("span", null, e.value));
    } else if (t === "toggle") {
      mi.setAttribute("role", "menuitemcheckbox"); mi.setAttribute("aria-checked", String(!!e.value));
      trail = el("span", "tg" + (e.value ? " on" : ""));
    } else if (t === "choice") {
      // Its options as radio buttons on the line, the one held marked (Synapse_Overlay's Behaviour and Layout radios):
      // choosing one runs the entry with it.
      trail = el("span", "opts"); trail.setAttribute("role", "radiogroup"); trail.setAttribute("aria-label", e.label);
      (e.options || []).forEach(function (x) {
        var on = x.id === e.value, b = el("span", on ? "on" : "", x.label);
        b.setAttribute("role", "menuitemradio"); b.setAttribute("aria-checked", String(on));
        b.dataset.option = x.id;
        trail.appendChild(b);
      });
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
      var fi = el("input", "fld"); fi.type = "text"; fi.value = e.value === null || e.value === undefined ? "" : e.value;
      if (e.max_length) fi.maxLength = e.max_length; fi.setAttribute("aria-label", e.label);
      if (e.key_commit) { fi.dataset.commit = "keys"; fi.dataset.was = fi.value; }  // Enter, Tab or leaving it saves.
      fi.spellcheck = false; fi.autocomplete = "off"; fi.dataset.fid = "field:" + e.id;
      if (e.fills) {
        // Its text is saved by its check icon, never by Enter or leaving it: keys on a dock act as nobody (the
        // Settings window's text fields save the same way).
        trail = el("span", "fl"); trail.appendChild(fi);
        var sv = el("button", "sv"); sv.type = "button"; sv.dataset.save = "yes";
        sv.title = o.save_label || ""; sv.setAttribute("aria-label", (o.save_label || "") + " " + e.label);
        sv.appendChild(icSpan(ctx, o.save_icon)); trail.appendChild(sv);
      } else trail = fi;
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
  // at: the anchor's and its dock's boxes (a, dk) where they are not drawn here (the tooltip and menu windows: tip and
  // menu below), and for a dock's own menu the bottom of its title bar (bar, frame px; null when it has none).
  // mode run: a key's run menu, under its dock at the key's left edge, the menu style's run_gap from the dock
  // (Synapse_Overlay host.py Popup: POPUP_GAP), above the dock when there is no room below, kept on the screen.
  function place(ctx, box, anchor, mode, at) {
    var container = ctx.container, mo = style(ctx, "menu").options, bo = style(ctx, "button").options;
    var edge = mo.edge || 0, gap = mode === "run" ? mo.run_gap || 0 : mo.gap || 0, tipGap = bo.tooltip_gap || 0;
    var c = container.getBoundingClientRect(), a = at ? at.a : anchor.getBoundingClientRect();
    var dk = at ? at.dk : (anchor.closest(".dock") || anchor).getBoundingClientRect();
    var w = box.offsetWidth, h = box.offsetHeight;
    var left = mode === "tip" ? a.left - c.left + a.width / 2 - w / 2 : a.left - c.left - (mode === "run" ? 0 : edge);
    left = Math.max(edge, Math.min(left, Math.max(edge, c.width - w - edge)));
    var below = mode === "tip" ? a.bottom - c.top + tipGap : dk.bottom - c.top + gap;
    var up = c.height > 0 && below + h > c.height - edge && dk.top - c.top - h - gap >= 0;
    // On the screen (the live window's frame), a menu taller than the room both below and above the dock takes the
    // larger room and scrolls, so it is never cut off and the dock never moves for it (seen with the theme picker
    // on a 760 px work area). A render has no frame and draws the menu whole.
    var roomBelow = c.height - edge - below, roomAbove = dk.top - c.top - gap - edge;
    // A tall dock's own menu (its title bar's ...: the Services panel's) that fits neither below nor above opens
    // under its title bar, over the dock, as Synapse_Overlay's panel menu does, rather than squeezed beside it.
    var bar = at ? null : !!anchor && anchor === ctx.container.firstChild && anchor.querySelector(".tbar");
    var under = at ? (typeof at.bar === "number" ? at.bar + gap : null)
      : bar ? bar.getBoundingClientRect().bottom - c.top + gap : null;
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
    if (up) box.dataset.up = "1";  // Above its dock: it comes up from it (the menus' motion, direction auto).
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

  // ---- the settings window (REQ-0031), drawn from the registry the model carries (model.settings), as Synapse_Overlay's
  // panel.html draws its Settings: in a window at least wide_min wide, the groups down its side and the chosen one
  // beside them under its name and description (buildSw, swDraw); narrower, one column of folding cards (groupBlock).
  // Find, the chosen group, open cards and list forms, typed text and a first click that asks are the page's own state
  // (view.settings_ui); every change is a click the page reports (data-sop), never one it makes itself.

  function words(n, key, map) {
    var t = String((n.fields.words || {})[key] || key);
    Object.keys(map || {}).forEach(function (k) { t = t.split("{" + k + "}").join(String(map[k])); });
    return t;
  }
  function sayRow(r) {  // A row's value in words (cog.py _say).
    if (r.kind === "toggle") return r.value ? "on" : "off";
    if (r.kind === "secret") return r.set ? "set" : "not set";
    if (r.kind === "list") return r.rows.length + (r.rows.length === 1 ? " row" : " rows");
    if (r.kind === "items") {
      var cur = (r.items || []).filter(function (x) { return x.current; })[0];
      return cur ? cur.label : r.items.length + (r.items.length === 1 ? " line" : " lines");
    }
    if (r.kind === "slider") return String(r.value) + (r.unit ? (r.unit === "%" ? "%" : " " + r.unit) : "");
    if (r.kind === "choice") { var o = (r.options || []).filter(function (x) { return x.id === r.value; })[0]; return o ? o.label : "none"; }
    return r.value || "none";
  }
  function ib(ctx, iconId, name, data) {  // An icon button named by its tooltip (Synapse_Overlay: no text links).
    var b = el("button", "ib s-ib"), ui = ctx.view.settings_ui || {}, o = style(ctx, "settings_view").options;
    b.type = "button"; b.title = name; b.setAttribute("aria-label", name);
    Object.keys(data || {}).forEach(function (k) { b.dataset[k] = data[k]; });
    if (data && data.sure && ui.sure === data.sure) {  // Asked once on itself: a second click does it.
      b.classList.add("sure"); b.title = words(ctx.settingsNode, "sure", {name: name}); b.setAttribute("aria-label", b.title);
    }
    var i = icon(ctx, iconId) || icon(ctx, (o.icons || {}).fallback); if (i) b.appendChild(i);
    return b;
  }
  function fid(r) { return "s:" + r.setting + (r.field ? "." + r.field : ""); }
  function draft(ctx, id, value) {
    var d = (ctx.view.settings_ui || {}).drafts || {};
    return Object.prototype.hasOwnProperty.call(d, id) ? d[id] : value;
  }
  function op(b, r, opName, value) {
    b.dataset.sop = opName; b.dataset.setting = r.setting;
    if (r.field) b.dataset.field = r.field;
    if (value !== undefined) b.dataset.value = JSON.stringify(value);
    return b;
  }
  function switchEl(label, on) {
    var t = el("button", "tg" + (on ? " on" : "")); t.type = "button";
    t.setAttribute("role", "switch"); t.setAttribute("aria-checked", String(!!on)); t.setAttribute("aria-label", label);
    return t;
  }
  function segEl(label, options, value, make) {
    var seg = el("span", "opts s-seg"); seg.setAttribute("role", "radiogroup"); seg.setAttribute("aria-label", label);
    options.forEach(function (x) {
      var b = el("button", x.id === value ? "on" : "", x.label); b.type = "button";
      b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(x.id === value));
      make(b, x.id); seg.appendChild(b);
    });
    return seg;
  }
  function rangeEl(ctx, r, label, value) {
    var line = el("span", "rng s-rng"), rg = el("input"), out = el("output", null, sayRow(Object.assign({}, r, {value: value})));
    rg.type = "range"; rg.min = r.min; rg.max = r.max; rg.step = r.step; rg.value = value;
    rg.setAttribute("aria-label", label); rg.dataset.unit = !r.unit ? "" : r.unit === "%" ? "%" : " " + r.unit;  // As sayRow.
    line.appendChild(rg); line.appendChild(out);
    return {line: line, range: rg};
  }
  function settingRow(ctx, n, r) {  // panel.html settingRow: a label and its control, one line of help under it.
    var box = el("div", "sr"), head = el("div", "srow"), o = style(ctx, "settings_view").options, ic = o.icons || {};
    box.dataset.row = fid(r);
    if (r.kind === "list") return listRow(ctx, n, r, box);
    if (r.kind === "items") return itemsRow(ctx, n, r, box);
    head.appendChild(el("span", "lbl", r.label));
    box.appendChild(head);
    if (r.kind === "toggle") {
      head.appendChild(op(switchEl(r.label, r.value), r, "set", !r.value));
    } else if (r.kind === "slider") {
      var rg = rangeEl(ctx, r, r.label, r.value);
      op(rg.range, r, "set"); rg.range.dataset.sslider = "1";
      head.appendChild(rg.line);
    } else if (r.kind === "choice") {
      head.appendChild(segEl(r.label, r.options, r.value, function (b, id) { op(b, r, "set", id); }));
    } else if (r.kind === "secret") {
      head.appendChild(el("span", "val", words(n, r.set ? "set" : "not_set")));
      if (r.set) head.appendChild(op(ib(ctx, ic.clear, words(n, "clear", {label: r.label}), {sure: "clear:" + r.setting}), r, "clear"));
      var sf = el("input", "fld s-fld"); sf.type = "password"; sf.autocomplete = "off"; sf.maxLength = o.field_max || 2000;
      sf.dataset.fid = fid(r); sf.value = draft(ctx, sf.dataset.fid, ""); sf.placeholder = words(n, "secret");
      sf.setAttribute("aria-label", r.label);
      var sl = el("div", "srow s-edit"); sl.appendChild(sf);
      sl.appendChild(op(ib(ctx, ic.save, words(n, "save", {label: r.label}), {sread: sf.dataset.fid}), r, "secret"));
      box.appendChild(sl);
    } else if (r.kind === "hotkey") {  // A key (REQ-0032): a keycap; clicked, it waits for the key pressed (hud.js
      // hotkeyKey), which shows on it; its check icon saves it, as a text value saves (keys alone act as nobody).
      var hk = el("input", "fld s-fld s-kbd"); hk.type = "text"; hk.readOnly = true; hk.autocomplete = "off";
      hk.spellcheck = false; hk.dataset.fid = fid(r); hk.dataset.hotkey = "1"; hk.dataset.was = r.value;
      hk.value = draft(ctx, hk.dataset.fid, r.value); hk.setAttribute("aria-label", r.label);
      var hl = el("div", "srow s-edit"); hl.appendChild(hk);
      hl.appendChild(op(ib(ctx, ic.save, words(n, "save", {label: r.label}), {sread: hk.dataset.fid}), r, "set"));
      box.appendChild(hl);
    } else {  // value: a text field, saved by its check icon (keys alone act as nobody on the HUD).
      var f = el("input", "fld s-fld"); f.type = "text"; f.autocomplete = "off"; f.spellcheck = false;
      f.maxLength = o.field_max || 2000; f.dataset.fid = fid(r); f.value = draft(ctx, f.dataset.fid, r.value);
      if (r.placeholder) f.placeholder = r.placeholder;
      f.setAttribute("aria-label", r.label);
      var line = el("div", "srow s-edit"); line.appendChild(f);
      line.appendChild(op(ib(ctx, ic.save, words(n, "save", {label: r.label}), {sread: f.dataset.fid}), r, "set"));
      box.appendChild(line);
    }
    (r.acts || []).forEach(function (a) {  // The setting's own controls (the Voice page's Play), as a list row's.
      head.appendChild(ib(ctx, a.icon, a.label, {sact: a.id, sop: "run", setting: r.setting}));  // Not a field's.
    });
    if (r.status) {  // Its status line under it (the Voice page's state, diagnostics), looked as the state says.
      var st = el("div", "rs", r.status.text); st.dataset.state = r.status.state; st.setAttribute("role", "status");
      look(ctx, st, "settings_view", r.status.state);
      box.appendChild(st);
    }
    if (r.help) box.appendChild(el("div", "help", r.help));
    return box;
  }
  function listRow(ctx, n, r, box) {  // panel.html listRow and listForm: its rows, each with edit and remove, and add.
    var ui = ctx.view.settings_ui || {}, ic = style(ctx, "settings_view").options.icons || {};
    box.appendChild(el("div", "lbl", r.label));
    r.rows.forEach(function (row, i) {
      var line = el("div", "lr"), tx = el("span", "tx", row.label);
      line.appendChild(tx);
      if (row.text) line.appendChild(el("span", "val", row.text));
      (row.acts || []).forEach(function (a) {  // The row's own controls (a linked host's Set up, panel.html:2132).
        var b = ib(ctx, a.icon, a.label + " " + row.label, {sact: a.id, srow: String(i), slabel: row.label});
        op(b, r, "run"); line.appendChild(b);
      });
      line.appendChild(ib(ctx, ic.edit, words(n, "edit", {row: row.label}), {sform: r.setting, srow: String(i)}));
      var rm = ib(ctx, ic.remove, words(n, "remove", {row: row.label}), {sure: "remove:" + r.setting + ":" + i});
      op(rm, r, "remove"); rm.dataset.srow = String(i); rm.dataset.slabel = row.label;
      line.appendChild(rm);
      box.appendChild(line);
      if (row.status) {  // Its status under it (panel.html:2142-2147), looked as the state says.
        var st = el("div", "rs", row.status.text); st.dataset.state = row.status.state; st.setAttribute("role", "status");
        look(ctx, st, "settings_view", row.status.state);
        box.appendChild(st);
      }
      if (ui.form && ui.form.setting === r.setting && ui.form.row === i) box.appendChild(listForm(ctx, n, r, i));
    });
    if (!r.rows.length) box.appendChild(el("div", "help", words(n, "none")));
    if (ui.form && ui.form.setting === r.setting && ui.form.row === null) box.appendChild(listForm(ctx, n, r, null));
    box.appendChild(ib(ctx, ic.add, words(n, "add", {label: r.label}), {sform: r.setting, srow: ""}));
    if (r.help) box.appendChild(el("div", "help", r.help));
    return box;
  }
  function itemsRow(ctx, n, r, box) {  // A live list (Modes and captures, Kept items; Synapse_Overlay settings_panel.py
    // items): each line its name (the current one marked), its icon (a locked mode's lock) and words, its own controls
    // as icons named by their tooltips (one marked sure asks once on itself), and a form for its fields (a name).
    var ui = ctx.view.settings_ui || {}, o = style(ctx, "settings_view").options, ic = o.icons || {};
    box.appendChild(el("div", "lbl", r.label));
    r.items.forEach(function (it, i) {
      var line = el("div", "lr li" + (it.current ? " cur" : "")), tx = el("span", "tx");
      if (it.current) { line.setAttribute("aria-current", "true"); tx.appendChild(el("span", "cl-mark", o.current_mark || "")); }
      tx.appendChild(document.createTextNode(it.label));
      line.appendChild(tx);
      if (it.icon) { var li = icSpan(ctx, it.icon); li.classList.add("li-ic"); li.title = words(n, "locked"); line.appendChild(li); }
      line.appendChild(el("span", "val", it.text || ""));
      (it.acts || []).forEach(function (a) {
        var key = it.key !== undefined ? String(it.key) : String(i);  // Its own identity (a kept item's id), else its place.
        var data = {sact: a.id, srow: String(i), slabel: it.label, stext: it.text || ""};
        if (it.key !== undefined) data.skey = key;
        if (it.seen !== undefined) data.sseen = String(it.seen);  // The ids its Delete covers (a kept session or All).
        // Armed on that line, wherever it moves, and on those ids: a reload that changes them drops the arm.
        if (a.sure) data.sure = "items:" + r.setting + ":" + (r.field || "") + ":" + key + ":" + (it.seen !== undefined ? String(it.seen) : "") + ":" + a.id;
        var b = ib(ctx, a.icon, a.label + " " + it.label, data);
        op(b, r, "run"); line.appendChild(b);
      });
      if (it.fields) line.appendChild(ib(ctx, ic.edit, words(n, "edit", {row: it.label}), {sform: r.setting, srow: String(i)}));
      box.appendChild(line);
      if (it.status) {  // Its last check's line (a kept delete's after-check), looked as the state says.
        var st = el("div", "rs", it.status.text); st.dataset.state = it.status.state; st.setAttribute("role", "status");
        look(ctx, st, "settings_view", it.status.state);
        box.appendChild(st);
      }
      if (it.fields && ui.form && ui.form.setting === r.setting && ui.form.row === i)
        box.appendChild(listForm(ctx, n, {setting: r.setting, label: r.label, rows: r.items, fields: []}, i));
    });
    if (r.status) {
      var rs = el("div", "rs", r.status.text); rs.dataset.state = r.status.state; rs.setAttribute("role", "status");
      look(ctx, rs, "settings_view", r.status.state);
      box.appendChild(rs);
    }
    if (r.help) box.appendChild(el("div", "help", r.help));
    return box;
  }
  function listForm(ctx, n, r, i) {  // A new row's or row i's fields; Save sends them all, Cancel shuts it.
    var form = el("div", "lf"), row = i === null ? null : r.rows[i], ic = style(ctx, "settings_view").options.icons || {};
    var fields = row ? row.fields : r.fields;
    fields.forEach(function (f) {
      var id = "f:" + r.setting + ":" + (i === null ? "new" : i) + ":" + f.name, v = draft(ctx, id, f.value);
      var line = el("div", "srow"); line.appendChild(el("span", "lbl", f.label));
      if (f.kind === "toggle") {
        var t = switchEl(f.label, !!v); t.dataset.sdraft = id; t.dataset.value = JSON.stringify(!v); line.appendChild(t);
      } else if (f.kind === "choice") {
        line.appendChild(segEl(f.label, f.options, v, function (b, oid) { b.dataset.sdraft = id; b.dataset.value = JSON.stringify(oid); }));
      } else if (f.kind === "slider") {
        var rg = rangeEl(ctx, f, f.label, v === null || v === undefined ? f.min : v); rg.range.dataset.fid = id; line.appendChild(rg.line);
      } else if (f.kind === "secret") {  // panel.html:2085-2097: typed to set, empty keeps it; cleared on its own.
        var sx = el("input", "fld s-fld"); sx.type = "password"; sx.autocomplete = "off"; sx.dataset.fid = id;
        sx.value = draft(ctx, id, ""); sx.placeholder = words(n, f.set ? "secret_kept" : "not_set");
        sx.setAttribute("aria-label", f.label); line.appendChild(sx);
        if (row && f.set) {
          var cl = ib(ctx, ic.clear, words(n, "clear", {label: f.label}), {sure: "clear:" + r.setting + ":" + i + "." + f.name});
          op(cl, r, "clear"); cl.dataset.field = f.name; cl.dataset.srow = String(i); cl.dataset.slabel = row.label;
          line.appendChild(cl);
        }
      } else {
        var x = el("input", "fld s-fld"); x.type = "text"; x.dataset.fid = id; x.value = v === null || v === undefined ? "" : v;
        x.setAttribute("aria-label", f.label); line.appendChild(x);
      }
      line.dataset.sfield = f.name; line.dataset.sfid = id;
      form.appendChild(line);
    });
    var acts = el("div", "acts");
    var save = ib(ctx, ic.save, words(n, "save", {label: r.label}), {sformsave: "1"});
    op(save, r, i === null ? "add" : "edit");
    if (i !== null) { save.dataset.srow = String(i); save.dataset.slabel = row.label; }
    acts.appendChild(save);
    acts.appendChild(ib(ctx, ic.cancel, words(n, "cancel"), {scancel: "1"}));
    form.appendChild(acts);
    return form;
  }
  function groupRows(ctx, n, g) {  // A group's rows; help several rows share is said once at its foot (panel.html:2949).
    var seen = {}, shared = [], out = [];
    g.rows.forEach(function (r) { if (r.help) (seen[r.help] = seen[r.help] || []).push(r.label); });
    Object.keys(seen).forEach(function (t) { if (seen[t].length > 1) shared.push(t); });
    g.rows.forEach(function (r) {
      var row = settingRow(ctx, n, Object.assign({}, r, {help: shared.indexOf(r.help) >= 0 ? undefined : r.help}));
      row.dataset.text = (g.label + " " + r.label + " " + (r.help || "")).toLowerCase();
      out.push(row);
    });
    if (g.note) {  // A line code says under the group (the hotkeys' note: another program holds a key).
      var gn = el("div", "sg-note", g.note); gn.setAttribute("role", "status");
      gn.dataset.text = (g.label + " " + g.note).toLowerCase();
      out.push(gn);
    }
    if (g.reset) {  // Back to the defaults, asked once (the overlay's hotkeys foot, panel.html:2971-2981).
      var foot = el("div", "sr"), line = el("div", "srow"), ic = style(ctx, "settings_view").options.icons || {};
      line.appendChild(el("span", "lbl", g.reset.label));
      var b = ib(ctx, ic.reset, g.reset.tip, {sure: "reset:" + g.id});
      b.dataset.sop = "reset"; b.dataset.setting = g.id;
      line.appendChild(b); foot.appendChild(line);
      foot.dataset.text = (g.label + " " + g.reset.label).toLowerCase();
      out.push(foot);
    }
    shared.forEach(function (t) {
      var note = el("div", "sg-note", seen[t].length === g.rows.length ? t : t + " (" + seen[t].join(", ") + ")");
      note.dataset.text = (g.label + " " + t).toLowerCase();
      out.push(note);
    });
    return out;
  }
  function settings(ctx, n) {
    var page = ctx.model.settings || {groups: [], warnings: []}, ui = ctx.view.settings_ui || {};
    var o = style(ctx, "settings_view").options, win = o.window || {}, fr = ctx.view.frame;
    ctx.settingsNode = n;
    // As wide and high as its window (style options.window, Synapse_Overlay layouts/desk.json settings-window), inside
    // the screen's work area once the host has said where it is.
    var w = win.width || 1100, h = win.height || 800, inset = win.inset || 0;
    if (fr && fr.width) w = Math.min(w, Math.max(320, fr.width - 2 * inset));
    if (fr && fr.height) h = Math.min(h, Math.max(240, fr.height - (fr.y || 0) - inset));
    if (fr && fr.size) { w = fr.size.width; h = fr.size.height; }  // The size the owner gave it by its corner, kept.
    if (ctx.dock) { ctx.dock.classList.add("swin-dock"); ctx.dock.style.setProperty("width", w + "px"); ctx.dock.style.setProperty("height", h + "px"); }
    var groups = page.groups, q = String(ui.q || "").trim().toLowerCase();
    var wide = w >= (win.wide_min || 720) && groups.length > 1;
    var chosen = groups.filter(function (g) { return g.id === ui.group; })[0] || groups[0];
    var root = el("div", "swin" + (wide ? " wide" : " narrow") + (q ? " finding" : ""));
    var find = el("input", "fld sfind"); find.type = "text"; find.autocomplete = "off"; find.spellcheck = false;
    find.maxLength = o.find_max || 120; find.placeholder = words(n, "find"); find.setAttribute("aria-label", words(n, "find"));
    find.dataset.fid = "find"; find.dataset.find = "1"; find.value = ui.q || "";
    if (ctx.tbar) {  // In the bar, as the mocks have it, with the trail after the title (panel.html:3015-3019, 3081-3088).
      var crumbs = el("span", "crumbs"), grp = ctx.tbar.querySelector(".grp");
      var trail = q ? [words(n, "find_trail", {q: ui.q.trim()})] : wide && chosen ? [chosen.label] : [];
      trail.forEach(function (t) { crumbs.appendChild(el("span", "sep", "›")); crumbs.appendChild(el("span", "crumb", t)); });
      ctx.tbar.insertBefore(crumbs, grp); ctx.tbar.insertBefore(find, grp);
    }
    var warns = el("div", "s-warns");
    (page.warnings || []).forEach(function (x) {
      warns.appendChild(el("div", "s-warn", x.kind === "refused" ? words(n, "refused", {reason: x.reason}) : words(n, "bad", {reasons: x.reasons})));
    });
    var main = el("div", "sw-main"), shownAny = false;
    if (!ctx.tbar) main.appendChild(find);
    main.appendChild(warns);
    if (wide && chosen && !q) {
      var hd = el("div", "sw-head"); hd.appendChild(el("div", "sw-ht", chosen.label));
      if (chosen.description) hd.appendChild(el("div", "sw-hd", chosen.description));
      main.appendChild(hd);
    }
    groups.forEach(function (g) {
      var sec = el("section", "sg"), rows = groupRows(ctx, n, g), any = false;
      sec.dataset.group = g.id;
      rows.forEach(function (r) { var hit = !q || r.dataset.text.indexOf(q) >= 0; r.hidden = !hit; any = any || hit; });
      var open = q ? any : wide ? g === chosen : !!(ui.open || {})[g.id];
      if (!wide || q) {  // A card's head: its name and status chip (narrow), or its name over its matches (finding).
        var hdr = el(wide ? "div" : "button", "sg-h");
        if (!wide) { hdr.type = "button"; hdr.dataset.sfold = g.id; hdr.setAttribute("aria-expanded", String(open)); hdr.title = g.summary; }
        var ti = icon(ctx, g.icon); if (ti && !wide) { var tsp = el("span", "ic"); tsp.appendChild(ti); hdr.appendChild(tsp); }
        hdr.appendChild(el("span", "t", g.label));
        if (!wide && g.status) hdr.appendChild(el("span", "sg-chip", g.status));
        sec.appendChild(hdr);
      }
      var body = el("div", "sg-b"); rows.forEach(function (r) { body.appendChild(r); });
      body.hidden = !open; sec.appendChild(body);
      sec.hidden = wide ? !open : (q && !any);
      if (!sec.hidden) shownAny = true;
      main.appendChild(sec);
    });
    if (q && !shownAny) main.appendChild(el("div", "help", words(n, "nothing")));
    if (wide) {
      var nav = el("nav", "sw-nav"), list = el("div", "sw-list");
      nav.setAttribute("aria-label", words(n, "groups"));
      groups.forEach(function (g) {
        var b = el("button", "sw-g"); b.type = "button"; b.dataset.sgroup = g.id;
        b.setAttribute("aria-current", String(g === chosen && !q)); if (g.status) b.title = g.status;
        var sp = el("span", "ic"), gi = icon(ctx, g.icon); if (gi) sp.appendChild(gi);
        b.appendChild(sp); b.appendChild(el("span", "t", g.label)); list.appendChild(b);
      });
      nav.appendChild(list); nav.appendChild(el("div", "sw-foot", words(n, "foot")));
      root.appendChild(nav);
    }
    root.appendChild(main);
    return root;
  }

  // ---- the launcher (REQ-0049, Synapse_Overlay panel.html buildLauncher): the search field, then the commands the
  // host gave (view.values, core/launcher.py) under their groups' names, narrowed to those whose name or group holds
  // what is typed (any case); the highlighted row is the page's (view.launcher_ui, hud.js). A row's click is reported
  // (data-lentry), never acted on here; Enter and Escape are hud.js's.

  function launcherRows(page, q) {
    var s = String(q || "").trim().toLowerCase(), out = [];
    ((page || {}).groups || []).forEach(function (g) {
      (g.entries || []).forEach(function (e) {
        var hit = !s || e.label.toLowerCase().indexOf(s) >= 0 || g.label.toLowerCase().indexOf(s) >= 0;
        if (hit) out.push({group: g, entry: e});
      });
    });
    return out;
  }

  function launcher(ctx, n) {
    var page = (ctx.view.values || {})[n.id] || {groups: [], words: {}}, w = page.words || {};
    var ui = ctx.view.launcher_ui || {q: "", sel: 0};
    if (ctx.dock) ctx.dock.classList.add("ln-dock");
    var root = el("div", "ln"); root.setAttribute("role", "group"); root.setAttribute("aria-label", n.label);
    if (page.notice) {
      var nt = el("div", "ln-warn", page.notice); nt.setAttribute("role", "alert"); root.appendChild(nt);
    }
    var s = el("input", "ln-search"); s.type = "text"; s.autocomplete = "off"; s.spellcheck = false;
    s.placeholder = w.search || ""; s.setAttribute("aria-label", w.search_label || w.search || "");
    s.dataset.fid = "ln:" + n.id; s.dataset.lsearch = n.id; s.value = ui.q || "";
    root.appendChild(s);
    var list = el("div", "ln-list"); list.setAttribute("role", "listbox");
    var rows = launcherRows(page, ui.q), sel = Math.min(ui.sel || 0, Math.max(0, rows.length - 1)), last = null;
    rows.forEach(function (r, i) {
      if (r.group !== last) { last = r.group; list.appendChild(el("div", "ln-grp", r.group.label)); }
      var b = el("button", "ln-row" + (i === sel ? " sel" : "")); b.type = "button"; b.tabIndex = -1;
      b.setAttribute("role", "option"); b.setAttribute("aria-selected", String(i === sel));
      if (r.entry.current) b.setAttribute("aria-current", "true");
      b.dataset.lentry = r.entry.id; b.dataset.llabel = r.entry.label;
      var ic = el("span", "ln-ic"), img = icon(ctx, r.entry.icon); if (img) ic.appendChild(img);
      b.appendChild(ic); b.appendChild(el("span", "ln-tx", r.entry.label));
      if (r.entry.runs) b.appendChild(el("small", "ln-runs", r.entry.runs));
      list.appendChild(b);
    });
    if (!rows.length) list.appendChild(el("div", "ln-none", w.none || ""));
    root.appendChild(list);
    return root;
  }

  // ---- the Layout panel (Synapse_Overlay's Layout menu panel, control.py _layout and panel.html itemsRow): one card
  // per group from the layouts store (model.layouts); a line's controls are icons named by their tooltip, else their
  // word; every control's click is reported (data-lact) with its control, line index and label, never acted on here.

  function layoutList(ctx, n) {
    var page = ctx.model.layouts || {groups: []}, o = style(ctx, "layout_list").options, win = o.window || {};
    var fr = ctx.view.frame, ic = o.icons || {};
    // As wide as panel-width (style options.window) and at most max_height tall, never taller than the room below
    // where it sits on the screen's work area (as the settings window), so it scrolls rather than covering the dock.
    var w = win.width || 420, h = null, most = win.max_height || 640, inset = win.inset || 0;
    if (fr && fr.room) most = Math.min(most, Math.max(160, fr.room - inset));
    if (fr && fr.size) { w = fr.size.width; h = fr.size.height; }  // The size the owner gave it by its corner, kept.
    if (ctx.dock) {
      ctx.dock.classList.add("lp-dock"); ctx.dock.style.setProperty("width", w + "px");
      if (h) ctx.dock.style.setProperty("height", h + "px");
      else ctx.dock.style.setProperty("max-height", most + "px");
    }
    var root = el("div", "lp"); root.setAttribute("role", "group"); root.setAttribute("aria-label", n.label);
    if (page.notice) { var nt = el("div", "lp-warn", page.notice); nt.setAttribute("role", "alert"); root.appendChild(nt); }
    if (page.warning) root.appendChild(el("div", "lp-warn", page.warning));
    if (page.hint) root.appendChild(el("div", "lp-hint", page.hint));
    (page.groups || []).forEach(function (g) {
      var card = el("section", "lp-card"); card.dataset.group = g.id;
      card.appendChild(el("div", "lp-h", g.label));
      g.rows.forEach(function (r) {
        var box = el("div", "lp-row"); box.dataset.lrows = r.control;  // Not data-control: that is the title bar's.
        if (r.kind === "toggle") {
          var line = el("div", "lp-line"); line.appendChild(el("span", "lbl", r.label));
          var t = el("button", "tg" + (r.value ? " on" : "")); t.type = "button";
          t.setAttribute("role", "switch"); t.setAttribute("aria-checked", String(!!r.value)); t.setAttribute("aria-label", r.label);
          t.dataset.lact = "set"; t.dataset.lcontrol = r.control; t.dataset.llabel = r.label; t.dataset.value = JSON.stringify(!r.value);
          line.appendChild(t); box.appendChild(line); card.appendChild(box);
          return;
        }
        // An items row's name is not said again under a card of the same name, nor over its one line of that name
        // (panel.html: "Save as new layout" said once, the owner 2026-11-12).
        var named = r.label === g.label || (r.items.length === 1 && r.items[0].label === r.label);
        if (!named) box.appendChild(el("div", "lbl lp-l", r.label));
        r.items.forEach(function (it, i) {
          var line = el("div", "lp-line lr"); if (it.current) line.setAttribute("aria-current", "true");
          line.appendChild(el("span", "tx", it.label));
          if (it.text) line.appendChild(el("span", "val", it.text));
          (it.acts || []).forEach(function (a) {
            var name = a.label + " " + it.label, b = el("button", "ib lp-ib"); b.type = "button";
            b.title = name; b.setAttribute("aria-label", name);
            b.dataset.lact = a.id; b.dataset.lcontrol = r.control; b.dataset.lrow = String(i); b.dataset.llabel = it.label;
            var icn = ic[a.id] ? icon(ctx, ic[a.id]) : null;
            if (icn) b.appendChild(icn); else { b.classList.add("lp-word"); b.appendChild(el("span", null, a.label)); }
            line.appendChild(b);
          });
          box.appendChild(line);
        });
        card.appendChild(box);
      });
      root.appendChild(card);
    });
    return root;
  }

  // ---- the Lights panel (Synapse_Overlay's Lights menu panel, control.py _lights and panel.html settingRow): the PC
  // lights card from model.lights, a switch or slider per row with its help line under it. A switch's click and the
  // slider's release are reported (data-lact set, data-lcontrol) with the value, never acted on here.

  function lightsPanel(ctx, n) {
    var page = ctx.model.lights || {groups: []}, o = style(ctx, "light_list").options, win = o.window || {};
    var fr = ctx.view.frame, w = win.width || 420, h = null, most = win.max_height || 640, inset = win.inset || 0;
    if (fr && fr.room) most = Math.min(most, Math.max(160, fr.room - inset));
    if (fr && fr.size) { w = fr.size.width; h = fr.size.height; }  // The size the owner gave it by its corner, kept.
    if (ctx.dock) {
      ctx.dock.classList.add("lp-dock"); ctx.dock.style.setProperty("width", w + "px");
      if (h) ctx.dock.style.setProperty("height", h + "px");
      else ctx.dock.style.setProperty("max-height", most + "px");
    }
    var root = el("div", "lp"); root.setAttribute("role", "group"); root.setAttribute("aria-label", n.label);
    if (page.notice) { var nt = el("div", "lp-warn", page.notice); nt.setAttribute("role", "alert"); root.appendChild(nt); }
    if (page.hint) root.appendChild(el("div", "lp-hint", page.hint));
    (page.groups || []).forEach(function (g) {
      var card = el("section", "lp-card"); card.dataset.group = g.id;
      card.appendChild(el("div", "lp-h", g.label));
      g.rows.forEach(function (r) {
        var box = el("div", "lp-row"), line = el("div", "lp-line"); box.dataset.lrows = r.control;
        line.appendChild(el("span", "lbl", r.label));
        if (r.kind === "toggle") {
          var t = switchEl(r.label, r.value);
          t.dataset.lact = "set"; t.dataset.lcontrol = r.control; t.dataset.llabel = r.label; t.dataset.value = JSON.stringify(!r.value);
          line.appendChild(t);
        } else {
          var rg = rangeEl(ctx, r, r.label, r.value);
          rg.range.dataset.lslider = "1"; rg.range.dataset.lcontrol = r.control; rg.range.dataset.llabel = r.label;
          line.appendChild(rg.line);
        }
        box.appendChild(line);
        if (r.help) box.appendChild(el("div", "lp-help", r.help));
        card.appendChild(box);
      });
      root.appendChild(card);
    });
    return root;
  }

  // ---- the stack monitor panel (REQ-0033), drawn from the page the model carries (model.monitor, core/monitor.py), as
  // Synapse_Overlay's panel parts (panel.html tabsBlock, sectionBlock, tilesBlock, rowsBlock): the time of the last
  // read, the tab bar with counts, then the chosen tab's cards. The chosen tab is the page's own (view.monitor_ui),
  // kept while the window is shut and opened again, and the first tab after a restart (monitor.py tab, in memory).

  function monitorTiles(ctx, tiles) {
    var o = style(ctx, "monitor_view").options, g = el("div", "mo-tiles");
    tiles.forEach(function (t) {
      var c = el("div", "mo-tile" + (t.tone ? " t-" + t.tone : ""));
      c.appendChild(el("div", "lb", t.label));
      c.appendChild(el("div", "v", t.value));
      if (t.sub) c.appendChild(el("div", "sb", t.sub));
      if (typeof t.progress === "number") {
        var m = el("div", "m"), f = el("i");
        f.style.width = Math.round(t.progress * 100) + "%";
        f.className = t.progress >= (o.meter_high || 0.9) ? "hi" : t.progress >= (o.meter_mid || 0.75) ? "mid" : "";
        m.appendChild(f); c.appendChild(m);
      }
      g.appendChild(c);
    });
    return g;
  }
  function monitorRows(ctx, card, rows) {
    var box = el("div", "mo-rows");
    rows.forEach(function (r, i) {
      var row = el("div", "mo-rw" + (r.tone ? " t-" + r.tone : "")), tx = el("div", "tx");
      tx.appendChild(el("div", "nm", r.label));
      if (r.sub) tx.appendChild(el("div", "sb", r.sub));
      row.appendChild(tx);
      if (r.state) row.appendChild(el("span", "chip" + (r.tone ? " t-" + r.tone : ""), r.state));
      (r.acts || []).forEach(function (a) {  // Its own controls (Restart, Unload, Logs, Show), compact icons.
        var tip = a.label + " " + r.label;
        var b = el("button", "ib"); b.type = "button"; b.title = tip; b.setAttribute("aria-label", tip);
        b.dataset.mact = a.id; b.dataset.mcard = card; b.dataset.mrow = i; b.dataset.mlabel = r.label;
        if (a.tab) b.dataset.mgo = a.tab;  // Logs: the page shows that tab as it asks.
        var ic = icon(ctx, a.icon);
        if (ic) b.appendChild(ic); else b.appendChild(el("span", "sl-word", a.label));
        row.appendChild(b);
      });
      box.appendChild(row);
    });
    return box;
  }
  function monitorActs(ctx, card, acts) {  // A card's heading controls (Connect, Open T3, Check, Apply the filter).
    var box = el("span", "mo-acts");
    (acts || []).forEach(function (a) {
      var b = el("button", "ib"); b.type = "button"; b.title = a.label; b.setAttribute("aria-label", a.label);
      b.dataset.mcact = a.id; b.dataset.mcard = card;
      var ic = icon(ctx, a.icon);
      if (ic) b.appendChild(ic); else b.appendChild(el("span", "sl-word", a.label));
      box.appendChild(b);
    });
    return box;
  }
  // A logs card's Source, Lowest level, Search and Pause (Synapse_Overlay monitor.py _logs_card): what the host
  // applied last, under what the owner has picked or typed since (view.monitor_ui.logs, the search box's draft) until
  // Apply the filter sends them.
  function monitorLogs(ctx, card, c) {
    var ui = ctx.view.monitor_ui || {}, mine = (ui.logs || {})[card] || {}, drafts = (ctx.view.settings_ui || {}).drafts || {};
    var box = el("div", "mo-logs"), fid = "mlog:" + card + ":search";
    [["source", "source"], ["level", "level"]].forEach(function (k) {
      var spec = c[k[0]], value = mine[k[0]] !== undefined ? mine[k[0]] : spec.value;
      var line = el("div", "mo-ctl"), o = el("span", "mo-opts"); line.appendChild(el("span", "lb", spec.label));
      o.setAttribute("role", "radiogroup"); o.setAttribute("aria-label", spec.label);
      spec.options.forEach(function (x) {
        var s = el("span", x.id === value ? "on" : "", x.label);
        s.setAttribute("role", "radio"); s.setAttribute("aria-checked", String(x.id === value));
        s.dataset.mlog = k[1]; s.dataset.mcard = card; s.dataset.value = JSON.stringify(x.id);
        o.appendChild(s);
      });
      line.appendChild(o); box.appendChild(line);
    });
    var sl = el("div", "mo-ctl"), i = el("input", "mo-fld");
    sl.appendChild(el("span", "lb", c.search.label));
    i.type = "text"; i.maxLength = c.search.max; i.dataset.fid = fid; i.setAttribute("aria-label", c.search.label);
    i.value = Object.prototype.hasOwnProperty.call(drafts, fid) ? drafts[fid] : c.search.value || "";
    sl.appendChild(i); box.appendChild(sl);
    var paused = mine.paused !== undefined ? mine.paused : c.pause.value;
    var pl = el("div", "mo-ctl"), sw = el("button", "mo-sw" + (paused ? " on" : ""));
    sw.type = "button"; sw.setAttribute("role", "switch"); sw.setAttribute("aria-checked", String(paused));
    sw.setAttribute("aria-label", c.pause.label); sw.dataset.mlog = "paused"; sw.dataset.mcard = card;
    sw.dataset.value = JSON.stringify(!paused); sw.appendChild(el("i"));
    pl.appendChild(el("span", "lb", c.pause.label)); pl.appendChild(sw); box.appendChild(pl);
    return box;
  }
  function monitorBlocks(ctx, card, id, blocks) {
    blocks.forEach(function (b) {
      if (b.tiles) card.appendChild(monitorTiles(ctx, b.tiles));
      else if (b.rows) card.appendChild(monitorRows(ctx, id, b.rows));
      else if (b.logs) card.appendChild(monitorLogs(ctx, id, b.logs));
      else if (typeof b.code === "string") card.appendChild(el("pre", "mo-code", b.code));
      else card.appendChild(el("div", "mo-note" + (b.tone ? " t-" + b.tone : ""), b.text));
    });
  }
  function monitorDetail(ctx, d) {  // A thread's detail with Back to the list (Synapse_Overlay monitor.py _thread_detail).
    var card = el("section", "mo-card"), head = el("div", "mo-card-h");
    var back = el("button", "ib"); back.type = "button"; back.title = d.back; back.setAttribute("aria-label", d.back);
    back.dataset.mback = "1"; var bi = icon(ctx, "icon.back");
    if (bi) back.appendChild(bi); else back.appendChild(el("span", "sl-word", d.back));
    head.appendChild(back); head.appendChild(el("span", "t", d.title));
    if (d.acts) head.appendChild(monitorActs(ctx, d.card, d.acts));
    card.appendChild(head); card.dataset.card = d.card;
    monitorBlocks(ctx, card, d.card, d.blocks);
    return card;
  }
  function monitor(ctx, n) {
    var page = ctx.model.monitor || {tabs: []}, ui = ctx.view.monitor_ui || {};
    var o = style(ctx, "monitor_view").options, win = o.window || {}, fr = ctx.view.frame;
    // As wide and high as its window (style options.window: Synapse_Overlay's panel-width by 640), inside the screen's
    // work area once the host has said where it is, or the size the owner gave it by its corner.
    var w = win.width || 420, h = win.height || 640, inset = win.inset || 0;
    if (fr && fr.width) w = Math.min(w, Math.max(240, fr.width - 2 * inset));
    if (fr && fr.height) h = Math.min(h, Math.max(200, fr.height - (fr.y || 0) - inset));
    if (fr && fr.size) { w = fr.size.width; h = fr.size.height; }
    if (ctx.dock) { ctx.dock.classList.add("mo-dock"); ctx.dock.style.setProperty("width", w + "px"); ctx.dock.style.setProperty("height", h + "px"); }
    var root = el("div", "mo"), said = (ctx.view.values[n.id] || {}).notice;
    root.appendChild(el("div", "mo-sub", page.updated || ""));
    if (said) { var nt = el("p", "mo-note t-hint", said); nt.setAttribute("role", "status"); root.appendChild(nt); }
    if (!page.tabs.length) { root.appendChild(el("div", "mo-note t-hint", page.all_off || "")); return root; }
    var chosen = page.tabs.filter(function (t) { return t.id === ui.tab; })[0] || page.tabs[0];
    var bar = el("div", "mo-tabs");
    bar.setAttribute("role", "tablist"); bar.setAttribute("aria-label", words(n, "tabs"));
    page.tabs.forEach(function (t) {
      var b = el("button", "mo-tab"); b.type = "button"; b.dataset.mtab = t.id;
      b.setAttribute("role", "tab"); b.setAttribute("aria-selected", String(t === chosen));
      b.appendChild(el("span", null, t.label));
      if (typeof t.count === "number") { b.appendChild(el("span", "n", String(t.count))); b.setAttribute("aria-label", t.label + ", " + t.count); }
      bar.appendChild(b);
    });
    root.appendChild(bar);
    var body = el("div", "mo-body"); body.setAttribute("role", "tabpanel"); body.dataset.tab = chosen.id;
    if (page.detail) body.appendChild(monitorDetail(ctx, page.detail));  // From any tab's row; a tab picked ends it.
    else chosen.cards.forEach(function (c) {
      if (!c.blocks.length) return;  // Nothing to say (no agent waits on the owner): the card is left out.
      var card = el("section", "mo-card"), head = el("div", "mo-card-h");
      head.appendChild(el("span", "t", c.title));
      if (c.sub) head.appendChild(el("span", "s", c.sub));
      if (c.acts) head.appendChild(monitorActs(ctx, c.id, c.acts));
      card.appendChild(head); card.dataset.card = c.id;
      monitorBlocks(ctx, card, c.id, c.blocks);
      body.appendChild(card);
    });
    root.appendChild(body);
    return root;
  }

  // A status bar readout (Synapse_Overlay panel.html readout): its label and value, the value's box at least slot
  // characters wide whatever it says (the text itself is cut to slot characters before it comes), so the bar keeps
  // its size as numbers change and a word is never cut by the box; a meter under (kept on a readout with none, so
  // they line up and keep one height).
  function readout(r, o) {
    var c = el("div", "mb-cell" + (r.tone ? " t-" + r.tone : "")), top = el("div", "top");
    if (r.tip) c.title = r.tip;
    top.appendChild(el("span", "lb", r.label));
    var v = el("span", "v", r.text);
    if (r.slot) v.style.setProperty("min-width", r.slot + "ch");
    top.appendChild(v); c.appendChild(top);
    var m = el("div", "m"), fill = el("i");
    if (typeof r.progress === "number") {
      fill.style.setProperty("width", Math.round(r.progress * 100) + "%");
      fill.className = r.progress >= o.meter_high ? "hi" : r.progress >= o.meter_mid ? "mid" : "";
    } else {
      m.classList.add("idle");
    }
    m.appendChild(fill); c.appendChild(m);
    return c;
  }
  // The stack monitor's status bars (Synapse_Overlay's monitor-bars): this PC's strip and a bar per linked host, each
  // a row of readouts, stacked from the dock's corner (the strip nearest it). Clicks pass through the dock.
  function bars(ctx, n) {
    var page = ctx.model.bars || {bars: []}, o = style(ctx, "monitor_bars").options;
    var root = el("div", "mb"), top = ctx.model.nodes[ctx.model.root] || {};
    var anchor = String(((top.settings || {}).placement || {}).anchor || "");
    root.setAttribute("role", "group"); root.setAttribute("aria-label", page.label || n.label);
    if (anchor.indexOf("bottom") === 0) root.classList.add("up");
    page.bars.forEach(function (b) {
      var row = el("div", "mb-bar"); row.dataset.bar = b.id;
      b.readouts.forEach(function (r) { row.appendChild(readout(r, o)); });
      root.appendChild(row);
    });
    return root;
  }

  // Menu and window motion from the look settings (Synapse_Overlay panel.html:997-1031): each as --menu-* and
  // --panel-* (duration, easing, from-transform, clip, origin) on the frame; reduced motion is a quick fade.
  var EASE = {smooth: "cubic-bezier(.2,.8,.2,1)", spring: "cubic-bezier(.34,1.56,.64,1)", gentle: "cubic-bezier(.45,0,.55,1)", linear: "linear"};
  var CLIP = {down: "inset(0 0 100% 0)", up: "inset(100% 0 0 0)", left: "inset(0 0 0 100%)", right: "inset(0 100% 0 0)"};
  var SHIFT = {down: [0, -1], up: [0, 1], left: [1, 0], right: [-1, 0]};
  var ORIGIN = {down: "top", up: "bottom", left: "right", right: "left"};
  function reduced(look) {
    return look.motion_reduce === "always" || (look.motion_reduce === "follow_windows" && !!window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }
  function motionVars(target, m, look, auto, prefix) {
    if (!m) return 0;
    var type = m.type, ms = m.duration_ms, fade = false;
    if (type === "none") ms = 0;
    else if (reduced(look)) { type = "fade"; ms = Math.min(ms, 100); fade = true; }
    var d = m.direction === "auto" ? auto : m.direction, s = SHIFT[d] || [0, 0];
    target.style.setProperty(prefix + "-dur", ms + "ms");
    target.style.setProperty(prefix + "-ease", EASE[m.easing] || "linear");
    target.style.setProperty(prefix + "-from", type === "glide" ? "translate(" + s[0] * 8 + "px," + s[1] * 8 + "px)" : type === "scale" ? "scale(.92)" : "none");
    target.style.setProperty(prefix + "-clip", type === "slide" ? CLIP[d] : "inset(0)");
    target.style.setProperty(prefix + "-origin", ORIGIN[d] || "top");
    target.classList.toggle("reduce-" + prefix.slice(2), fade);
    return ms;
  }

  var RENDER = {dock: dock, button: button, heading: heading, text: text, list: list, code: code, status: status,
                toggle: toggle, choice: choice, text_input: textInput, number_input: numberInput, service_list: serviceList,
                camera_list: cameraList, camera_view: cameraView, screen_list: screenList, attention: attention,
                feed: feedPanel,
                mark_box: markBox, mark_arrow: markArrow, mark_label: markLabel, mark_spot: markSpot,
                settings: settings, layouts: layoutList, lights: lightsPanel, monitor: monitor, bars: bars,
                launcher: launcher};

  function node(ctx, id) {
    var n = ctx.model.nodes[id], kind = ctx.model.kinds[n.kind], fn = kind && RENDER[kind.render];
    var e = fn ? fn(ctx, n) : el("div", "unknown", n.label);
    e.dataset.node = id; e.dataset.kind = n.kind;
    return e;
  }

  // The page changes only what differs (Synapse_Overlay changes only the key or part a change is for:
  // docs/reference/overlay-buttons/update-path.md). The drawing is built as before, then laid over what the page
  // shows: an element of the same tag (and the same data-node, data-entry or data-fid, wherever it moved among its
  // siblings) is kept and given the new one's attributes, field value and children; anything else is put in from the
  // new drawing, and what the new drawing no longer has goes. A kept element keeps its scroll, focus and hover, and a
  // motion it plays is not started again. An image or frame showing another address is put in afresh (its own load
  // handlers come with it). keep: the field being typed in (hud.js knows it), which keeps what it holds.
  function keyOf(n) {
    if (n.nodeType !== 1) return "";
    return n.getAttribute("data-node") || n.getAttribute("data-entry") || n.getAttribute("data-fid") || "";
  }
  function same(a, b) {
    if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName || keyOf(a) !== keyOf(b)) return false;
    if (a.nodeType === 1 && (a.nodeName === "IMG" || a.nodeName === "IFRAME") && a.getAttribute("src") !== b.getAttribute("src")) return false;
    return true;
  }
  function patch(old, now, keep) {
    if (old.nodeType !== 1) {
      if (old.nodeValue !== now.nodeValue) old.nodeValue = now.nodeValue;
      return;
    }
    var i, a, gone = [];
    for (i = 0; i < old.attributes.length; i++) if (!now.hasAttribute(old.attributes[i].name)) gone.push(old.attributes[i].name);
    gone.forEach(function (name) { if (name !== "style") old.removeAttribute(name); });
    for (i = 0; i < now.attributes.length; i++) {
      a = now.attributes[i];
      if (a.name !== "style" && old.getAttribute(a.name) !== a.value) old.setAttribute(a.name, a.value);
    }
    // Inline style goes through the element's style object: set as an attribute, WebView2 kept the old declaration,
    // and hud.js's next style.setProperty wrote the old width back (in the VM the Settings window drew 1100 px wide in
    // an 853 px frame and covered the screen).
    if (old.style.cssText !== now.style.cssText) old.style.cssText = now.style.cssText;
    if ((old.nodeName === "INPUT" || old.nodeName === "TEXTAREA") && old !== keep) {
      // Every field but the one typed in shows the drawing's value, so a slider moved to a refused value goes back.
      if (old.value !== now.value) old.value = now.value;
      if (old.checked !== now.checked) old.checked = now.checked;
    }
    morph(old, Array.prototype.slice.call(now.childNodes), keep);
  }
  function morph(parent, kids, keep) {
    var at = parent.firstChild;
    kids.forEach(function (k) {
      var use = null;
      if (at && same(at, k)) use = at;
      else if (keyOf(k)) {
        for (var o = at ? at.nextSibling : null; o; o = o.nextSibling) if (same(o, k)) { use = o; break; }
      }
      if (use) {
        if (use !== at) parent.insertBefore(use, at);
        else at = at.nextSibling;
        patch(use, k, keep);
      } else {
        parent.insertBefore(k, at);  // From the new drawing, with its own handlers.
      }
    });
    while (at) { var next = at.nextSibling; parent.removeChild(at); at = next; }
  }

  // The frame's own look: the theme's tokens and effects, and the layout grid's pitch (a cell, its frame and the gap;
  // the root dock's grid setting), which a row's key gap reads (draw.css), so every dock's keys sit as far apart as the
  // control dock's (Synapse_Overlay keysAsCog --kgap).
  function setup(container, model, view) {
    view.states = view.states || {}; view.values = view.values || {}; view.force = view.force || {};
    container.classList.add("hud-frame");
    container.classList.toggle("still", !!view.still);
    vars(container, model.vars);
    var grid = ((model.nodes[model.root] || {}).settings || {}).grid;
    if (grid) container.style.setProperty("--g-pitch", grid.cell + grid.frame + grid.gap + "px");
    container.dataset.theme = model.theme.id;
    flags(container, model.theme.flags);
    return {model: model, view: view, container: container};
  }

  function draw(container, model, keep) {
    var view = model.view || {};
    var ctx = setup(container, model, view);
    var look = model.look || {}, bottom = view.frame && view.frame.height && view.frame.y > view.frame.height / 2;
    motionVars(container, look.motion_menus, look, bottom ? "up" : "down", "--menu");
    motionVars(container, look.motion_panels, look, bottom ? "up" : "down", "--panel");
    var root = node(ctx, model.root);
    if (view.motion === "enter" || view.motion === "leave") root.classList.add("p-" + view.motion);  // A window opening or closing.
    var overlay = null, anchor = null, mode = null;
    if (view.menu) { overlay = menuBox(ctx, view.menu); mode = "menu"; }
    else if (view.tooltip) { overlay = tooltipBox(ctx, view.tooltip); mode = "tip"; }
    var moving = overlay && mode === "menu" && (view.menu_motion === "enter" || view.menu_motion === "leave");
    if (moving) overlay.classList.add("m-" + view.menu_motion);
    if ((model.theme.flags || {}).grain === true) {
      if (!root.classList.contains("layer")) grain(ctx, root);
      if (overlay) grain(ctx, overlay);
    }
    morph(container, overlay ? [root, overlay] : [root], keep);
    dropCams();
    root = container.firstChild;
    if (overlay) {
      overlay = root.nextSibling;
      anchor = container.querySelector('[data-node="' + CSS.escape(view.menu || view.tooltip) + '"]') || root;
      place(ctx, overlay, anchor, mode);
      if (moving && overlay.dataset.up) motionVars(overlay, look.motion_menus, look, "up", "--menu");  // Auto: away from the dock.
    }
    return {root: root, overlay: overlay};
  }

  // The tooltip window's drawing (host.py TIP_DOCK): a key's tooltip alone, from its dock's model, in a container the
  // size of the dock's frame, placed as it would be beside its key in the dock (view.tip: the key's node, and the key's
  // and its dock's boxes in that frame, page px). The dock's own window never holds it, so showing it never moves the
  // dock (docs/evidence/click-under-tooltip). Returns the tooltip's element, or null.
  function tip(container, model) {
    var view = model.view || {}, t = view.tip || {};
    var ctx = setup(container, model, view);
    var box = t.node ? tooltipBox(ctx, t.node) : null;
    if (box && (model.theme.flags || {}).grain === true) grain(ctx, box);
    morph(container, box ? [box] : [], null);
    box = container.firstChild;
    if (!box) return null;
    var c = container.getBoundingClientRect();
    place(ctx, box, null, "tip", {a: inFrame(c, t.key), dk: inFrame(c, t.dock)});
    return box;
  }
  // A box [x, y, width, height] in the frame (page px) as a client rect, for place.
  function inFrame(c, b) {
    return {left: c.left + b[0], top: c.top + b[1], width: b[2], height: b[3], right: c.left + b[0] + b[2],
            bottom: c.top + b[1] + b[3]};
  }

  // The menu window's drawing (host.py MENU_DOCK): a dock's open menu alone, from its dock's model, in a container the
  // size of the dock's frame, placed as the dock would place it beside its element (view.menu_at: the element's and its
  // dock's boxes in that frame, page px, and the bottom of the dock's title bar for the dock's own menu) and moving as
  // it would (view.menu_motion). The dock's own window never holds it, so opening a menu never moves the dock
  // (docs/evidence/menu-window). Returns the menu's element, or null.
  function menu(container, model) {
    var view = model.view || {}, at = view.menu_at || {}, look = model.look || {}, f = view.frame;
    var ctx = setup(container, model, view);
    motionVars(container, look.motion_menus, look, f && f.height && f.y > f.height / 2 ? "up" : "down", "--menu");
    var box = view.menu && at.key && at.dock ? menuBox(ctx, view.menu) : null;
    var moving = box && (view.menu_motion === "enter" || view.menu_motion === "leave");
    if (moving) box.classList.add("m-" + view.menu_motion);
    if (box && (model.theme.flags || {}).grain === true) grain(ctx, box);
    morph(container, box ? [box] : [], null);
    box = container.firstChild;
    if (!box) return null;
    var c = container.getBoundingClientRect();
    // Out of edit mode a key's right-click menu is its run menu, under the key (Synapse_Overlay's quick menu).
    var run = !view.edit && !!(model.menus[view.menu] || {}).right_click;
    place(ctx, box, null, run ? "run" : "menu", {a: inFrame(c, at.key), dk: inFrame(c, at.dock), bar: at.bar});
    if (moving && box.dataset.up) motionVars(box, look.motion_menus, look, "up", "--menu");  // Auto: away from the dock.
    return box;
  }

  // How long a motion runs (ms): none is 0, reduced motion a fade of at most 100 ms.
  function motionMs(m, look) {
    if (!m || m.type === "none") return 0;
    return reduced(look || {}) ? Math.min(m.duration_ms, 100) : m.duration_ms;
  }

  // A key pressed, named as the hotkeys record names keys (settings page hotkeys: codes, modifiers in written order,
  // needs): "Ctrl+Alt+K"; "" without one of the modifiers a key needs; null for a key a hotkey cannot end in
  // (Synapse_Overlay panel.html keyName).
  function keyName(e, k) {
    var key = Object.prototype.hasOwnProperty.call(k.codes || {}, e.code) ? k.codes[e.code] : null;
    if (!key) return null;
    var mods = (k.modifiers || []).filter(function (m) { return !!e[m[1]]; }).map(function (m) { return m[0]; });
    if (!mods.some(function (m) { return (k.needs || []).indexOf(m) >= 0; })) return "";
    return mods.concat([key]).join("+");
  }
  window.SynapseDraw = {draw: draw, keyName: keyName, tip: tip, menu: menu, morph: morph, render: RENDER, motionMs: motionMs,
                        warningOf: warningOf, pickerOf: pickerOf, launcherRows: launcherRows};
})();
