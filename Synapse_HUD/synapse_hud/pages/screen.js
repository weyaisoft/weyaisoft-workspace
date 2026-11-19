// A screen's page (Synapse_Overlay screens/page/screen.js). Asks /screen/state each second with its serial and token,
// draws the parts turned on for this screen (one tab each) in the theme in use, with A- and A+ for its own text size,
// full screen on request, and the tilt correction for its lettering. In Synapse Screen (state full_screen true or false,
// not null) the PC sets full screen from the screen's Full screen switch: no key for it here. Every word is the state's
// (the screen list's page words). Built from DOM nodes with textContent only.
// The Camera tab keeps one picture element while its stream address is unchanged, so drawing the page again does not
// reconnect it; leaving the tab ends the stream. The Feed uses the same poll and only receives changed entries.
(function () {
  "use strict";
  var Q = new URLSearchParams(location.search), SERIAL = Q.get("s") || "", TOKEN = Q.get("t") || "";
  var root = document.getElementById("root");
  var TOKENVAR = /^--t-[a-z0-9-]{1,40}$/;
  var cam = null;  // The Camera tab's picture, kept across draws.
  var S = null, shown = "", boot = 0, lost = false, tab = "", said = null, saidBad = false, saidUntil = 0;
  var explanation = null, explanationRequest = null, explanationRetryAt = 0;
  var quiz = null, quizRequest = null, quizWrite = false, quizReadAt = 0;
  var clearArmed = false, armedAt = 0;  // The Deck's Clear Feed, tapped once: a next tap on it within clear_arm_s
  // clears; any other tap, a tab change, the quiz controls going or the time passing drops the question.
  var ownerProof = "", ownerHeader = {}, openHst = "";
  var reloading = false;
  try {
    var granted = new URLSearchParams(String(location.hash || "").replace(/^#/, "")).get("owner");
    var ownerKey = "synapse.quiz.owner." + SERIAL;
    ownerProof = granted || sessionStorage.getItem(ownerKey) || "";
    if (granted && /^[0-9a-f]{64}$/.test(granted)) {
      sessionStorage.setItem(ownerKey, granted);
      history.replaceState(null, "", location.pathname + location.search);
    }
  } catch (e) { /* If storage is blocked, the launch fragment still works. */ }
  if (/^[0-9a-f]{64}$/.test(ownerProof)) ownerHeader["X-Synapse-Quiz-Owner"] = ownerProof;
  var stateRequest = 0, appliedRequest = 0, appliedSnapshot = 0, discardThrough = 0;
  try { tab = localStorage.getItem("synapse.tab." + SERIAL) || ""; } catch (e) { /* storage blocked: first tab */ }
  if (Q.get("view")) tab = Q.get("view");  // Synapse Screen's notification opens the Attention view (issue 335).

  function W(key, name) {
    var t = String(((S && S.words) || {})[key] || "");
    return name === undefined ? t : t.split("{name}").join(name);
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function btn(cls, text, label, go) {
    var b = el("button", cls, text);
    b.type = "button";
    if (label) b.setAttribute("aria-label", label);
    b.addEventListener("click", go);
    return b;
  }

  // The theme: its tokens as CSS variables, only --t-* names, each a plain value.
  function applyStyle(s) {
    var r = document.documentElement.style;
    Object.keys(s || {}).forEach(function (k) {
      var v = s[k];
      if (TOKENVAR.test(k) && typeof v === "string" && v.length < 400 && !/[;{}<>]/.test(v)) r.setProperty(k, v);
    });
  }
  function applySize(pct) {
    var k = Math.min(3, Math.max(0.5, (Number(pct) || 100) / 100));
    root.style.setProperty("--k", String(k));
    // The height in px from innerHeight, not only the stylesheet's 100dvh: the Fire's Silk kept a stale dvh on the
    // zoomed #root after going full screen (Synapse_Overlay, 2026-11-12). draw() runs this on every resize.
    root.style.height = (window.innerHeight / k) + "px";
    var w = window.innerWidth / k;
    root.dataset.narrow = w < 620 ? "2" : w < 980 ? "1" : "0";
    root.dataset.tiny = w < 300 ? "1" : "0";
    return k;
  }

  // Tilt: each run of text is drawn through the inverse of the screen's lean about its own baseline (stretched up by
  // 1/cos, widened towards its top, the eye three screen heights away). Boxes and keys are not transformed, so taps
  // land where they look.
  function applyTilt(deg, k) {
    root.style.removeProperty("--tilt-s");
    if (!(deg > 0)) return;
    var a = deg * Math.PI / 180, s = 1 / Math.cos(a), d = 3 * window.innerHeight / k, p = Math.sin(a) / d;
    var m = "matrix3d(1,0,0,0,0," + s.toFixed(5) + ",0," + p.toExponential(5) + ",0,0,1,0,0,0,0,1)";
    root.style.setProperty("--tilt-s", s.toFixed(5));
    var walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), runs = [], n;
    while ((n = walk.nextNode())) if (n.nodeValue.trim()) runs.push(n);
    runs.forEach(function (t) {
      var words = document.createDocumentFragment();
      t.nodeValue.split(/([ \t\r\n\f]+)/).forEach(function (w) {
        if (!w) return;
        if (!w.trim()) { words.appendChild(document.createTextNode(w)); return; }
        var span = el("span", "tl", w);
        span.style.transform = m;
        words.appendChild(span);
      });
      t.parentNode.replaceChild(words, t);
    });
  }

  // Views ----------------------------------------------------------------------------------------------------------
  function panel(title, right) {
    var p = el("section", "p view"), h = el("div", "ph"), bd = el("div", "bd");
    h.appendChild(el("span", null, title));
    if (right) h.appendChild(el("span", "r", right));
    p.appendChild(h);
    p.appendChild(bd);
    return {box: p, body: bd};
  }
  function key(label, sub, cls, aria, go) {
    var b = btn("key" + (cls ? " " + cls : ""), null, aria, go);
    b.appendChild(el("span", "lamp"));
    b.appendChild(el("span", "kl", label));
    b.appendChild(el("span", "ks", sub));
    return b;
  }
  function skinStep(d) {
    var ids = S.skins.map(function (x) { return x.id; }), i = Math.max(0, ids.indexOf(S.skin));
    return S.skins[(i + d + ids.length) % ids.length];
  }
  function optionLabel(opt) { return opt.id + ". " + opt.text; }
  function quizDeck() {
    var v = panel(W("quiz_controls")), grid = el("div", "quiz-keys");
    var deck = quiz && quiz.deck, stage = deck && deck.stage;
    ["g1", "g3", "g5", "g6"].forEach(function (action) {
      var ref = deck && deck.keys[action], label = W("quiz_" + action);
      var b = key(action.toUpperCase(), label, ref ? "ok" : "", action.toUpperCase() + " " + label,
        function (event) { if (event.isTrusted && ref) quizAct({action: action, ref: ref}); });
      b.disabled = lost || quizWrite || !ref;
      grid.appendChild(b);
    });
    v.body.appendChild(grid);
    var foot = el("div", "quiz-foot"), status = el("div", "hint quiz-status", W(stage ? "quiz_stage_" + stage :
      deck ? "quiz_" + deck.status : "quiz_connecting"));
    status.setAttribute("role", "status");
    foot.appendChild(status);
    var clear = btn("skin quiz-clear" + (clearArmed ? " armed" : ""), W(clearArmed ? "feed_clear_sure" : "feed_clear"),
      null, function (event) {
        if (!event.isTrusted || lost) return;
        if (!clearArmed) { clearArmed = true; armedAt = Date.now(); draw(true); return; }
        if (armExpired()) { clearArmed = false; draw(true); return; }  // Asked too long ago.
        clearArmed = false;
        act({action: "feed_clear"}, W("feed_cleared"));
      });
    clear.disabled = lost;
    foot.appendChild(clear);
    v.body.appendChild(foot);
    return v.box;
  }
  function modePicker() {
    var picker = el("div", "quiz-modes"), mode = quiz && quiz.mode, ref = quiz && quiz.mode_ref;
    picker.setAttribute("role", "group");
    picker.setAttribute("aria-label", W("quiz_mode"));
    ["full", "normal", "simple"].forEach(function (value) {
      var b = btn("skin", W("quiz_" + value), null, function (event) {
        if (event.isTrusted && mode && ref)
          quizAct({action: "mode", mode: value, revision: mode.revision, ref: ref});
      });
      b.disabled = lost || quizWrite || !mode || !ref;
      b.setAttribute("aria-pressed", mode && mode.mode === value ? "true" : "false");
      picker.appendChild(b);
    });
    return picker;
  }
  function hstDetails(hst, id) {
    var d = el("details", "feed-hst");
    d.open = openHst === id;
    d.appendChild(el("summary", null, W("hst_typical", hst.typical_seconds)));
    if (hst.range) d.appendChild(el("div", null,
      W("hst_range", hst.range.low_seconds + "–" + hst.range.high_seconds)));
    d.appendChild(el("div", null, W("hst_reference", hst.reference_group)));
    d.appendChild(el("div", "hint", W(hst.basis === "measured_human_data" ? "hst_measured" : "hst_estimate")));
    d.addEventListener("toggle", function () {
      if (d.isConnected) openHst = d.open ? id : "";
    });
    return d;
  }
  // Full text's Markdown (Synapse_Overlay karaoke.js markdown and plain): headings, lists, quotes, code, tables, rules,
  // `code`, **bold**, *em*, [label](address) and bare addresses, built from DOM nodes with textContent only (never
  // HTML); a link only for an http or https address, anything else its words alone. Each block (.md-b) says where its
  // first character is in the text (data-from): Read aloud from here starts there.
  // All in linear time, so a hostile line (200,000 characters of [ or |) cannot freeze the page: [label](address),
  // a heading's closing #s and a table's |---| line are found by hand below, as their old patterns matched them.
  var MD = (function () {
    var INLINE = new RegExp([/`([^`\n]+)`/, /\*\*(?=\S)([^*\n]+?)\*\*/, /__(?=\S)([^_\n]+?)__/,
      /\*(?=[^\s*])([^*\n]+?)\*/, /(^|[^\w])_(?=[^\s_])([^_\n]+?)_(?!\w)/,
      /(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"])/].map(function (r) { return r.source; }).join("|"), "g");
    var CLOSE = /[\]\n]/g, END = /[)\s]/g;  // [label](address): the label ends at its first ], the address at its ).
    var FENCE = /^\s{0,3}(```|~~~)/, HEAD = /^\s{0,3}(#{1,6})\s+/, BREAK = /[\n\r\u2028\u2029]/, SPACE = /\s/;
    var ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+/, QUOTE = /^\s{0,3}>\s?/, RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
    var ROW = /^\s*\|/, RULING = /^[\s:|-]*$/;
    function head(t) {  // [line, #s, words] as /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/ gives them: closing #s and the
      // spaces round them taken from the end, one pass.
      var m = HEAD.exec(t);
      if (!m) return null;
      var words = t.slice(m[0].length), k = words.length;
      while (k && SPACE.test(words[k - 1])) k--;
      while (k && words[k - 1] === "#") k--;
      while (k && SPACE.test(words[k - 1])) k--;
      words = words.slice(0, k);
      return BREAK.test(words) ? null : [t, m[1], words];
    }
    function sep(t) { return RULING.test(t) && t.indexOf("|", 1) > 0; }  // As /^\s*\|?[\s:|-]+\|[\s:|-]*$/.
    function text(into, s) { if (s) into.appendChild(document.createTextNode(s.replace(/\s+/g, " "))); }
    function link(href) {
      var a = el("a", "fd-lk fd-link");
      a.href = href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      return a;
    }
    function inline(into, part) {
      // INLINE's next match and the next [label](address), each found again only once the text drawn passes it; the
      // earlier wins, INLINE on a tie (its _em_ may start at the [), as when the link was one more INLINE pattern.
      var at = 0, m = null, mAt = -1, k = null, kAt = -1, seen = {}, node, inner;
      function upTo(re, from) {  // The first of re's characters from from on (else the end), kept while it holds.
        var memo = seen[re.source];
        if (!memo || from < memo.from || from > memo.at) {
          re.lastIndex = from;
          var x = re.exec(part);
          memo = seen[re.source] = {from: from, at: x ? x.index : part.length};
        }
        return memo.at;
      }
      function nextLink(from) {  // As /\[([^\]\n]+)\]\(([^)\s]+)\)/ finds it from from on, each [ looked at once.
        for (var p = part.indexOf("[", from); p >= 0; p = part.indexOf("[", p + 1)) {
          var q = upTo(CLOSE, p + 1), r = q > p + 1 && part[q] === "]" && part[q + 1] === "(" ? upTo(END, q + 2) : -1;
          if (r > q + 2 && part[r] === ")") return {index: p, end: r + 1, label: part.slice(p + 1, q),
                                                    href: part.slice(q + 2, r)};
        }
        return null;
      }
      for (;;) {
        if (mAt < 0 || (m && at > m.index)) { INLINE.lastIndex = at; m = INLINE.exec(part); mAt = at; }
        if (kAt < 0 || (k && at > k.index)) { k = nextLink(at); kAt = at; }
        if (!m && !k) break;
        if (k && (!m || k.index < m.index)) {
          text(into, part.slice(at, k.index));
          node = webUrl(k.href) ? link(webUrl(k.href)) : el("span");
          text(node, k.label);
          into.appendChild(node);
          at = k.end;
          continue;
        }
        var start = m.index;
        if (m[5] !== undefined) start += m[5].length;  // _em_ after the character before it.
        text(into, part.slice(at, start));
        if (m[1] !== undefined) { node = el("code"); inner = m[1]; }
        else if (m[2] !== undefined || m[3] !== undefined) { node = el("b"); inner = m[2] || m[3]; }
        else if (m[4] !== undefined || m[6] !== undefined) { node = el("em"); inner = m[4] || m[6]; }
        else { node = webUrl(m[7]) ? link(webUrl(m[7])) : el("span"); inner = m[7]; }
        if (m[1] !== undefined) node.textContent = inner; else text(node, inner);
        into.appendChild(node);
        at = m.index + m[0].length;
      }
      text(into, part.slice(at));
    }
    function lines(t) {  // Each line and where it starts, in characters as the service counts them (an emoji is one).
      var out = [], at = 0;
      t.split("\n").forEach(function (x) {
        var n = Array.from(x).length;
        out.push({s: at, e: at + n, t: x});
        at += n + 1;
      });
      return out;
    }
    function cells(line) {  // Each cell's text of a table row, trimmed.
      return line.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map(function (c) { return c.trim(); });
    }
    function markdown(src) {
      var out = document.createDocumentFragment(), L = lines(src), i = 0, list = null, heads = [], blocks = [];
      function block(node, s) {
        node.classList.add("md-b");
        node.setAttribute("data-from", String(s));
        blocks.push({from: s});
        out.appendChild(node);
        return node;
      }
      while (i < L.length) {
        var ln = L[i], t = ln.t, m;
        if (!t.trim()) { list = null; i++; continue; }
        if (FENCE.test(t)) {
          var fence = FENCE.exec(t)[1], j = i + 1;
          while (j < L.length && L[j].t.trim().indexOf(fence) !== 0) j++;
          var pre = el("pre"), code = el("code", null, L.slice(i + 1, j).map(function (x) { return x.t; }).join("\n"));
          pre.appendChild(code);
          pre.setAttribute("data-role", "mono");
          block(pre, ln.s);
          list = null;
          i = Math.min(j + 1, L.length);
          continue;
        }
        if ((m = head(t))) {
          var level = m[1].length, h = el(level === 1 ? "h1" : level === 2 ? "h2" : "h3");
          h.setAttribute("data-role", level === 1 ? "key" : "heading");
          inline(h, m[2]);
          block(h, ln.s);
          heads.push({label: m[2].replace(/[*_`]/g, ""), from: ln.s});
          list = null;
          i++;
          continue;
        }
        if (RULE.test(t)) { out.appendChild(el("hr")); list = null; i++; continue; }
        if (ROW.test(t)) {
          var table = el("table"), body = el("tbody"), j2 = i, first = true;
          while (j2 < L.length && ROW.test(L[j2].t)) {
            if (!sep(L[j2].t)) {
              var tr = el("tr");
              cells(L[j2].t).forEach(function (c) {
                var td = el(first ? "th" : "td");
                inline(td, c);
                tr.appendChild(td);
              });
              body.appendChild(tr);
              first = false;
            }
            j2++;
          }
          table.appendChild(body);
          block(table, ln.s);
          list = null;
          i = j2;
          continue;
        }
        if ((m = ITEM.exec(t))) {
          var ordered = /\d/.test(m[2]);
          if (!list || list.ordered !== ordered) {
            list = {ordered: ordered, el: el(ordered ? "ol" : "ul")};
            out.appendChild(list.el);
          }
          var li = el("li"), end = i + 1;
          while (end < L.length && L[end].t.trim() && /^\s{2,}\S/.test(L[end].t) && !ITEM.test(L[end].t)) end++;
          inline(li, [t.slice(m[0].length)].concat(L.slice(i + 1, end).map(function (x) { return x.t; })).join(" "));
          li.classList.add("md-b");
          li.setAttribute("data-from", String(ln.s));
          blocks.push({from: ln.s});
          list.el.appendChild(li);
          i = end;
          continue;
        }
        if (QUOTE.test(t)) {
          var q = el("blockquote"), j3 = i, said = [];
          while (j3 < L.length && QUOTE.test(L[j3].t)) { said.push(L[j3].t.replace(QUOTE, "")); j3++; }
          inline(q, said.join(" "));
          block(q, ln.s);
          list = null;
          i = j3;
          continue;
        }
        var stop = i;
        while (stop < L.length && L[stop].t.trim() && (stop === i || !(FENCE.test(L[stop].t) || head(L[stop].t) ||
               ITEM.test(L[stop].t) || QUOTE.test(L[stop].t) || RULE.test(L[stop].t) || ROW.test(L[stop].t)))) stop++;
        var p = el("p");
        p.setAttribute("data-role", "body");
        inline(p, L.slice(i, stop).map(function (x) { return x.t; }).join(" "));
        block(p, ln.s);
        list = null;
        i = stop;
      }
      return {node: out, heads: heads, blocks: blocks};
    }
    function plain(src) {  // Plain text: a paragraph per run of lines, its line breaks kept.
      var out = document.createDocumentFragment(), L = lines(src), i = 0, blocks = [];
      while (i < L.length) {
        if (!L[i].t.trim()) { i++; continue; }
        var j = i;
        while (j < L.length && L[j].t.trim()) j++;
        var p = el("p", "md-plain md-b", L.slice(i, j).map(function (x) { return x.t; }).join("\n"));
        p.setAttribute("data-role", "body");
        p.setAttribute("data-from", String(L[i].s));
        blocks.push({from: L[i].s});
        out.appendChild(p);
        i = j;
      }
      return {node: out, heads: [], blocks: blocks};
    }
    return {markdown: markdown, plain: plain};
  })();

  // The Feed (Synapse_Overlay screen.js and karaoke.js) ---------------------------------------------------------------
  // The panes of the screen's layout, each drawn from its view style's template (/screen/views/<file>, fetched once):
  // the pane part cloned once per pane and the entry part once per entry, every data-slot filled with textContent
  // (never as HTML), and a link drawn only for an http or https address. Each pane keeps its scroll: it follows new
  // entries while at the foot (or always, by its view), and while scrolled back it stays and offers Jump to latest. An
  // entry longer than its view's summary_over shows its summary or opening sentences with Full text (the whole entry,
  // read from /screen/entry, which tells the PC it was opened) and Read aloud. Full text renders Markdown (headings,
  // lists, quotes, code, tables, links) from DOM nodes with textContent only, its contents beside it, and Read aloud
  // from here on a tapped paragraph (or the one at the top).
  var tpls = {}, sheets = {}, panes = {}, opened = {}, full = null, fullTpl = null, after = [];
  function loadSheet(href) {
    if (sheets[href]) return;
    var link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.onload = function () { draw(true); };  // Laid out again once the style lands: panes settle at their foot.
    document.head.appendChild(link);
    sheets[href] = true;
  }
  function parts(text, need) {  // The template's parts by data-part, or "failed" without the ones needed.
    var t = document.createElement("template"), out = {};
    t.innerHTML = text;  // The service's own file, as config.feed lists it; entry text never goes in as HTML.
    Array.prototype.forEach.call(t.content.querySelectorAll("[data-part]"), function (n) {
      out[n.getAttribute("data-part")] = n;
    });
    return need.every(function (k) { return out[k]; }) ? out : "failed";
  }
  function loadStyle(id, st) {
    if (tpls[id]) return;
    tpls[id] = "loading";
    loadSheet(st.css);
    fetch(st.template, {cache: "no-store"})
      .then(function (r) { if (!r.ok) throw new Error("template"); return r.text(); })
      .then(function (text) { tpls[id] = parts(text, ["pane", "entry"]); draw(true); })
      .catch(function () { tpls[id] = "failed"; draw(true); });
  }
  function slot(node, name) { return node.querySelector('[data-slot="' + name + '"]'); }
  function fill(node, name, text) {  // A leaf slot's words, or the slot gone when there are none.
    var s = slot(node, name);
    if (s && text) s.textContent = String(text);
    else if (s) s.parentNode.removeChild(s);
    return text ? s : null;
  }
  function drop(node, name) { var s = slot(node, name); if (s) s.parentNode.removeChild(s); return null; }
  function webUrl(u) {
    try {
      var x = new URL(u);
      return (x.protocol === "http:" || x.protocol === "https:") && x.host ? x.href : null;
    } catch (e) { return null; }
  }
  function hhmm(iso) {
    var d = new Date(iso);
    return isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-GB", {hour: "2-digit", minute: "2-digit"});
  }
  function opening(text, most) {  // The opening sentences of a long entry without a summary, at most most characters.
    if (text.length <= most) return text;
    var cut = text.slice(0, most), end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "),
                                                  cut.lastIndexOf("\n"));
    if (end > most / 3) return cut.slice(0, end + 1).trim();
    var space = cut.lastIndexOf(" ");
    return (space > most / 2 ? cut.slice(0, space) : cut) + "…";
  }
  function wordCount(e) {
    var n = (e.text.match(/\S+/g) || []).length;
    return e.clipped && e.text.length ? Math.round(n * e.chars / e.text.length) : n;
  }
  function addLinks(box, link, list) {  // Only http and https addresses become links; none: the slot goes.
    var good = (list || []).filter(function (x) { return webUrl(x.url); });
    if (!box) return;
    if (!good.length || !link) { box.parentNode.removeChild(box); return; }
    good.forEach(function (x) {
      var a = link.cloneNode(true);
      a.textContent = x.label || webUrl(x.url);
      a.href = webUrl(x.url);
      a.addEventListener("click", function (ev) { ev.stopPropagation(); });
      box.appendChild(a);
    });
  }
  function entryNode(p, e, view, newest) {
    var n = p.entry.cloneNode(true), long = view.summary_over > 0 && e.chars > view.summary_over;
    n.id = e.id;
    n.setAttribute("data-id", e.id);
    n.setAttribute("data-stream", e.stream);
    n.setAttribute("data-urgency", e.urgency);
    n.setAttribute("data-partial", e.partial ? "1" : "0");
    n.setAttribute("data-answered", e.answered ? "1" : "0");
    n.setAttribute("data-paired", e.paired ? "1" : "0");
    n.setAttribute("data-long", long ? "1" : "0");
    fill(n, "source", view.show.source ? e.from : "");
    fill(n, "kind", view.show.kind ? e.kind : "");
    fill(n, "time", view.show.time ? hhmm(e.posted) : "");
    var shown = long ? (e.summary || opening(e.text, view.summary_over)) : e.text;
    var text = fill(n, "text", shown);
    if (text) text.setAttribute("data-role", view.text_role);
    fill(n, "line", e.summary || opening(e.text, 200));
    var q = slot(n, "question");
    if (q && e.question) fill(q, "question-text", "“" + e.question.text + (e.question.clipped ? "…" : "") + "”");
    else if (q) q.parentNode.removeChild(q);
    fill(n, "selected", (e.selected || []).map(optionLabel).join(", "));
    var opts = slot(n, "options");
    if (opts && e.options && e.options.length)
      e.options.forEach(function (o) { opts.appendChild(el("li", null, optionLabel(o))); });
    else if (opts) opts.parentNode.removeChild(opts);
    var hst = slot(n, "hst");
    if (hst && !lost && S.quiz_feed && S.quiz_feed.answer_id === e.id && explanation &&
        explanation.key === S.quiz_feed.key && explanation.result.hst)
      hst.appendChild(hstDetails(explanation.result.hst, e.id));
    else if (hst) hst.parentNode.removeChild(hst);
    var acts = slot(n, "actions");
    if (acts && !long) acts.parentNode.removeChild(acts);
    else if (acts) {
      fill(n, "words", String(wordCount(e)));
      var fullKey = slot(n, "full"), read = slot(n, "read");
      if (fullKey) fullKey.addEventListener("click", function (ev) { ev.stopPropagation(); openFull(e); });
      if (read) read.addEventListener("click", function (ev) {
        ev.stopPropagation();
        act({action: "voice_read", id: e.id});
      });
    }
    addLinks(slot(n, "links"), p.link, e.links);
    if (n.hasAttribute("data-collapse")) {  // The newest open, the rest folded; a tap opens or folds one.
      n.setAttribute("data-open", (e.id in opened ? opened[e.id] : newest) ? "1" : "0");
      n.addEventListener("click", function () { opened[e.id] = n.getAttribute("data-open") !== "1"; draw(true); });
    }
    return n;
  }
  function paneNode(f, p, i) {
    var t = tpls[p.view.style];
    if (typeof t !== "object") {
      var wait = panel(p.view.label);
      wait.box.classList.add("fd-pane");
      wait.body.appendChild(el("div", "hint", t === "failed" ? W("feed_template_failed") : "…"));
      return wait.box;
    }
    var box = t.pane.cloneNode(true), list = slot(box, "list"), jump = slot(box, "jump");
    var key = f.layout + ":" + i, st = panes[key] || (panes[key] = {bottom: true, top: 0, known: null, fresh: 0});
    var known = {}, fresh = 0;
    fill(box, "title", p.view.label);
    fill(box, "note", (f.styles[p.view.style] || {}).label);
    p.entries.forEach(function (e, j) {
      list.appendChild(entryNode(t, e, p.view, j === p.entries.length - 1));
      known[e.id] = true;
      if (st.known && !st.known[e.id]) fresh++;
    });
    st.known = known;
    var follow = p.view.follow === "always" || st.bottom;
    st.fresh = follow ? 0 : st.fresh + fresh;
    function showJump() {
      list.setAttribute("data-top", list.scrollTop > 2 ? "0" : "1");  // Scrolled down: its top fades (screen.css).
      if (!jump) return;
      jump.setAttribute("data-show", st.bottom ? "0" : "1");
      var count = slot(jump, "jump-count"), more = slot(jump, "jump-new");
      if (count) count.textContent = String(st.fresh);
      if (more) more.hidden = !st.fresh;
    }
    if (jump) jump.addEventListener("click", function () {
      st.bottom = true;
      st.fresh = 0;
      list.scrollTop = list.scrollHeight;
      showJump();
    });
    after.push(function () {  // Once drawn: at the foot while following, else where it was left.
      list.scrollTop = follow ? list.scrollHeight : st.top;
      var set = list.scrollTop;
      st.bottom = follow || list.scrollHeight - list.scrollTop - list.clientHeight < 8;
      showJump();
      list.addEventListener("scroll", function () {
        if (list.scrollTop === set) return;  // The page's own move above, not a reader's.
        set = -1;
        st.top = list.scrollTop;
        st.bottom = list.scrollHeight - list.scrollTop - list.clientHeight < 8;
        if (st.bottom) st.fresh = 0;
        showJump();
      });
    });
    return box;
  }
  function feedView() {
    if (full) return fullView();
    var f = S.feed;
    if (!f || !f.panes || !f.layout) {
      var none = el("section", "p empty");
      none.appendChild(el("div", null, W("feed_off")));
      if (f && f.note) none.appendChild(el("div", "hint", f.note));
      return none;
    }
    Object.keys(f.styles).forEach(function (id) { loadStyle(id, f.styles[id]); });
    var wrap = el("div", "fd-wrap"), grid = el("section", "feed"), arr = f.arrangement;
    if (arr === "auto") arr = window.innerWidth >= window.innerHeight ? "side_by_side" : "stacked";
    grid.setAttribute("data-arr", f.panes.length === 2 ? arr : "full");
    if (f.panes.length === 2) {
      grid.style.setProperty("--a", f.panes[0].share + "fr");
      grid.style.setProperty("--b", f.panes[1].share + "fr");
    }
    f.panes.forEach(function (p, i) { grid.appendChild(paneNode(f, p, i)); });
    if (f.note) wrap.appendChild(el("div", "hint fd-note", f.note));
    wrap.appendChild(grid);
    return wrap;
  }
  // Full text: always read from the PC, so it knows Full text was opened (delivery.opened_full).
  function openFull(e) {
    full = {entry: e, text: e.clipped ? null : e.text, r: null, sel: null, top: 0};
    fetch("/screen/entry?s=" + encodeURIComponent(SERIAL) + "&t=" + encodeURIComponent(TOKEN) + "&id=" +
          encodeURIComponent(e.id), {cache: "no-store"})
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (x) {
        if (full && full.entry.id === e.id && x && x.text !== full.text) {
          full.text = x.text;
          full.r = null;
          draw(true);
        }
        else if (full && full.entry.id === e.id && full.text === null) { full.text = e.text; draw(true); }
      })
      .catch(function () {
        if (full && full.entry.id === e.id && full.text === null) { full.text = e.text; draw(true); }
      });
    draw(true);
  }
  function loadFull() {
    if (fullTpl) return;
    fullTpl = "loading";
    loadSheet("/screen/views/full.css");
    fetch("/screen/views/full.html", {cache: "no-store"})
      .then(function (r) { if (!r.ok) throw new Error("template"); return r.text(); })
      .then(function (text) { fullTpl = parts(text, ["full", "toc", "here"]); draw(true); })
      .catch(function () { fullTpl = "failed"; draw(true); });
  }
  function closeFull() { full = null; draw(true); }
  function fullView() {  // The whole entry, formatted and scrollable, with its contents and Back to the summary.
    var e = full.entry;
    loadFull();
    if (typeof fullTpl !== "object") {
      var wait = panel(W("full_title"));
      wait.box.querySelector(".ph").insertBefore(btn("fd-lk", W("full_back"), W("full_back"), closeFull),
                                                 wait.box.querySelector(".ph").firstChild);
      wait.body.appendChild(el("div", "hint", fullTpl === "failed" ? W("feed_template_failed") : "…"));
      return wait.box;
    }
    var text = full.text === null ? e.text : full.text;
    if (!full.r || full.r.text !== text)
      full.r = {text: text, made: e.format === "markdown" ? MD.markdown(text) : MD.plain(text)};
    var r = full.r.made, box = fullTpl.full.cloneNode(true), body = slot(box, "body"), doc = slot(box, "doc");
    body.appendChild(r.node.cloneNode(true));
    slot(box, "back").addEventListener("click", closeFull);
    fill(box, "source", e.from);
    fill(box, "title", r.heads.length ? r.heads[0].label : e.question ? e.question.text :
         e.kind.charAt(0).toUpperCase() + e.kind.slice(1));
    fill(box, "time", hhmm(e.posted));
    fill(box, "meta", [e.kind.charAt(0).toUpperCase() + e.kind.slice(1), W("full_words", wordCount({text: text})),
                       full.text === null ? W("full_loading") : ""].filter(Boolean).join(" · "));
    var q = slot(box, "question");
    if (e.question) fill(q, "question-text", e.question.text + (e.question.clipped ? "…" : ""));
    else q.parentNode.removeChild(q);
    addLinks(slot(box, "links"), fullTpl.link, e.links);
    var toc = slot(box, "toc"), heads = r.heads.slice();
    if (heads.length && r.blocks.length && r.blocks[0].from < heads[0].from)
      heads.unshift({label: W("full_opening"), from: r.blocks[0].from});
    if (heads.length < 2) drop(box, "contents");
    else heads.forEach(function (h, i) {
      var item = fullTpl.toc.cloneNode(true);
      fill(item, "n", String(i + 1));
      fill(item, "label", h.label);
      item.addEventListener("click", function () {
        var b = body.querySelector('.md-b[data-from="' + h.from + '"]');
        if (b) doc.scrollTop = b.offsetTop - doc.offsetTop - 8;
      });
      toc.appendChild(item);
    });
    function readFrom(from) { act({action: "voice_read", id: e.id, from: from > 0 ? from : 0}); }
    function pick(b) {  // A tapped paragraph: picked, with its own Read aloud from here.
      Array.prototype.forEach.call(body.querySelectorAll('.md-b[data-sel="1"]'), function (x) {
        x.removeAttribute("data-sel");
      });
      Array.prototype.forEach.call(body.querySelectorAll(".fd-here"), function (x) { x.parentNode.removeChild(x); });
      full.sel = b ? +b.getAttribute("data-from") : null;
      if (!b) return;
      b.setAttribute("data-sel", "1");
      var here = fullTpl.here.cloneNode(true);
      here.addEventListener("click", function (ev) { ev.stopPropagation(); readFrom(full.sel); });
      if (/^(TABLE|PRE)$/.test(b.tagName)) b.parentNode.insertBefore(here, b.nextSibling);
      else b.appendChild(here);
    }
    body.addEventListener("click", function (ev) {
      if (ev.target.closest("a")) return;
      var b = ev.target.closest(".md-b");
      pick(b && +b.getAttribute("data-from") !== full.sel ? b : null);
    });
    if (full.sel !== null) pick(body.querySelector('.md-b[data-from="' + full.sel + '"]'));
    slot(box, "read-from").addEventListener("click", function () {
      if (full.sel !== null) { readFrom(full.sel); return; }
      var top = doc.getBoundingClientRect().top, from = 0;  // Else the first paragraph still in view at the top.
      Array.prototype.some.call(body.querySelectorAll(".md-b"), function (b) {
        if (b.getBoundingClientRect().bottom > top + 4) { from = +b.getAttribute("data-from"); return true; }
        return false;
      });
      readFrom(from);
    });
    after.push(function () {
      doc.scrollTop = full.top;
      doc.addEventListener("scroll", function () { full.top = doc.scrollTop; });
    });
    return box;
  }

  var VIEWS = {
    deck: function () {
      var g = el("section", "deck"), grid = /^(\d)x(\d)$/.exec(S.deck_grid || "") || [0, 3, 4];
      g.style.setProperty("--cols", grid[1]);
      g.style.setProperty("--rows", grid[2]);
      if (S.skins && S.skins.length) {
        var prev = skinStep(-1), next = skinStep(1), cur = skinStep(0);
        g.appendChild(key(W("prev_theme"), prev.label, "", W("prev_theme") + ", " + prev.label,
          function () { act({action: "skin", skin_id: prev.id}); }));
        g.appendChild(key(cur.label, W("current_theme"), "on", W("current_theme") + ", " + cur.label, function () {}));
        g.appendChild(key(W("next_theme"), next.label, "", W("next_theme") + ", " + next.label,
          function () { act({action: "skin", skin_id: next.id}); }));
      }
      var full = !!document.fullscreenElement;
      if (ownFull()) g.appendChild(key(full ? W("exit_full") : W("full"), W("this_screen"), full ? "ok" : "",
        full ? W("exit_full") : W("full"), function () { fullscreen(!document.fullscreenElement); }));
      if (!S.quiz_controls) return g;
      var stack = el("div", "quiz-deck");
      stack.appendChild(quizDeck());
      stack.appendChild(g);
      return stack;
    },
    capture: function () {
      var v = panel(W("tab_capture"), S.capture && S.capture.name);
      if (S.capture) v.body.appendChild(el("div", null, S.capture.on));
      v.body.appendChild(el("div", "hint", W("capture_off")));
      return v.box;
    },
    theme: function () {
      var v = panel(W("tab_theme"), W("theme_head")), grid = el("div", "skins");
      S.skins.forEach(function (x) {
        var b = btn("skin", x.label, null, function () { act({action: "skin", skin_id: x.id}); });
        b.setAttribute("aria-pressed", x.id === S.skin ? "true" : "false");
        grid.appendChild(b);
      });
      v.body.appendChild(grid);
      return v.box;
    },
    camera: function () {
      var c = S.camera, v = panel(W("tab_camera"), c.name || "");
      v.box.classList.add("camv");
      if (c.src) {
        if (!cam || cam.dataset.src !== c.src) {
          endCamera();
          cam = el("img", "cam");
          cam.alt = W("live_camera") + (c.name ? ": " + c.name : "");
          cam.dataset.src = c.src;
          cam.src = c.src;
        }
        v.body.appendChild(cam);
      } else endCamera();
      if (c.state !== "running" || !c.src) v.body.appendChild(el("div", "hint", c.text));
      return v.box;
    },
    approvals: function () {
      var v = panel(W("tab_approvals"), W("approvals_head"));
      if (!S.approvals.length) v.body.appendChild(el("div", "hint", W("nothing_waiting")));
      S.approvals.forEach(function (a) {
        var row = el("div", "ask");
        row.appendChild(el("div", "svc", a.service));
        row.appendChild(el("div", null, a.words));
        v.body.appendChild(row);
      });
      return v.box;
    },
    // Away from home (issue 335): what waits. With Answer from your phone on (attention_answers), each item's body
    // and images and its answers, as the PC panel's; off, titles only and "Answer on the PC".
    attention: function () {
      var full = !!S.attention_answers;
      var v = panel(W("tab_attention"), W(full ? "attention_head_on" : "attention_head"));
      if (!S.attention || !S.attention.length) v.body.appendChild(el("div", "hint", W("attention_none")));
      (S.attention || []).forEach(function (a) {
        var row = el("div", "ask");
        row.appendChild(el("div", "svc", W("notice_text").split("{from}").join(a.from)
          .split("{urgency}").join(W("urgency_" + a.urgency))));
        row.appendChild(el("div", null, a.title));
        if (full && /^[0-9a-f]{16}$/.test(a.id || "")) answerable(row, a);
        v.body.appendChild(row);
      });
      return v.box;
    },
    feed: feedView,
    explanation: function () {
      var v = panel(W("tab_explanation")), current = S.explanation;
      v.box.classList.add("explanation-view");  // Only the saved rationale: the question and its choices are the Feed's.
      if (current && current.key) v.box.dataset.explanationKey = current.key;
      if (S.quiz_controls) v.body.appendChild(modePicker());
      var result = current && explanation && explanation.key === current.key ? explanation.result : null;
      var mode = quiz && quiz.mode, parts = null, missing = "missing";
      if (result && result.status === "final") {
        if (!S.quiz_controls) parts = result.parts;
        else if (mode) {
          missing = "variant_missing";
          parts = result.modes ? result.modes[mode.mode] : mode.mode === "full" ? result.parts : null;
        } else missing = quizWrite || !quiz ? "loading" : "unavailable";
      }
      if (!lost && parts && parts.length) {
        parts.forEach(function (part) { v.body.appendChild(el("p", "explanation-part", part)); });
      } else {
        var word = !current ? "empty" : lost ? "unavailable" : !current.answered ? "pending" :
          !current.key ? "unavailable" : !result ? "loading" :
          result.status === "final" ? missing : result.status;
        var hint = el("div", "hint", W("explanation_" + word));
        hint.setAttribute("role", "status");
        v.body.appendChild(hint);
      }
      return v.box;
    }
  };

  // The header -----------------------------------------------------------------------------------------------------
  function header(tabs) {
    var top = el("header", "top");
    top.appendChild(el("span", "nm", S.name));
    if (tabs.length > 1) {
      var nav = el("nav", "tabs");
      nav.setAttribute("role", "tablist");
      tabs.forEach(function (t) {
        var b = btn("tab", W("tab_" + t), null, function () {
          if (tab !== t) { clearExplanation(); clearQuiz(); }
          tab = t;
          try { localStorage.setItem("synapse.tab." + SERIAL, t); } catch (e) { /* not kept */ }
          draw(true);
          readExplanation();
          readQuiz();
        });
        b.setAttribute("role", "tab");
        b.setAttribute("aria-selected", t === tab ? "true" : "false");
        nav.appendChild(b);
      });
      top.appendChild(nav);
    }
    var r = el("span", "r"), zm = el("span", "zm");
    zm.setAttribute("role", "group");
    zm.setAttribute("aria-label", W("text_size"));
    zm.appendChild(btn("zb", "A−", W("smaller"), function () { act({action: "text_size", step: -1}); }));
    zm.appendChild(el("span", "lab", S.text_size + "%"));
    zm.appendChild(btn("zb", "A+", W("larger"), function () { act({action: "text_size", step: 1}); }));
    r.appendChild(zm);
    var st = el("span", "st");  // Full screen and clock: a line of their own when the header is narrow.
    if (ownFull()) st.appendChild(btn("ic", document.fullscreenElement ? "⤓" : "⛶",
      document.fullscreenElement ? W("exit_full") : W("full"), function () { fullscreen(!document.fullscreenElement); }));
    st.appendChild(el("span", "clk", clock()));
    r.appendChild(st);
    top.appendChild(r);
    return top;
  }
  function endCamera() {
    if (cam) { cam.removeAttribute("src"); cam = null; }  // Ends its stream.
  }
  function clock() { return new Date().toLocaleTimeString("en-GB", {hour: "2-digit", minute: "2-digit"}); }

  function draw(force) {
    if (!S) return;
    var now = JSON.stringify([S, tab, explanation, quiz, quizWrite, lost, said, !!document.fullscreenElement, window.innerWidth, window.innerHeight, clock()]);
    if (!force && now === shown) return;
    shown = now;
    applyStyle(S.style);
    root.setAttribute("data-kind", S.kind || "");
    var k = applySize(S.text_size), tabs = S.tabs.slice();
    if (tabs.indexOf(tab) < 0) tab = tabs[0] || "";
    var oldExplanation = root.querySelector(".explanation-view[data-explanation-key]");
    var explanationScroll = oldExplanation && S.explanation &&
      oldExplanation.dataset.explanationKey === S.explanation.key ? oldExplanation.scrollTop : 0;
    var focusId = document.activeElement && document.activeElement.id;
    root.textContent = "";
    root.appendChild(header(tabs));
    var on = root.querySelector(".tab[aria-selected=true]"), strip = on && on.parentNode;
    if (on && (on.offsetLeft < strip.scrollLeft || on.offsetLeft + on.offsetWidth > strip.scrollLeft + strip.clientWidth))
      strip.scrollLeft = on.offsetLeft - 8;  // The chosen tab stays in sight on a strip that scrolls.
    var main = el("main", "main");
    after = [];
    if (tab !== "feed") full = null;  // Full text closes when the Feed tab is left.
    if (tab !== "camera") endCamera();
    if (tab && VIEWS[tab]) main.appendChild(VIEWS[tab]());
    else {
      var e = el("section", "p empty");
      e.appendChild(el("div", null, S.listed ? W("empty_title") : W("unlisted_title")));
      e.appendChild(el("div", "hint", S.listed ? W("empty_hint", S.name) : W("unlisted_hint")));
      main.appendChild(e);
    }
    root.appendChild(main);
    var explanationView = main.querySelector(".explanation-view");
    if (explanationView) explanationView.scrollTop = explanationScroll;
    var settle = after;
    after = [];
    settle.forEach(function (go) { go(); });  // The Feed's panes and Full text keep their scroll.
    if (/^io-[0-9a-f]{16}$/.test(focusId || "")) {
      var focused = document.getElementById(focusId);
      if (focused) focused.focus({preventScroll: true});
    }
    if (lost || said) root.appendChild(el("div", "msg" + (lost || saidBad ? " bad" : ""), lost ? W("disconnected") || "…" : said));
    applyTilt(Number(S.tilt), k);
  }

  // An item's body, images and answers in the Attention view (issue 335). The comment box keeps what was typed
  // across redraws (drafts) and its focus (its id is io-<item id>).
  var drafts = {};
  function answerable(row, a) {
    if (a.body) row.appendChild(el("div", "attention-body", a.body));
    (a.media || []).forEach(function (m) {
      if (/^image\/(png|jpeg|webp)$/.test(m.type)) {
        var img = el("img", "attention-media");
        img.alt = "";
        img.src = "/screen/attention/media?s=" + encodeURIComponent(SERIAL) + "&t=" + encodeURIComponent(TOKEN) +
          "&i=" + a.id + "&m=" + Number(m.index);
        row.appendChild(img);
      } else row.appendChild(el("div", "hint", W("attention_mock")));
    });
    var comment = null;
    if (a.allow_text) {
      comment = el("textarea", "attention-comment");
      comment.id = "io-" + a.id;
      comment.placeholder = W("attention_comment");
      comment.setAttribute("aria-label", W("attention_comment"));
      if (S.attention_comment_max) comment.maxLength = S.attention_comment_max;
      comment.value = drafts[a.id] || "";
      comment.addEventListener("input", function () { drafts[a.id] = comment.value; });
      row.appendChild(comment);
    }
    var keys = el("div", "attention-choices");
    if (a.kind === "notify") {
      keys.appendChild(btn("skin", W("attention_dismiss"), null, function () { answerItem({action: "dismiss", id: a.id}); }));
    } else (a.choices || []).forEach(function (choice, n) {
      keys.appendChild(btn("skin", choice, null, function () {
        answerItem({action: "answer", id: a.id, n: n, comment: comment ? comment.value : ""});
      }));
    });
    row.appendChild(keys);
  }
  function answerItem(body) {
    body.s = SERIAL;
    body.t = TOKEN;
    fetch("/screen/attention/answer", {method: "POST", headers: {"Content-Type": "application/json"},
                                       body: JSON.stringify(body), cache: "no-store"})
      .then(function (r) { return r.json().then(function (j) { return {ok: r.ok, j: j}; }); })
      .then(function (x) {
        if (x.ok) { delete drafts[body.id]; say(W("attention_answered")); }
        else say(x.j.error || W("not_done"), true);
        draw(true);
      })
      .catch(function () { say(W("not_done"), true); draw(true); });
  }

  // Talking to the PC ----------------------------------------------------------------------------------------------
  function say(text, bad) { said = text; saidBad = !!bad; saidUntil = Date.now() + 4000; }
  function acceptState(request, state) {
    if (reloading || request <= discardThrough) return false;
    // The server can process overlapping polls and taps in a different order from the sends.
    if (state && state.boot === boot) {
      if (state.state_seq <= appliedSnapshot) return false;
    } else if (request <= appliedRequest) return false;
    appliedRequest = Math.max(appliedRequest, request);
    return true;
  }
  function got(s, previousFeed) {
    if (boot && s.boot !== boot) {
      reloading = true;
      clearExplanation();
      clearQuiz();
      S = null;
      root.textContent = "";
      location.reload();
      return;
    }
    boot = s.boot;
    appliedSnapshot = s.state_seq;
    delete s.state_seq;  // A new snapshot number alone does not require a redraw.
    if (s.feed && !s.feed.panes && previousFeed && s.feed.version === previousFeed.version) s.feed = previousFeed;
    if (resultKey(s) !== resultKey(S)) clearExplanation();
    if (!S || s.quiz_controls !== S.quiz_controls || quizPair(s) !== quizPair(S)) clearQuiz();
    S = s;
    if (s.said) say(s.said, false);
    lost = false;
  }
  function clearExplanation() {
    explanation = null;
    explanationRetryAt = 0;
    if (explanationRequest) explanationRequest.abort();
    explanationRequest = null;
  }
  function resultKey(state) {
    var meta = state && (tab === "feed" ? state.quiz_feed : state.explanation);
    return meta ? meta.key : null;
  }
  function quizPair(state) { return state && state.quiz_feed ? state.quiz_feed.key : null; }
  function readExplanation() {
    var key = resultKey(S);
    if ((tab !== "explanation" && tab !== "feed") || lost || !key || explanationRequest || Date.now() < explanationRetryAt ||
        (explanation && explanation.result.status !== "pending" && !explanationRetryAt)) return;
    var request = new AbortController();
    explanationRequest = request;
    var query = "?s=" + encodeURIComponent(SERIAL) + "&t=" + encodeURIComponent(TOKEN) + "&ref=" + encodeURIComponent(key);
    var view = tab;
    if (view === "feed") query += "&view=feed";
    fetch("/screen/explanation" + query, {cache: "no-store", signal: request.signal})
      .then(function (r) {
        if (r.status === 403 || r.status === 409) return null;
        if (!r.ok) throw new Error("explanation unavailable");
        return r.json();
      })
      .then(function (result) { finish(result, 0); },
            function () { finish({status: "unavailable"}, Date.now() + 5000); });

    function finish(result, retryAt) {
      if (explanationRequest !== request) return;
      explanationRequest = null;
      if (result) {
        explanation = {key: key, result: result};
        explanationRetryAt = retryAt;
      } else {
        clearExplanation();
        if (view === "feed") S.quiz_feed = null;
        else S.explanation = null;
        discardThrough = stateRequest;  // The server refused the selection. Ignore polls already in flight.
      }
      draw(false);
    }
  }
  function clearQuiz() {
    clearArmed = false;
    quiz = null;
    quizRequest = null;
    quizReadAt = 0;
  }
  function readQuiz() {
    if (!S || !S.quiz_controls || lost || quizWrite || quizRequest || Date.now() < quizReadAt ||
        (tab !== "deck" && tab !== "explanation")) return;
    var request = {};
    quizRequest = request;
    var query = "?s=" + encodeURIComponent(SERIAL) + "&t=" + encodeURIComponent(TOKEN) + "&view=" + tab;
    fetch("/screen/quiz" + query, {cache: "no-store", headers: ownerHeader})
      .then(function (r) {
        if (!r.ok) throw new Error("quiz controls unavailable");
        return r.json();
      })
      .then(finish, function () { finish(null); });

    function finish(snapshot) {
      if (quizRequest !== request) return;
      quizRequest = null;
      quizReadAt = Date.now() + 1000;
      quiz = snapshot;
      draw(false);
    }
  }
  function quizAct(body) {
    if (!S || !S.quiz_controls || lost || quizWrite) return;
    quizWrite = true;
    clearQuiz();
    draw(true);
    body.s = SERIAL;
    body.t = TOKEN;
    var headers = Object.assign({"Content-Type": "application/json"}, ownerHeader);
    fetch("/screen/quiz/act", {method: "POST", headers: headers, body: JSON.stringify(body), cache: "no-store"})
      .then(function (r) {
        return r.json().then(function (reply) {
          finish(r.ok ? (body.action === "mode" ? "" : W("quiz_dispatched")) : reply.error || W("not_done"), !r.ok);
        });
      })
      .catch(function () { finish(W("not_done"), true); });

    function finish(message, failed) {
      if (reloading) return;
      quizWrite = false;
      if (message) say(message, failed);
      draw(true);
      readQuiz();
    }
  }
  function act(body, done) {
    var request = ++stateRequest;
    body.s = SERIAL;
    body.t = TOKEN;
    var headers = Object.assign({"Content-Type": "application/json"}, ownerHeader);
    fetch("/screen/act", {method: "POST", headers: headers, body: JSON.stringify(body),
                          cache: "no-store"})
      .then(function (r) { return r.json().then(function (j) { return {ok: r.ok, j: j}; }); })
      .then(function (x) {
        if (x.ok) {
          if (!acceptState(request, x.j)) return;
          got(x.j);
          if (done) say(done);
        } else say(x.j.error || W("not_done"), true);
        draw(true);
      })
      .catch(function () { if (acceptState(request)) { lost = true; clearExplanation(); draw(true); } });
  }
  function armExpired() { return Date.now() - armedAt > (S && S.clear_arm_s || 0) * 1000; }
  function tick() {
    if (reloading) return;
    if (clearArmed && armExpired()) { clearArmed = false; draw(true); }
    var request = ++stateRequest;
    if (said && Date.now() > saidUntil) said = null;
    var query = "?s=" + encodeURIComponent(SERIAL) + "&t=" + encodeURIComponent(TOKEN);
    var previousFeed = S && S.feed;
    if (previousFeed && previousFeed.panes) query += "&feed=" + encodeURIComponent(previousFeed.version);
    fetch("/screen/state" + query, {cache: "no-store", headers: ownerHeader})
      .then(function (r) {
        if (r.status === 403) return null;
        if (!r.ok) throw new Error("state unavailable");
        return r.json();
      })
      .then(function (s) {
        if (!acceptState(request, s)) return;
        if (s) got(s, previousFeed);
        else {
          discardThrough = stateRequest;
          if (S) { S.explanation = null; S.quiz_feed = null; }
          clearExplanation();
          clearQuiz();
          lost = false;
          say(W("bad_link") || "This page's link is not valid.", true);
        }
        draw(false);
        readExplanation();
        readQuiz();
      })
      .catch(function () { if (acceptState(request)) { lost = true; clearExplanation(); clearQuiz(); draw(false); } });
  }
  function ownFull() { return S.full_screen === null || S.full_screen === undefined; }  // A browser's: its key.
  function fullscreen(on) {
    var d = document.documentElement;
    if (on && !document.fullscreenElement && d.requestFullscreen) d.requestFullscreen({navigationUI: "hide"}).catch(function () {});
    else if (!on && document.fullscreenElement) document.exitFullscreen().catch(function () {});
  }
  document.addEventListener("fullscreenchange", function () { draw(true); });
  document.addEventListener("click", function (event) {  // A tap anywhere but Clear Feed drops its question.
    if (!clearArmed || (event.target && event.target.closest && event.target.closest(".quiz-clear"))) return;
    clearArmed = false;
    draw(true);
  }, true);
  window.addEventListener("resize", function () { draw(true); });
  tick();
  setInterval(tick, 1000);
})();
