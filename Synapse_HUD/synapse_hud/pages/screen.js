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
    feed: function () {
      var split = el("section", "feed");
      if (!S.feed || !S.feed.panes) {
        split.appendChild(el("div", "hint", W("feed_off")));
        return split;
      }
      split.style.setProperty("--questions", S.feed.panes[0].share + "fr");
      split.style.setProperty("--answers", S.feed.panes[1].share + "fr");
      S.feed.panes.forEach(function (pane) {
        var v = panel(pane.title);
        v.body.dataset.feedStream = pane.stream;
        if (!pane.entries.length) v.body.appendChild(el("div", "hint", W("feed_off")));
        pane.entries.forEach(function (entry) {
          var card = el("article", "feed-entry");
          card.id = entry.id;
          if (entry.in_reply_to) {
            var link = el("a", "feed-link", W("feed_question_link") || S.feed.panes[0].title);
            link.href = "#" + entry.in_reply_to;
            link.addEventListener("click", function (event) {
              event.preventDefault();
              var question = document.getElementById(entry.in_reply_to);
              if (question) { question.focus(); question.scrollIntoView({block: "nearest"}); }
            });
            card.appendChild(link);
          } else if (pane.stream === "input") card.tabIndex = -1;
          var selected = (entry.selected || []).map(optionLabel).join(", ");
          if (selected) card.appendChild(el("div", "feed-selected", selected));
          if (entry.summary && entry.summary !== entry.text && entry.summary !== selected)
            card.appendChild(el("div", "feed-summary", entry.summary));
          card.appendChild(el("div", "feed-text", entry.text));
          if (!lost && S.quiz_feed && S.quiz_feed.answer_id === entry.id && explanation &&
              explanation.key === S.quiz_feed.key && explanation.result.hst)
            card.appendChild(hstDetails(explanation.result.hst, entry.id));
          if (entry.options && entry.options.length) {
            var options = el("ul", "feed-options");
            entry.options.forEach(function (opt) { options.appendChild(el("li", null, optionLabel(opt))); });
            card.appendChild(options);
          }
          v.body.appendChild(card);
        });
        split.appendChild(v.box);
      });
      return split;
    },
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
    var feedScroll = new Map();
    var oldExplanation = root.querySelector(".explanation-view[data-explanation-key]");
    var explanationScroll = oldExplanation && S.explanation &&
      oldExplanation.dataset.explanationKey === S.explanation.key ? oldExplanation.scrollTop : 0;
    root.querySelectorAll("[data-feed-stream]").forEach(function (pane) {
      if (pane.scrollHeight - pane.scrollTop - pane.clientHeight > 2)
        feedScroll.set(pane.dataset.feedStream, pane.scrollTop);
    });
    var focusId = document.activeElement && document.activeElement.id;
    root.textContent = "";
    root.appendChild(header(tabs));
    var on = root.querySelector(".tab[aria-selected=true]"), strip = on && on.parentNode;
    if (on && (on.offsetLeft < strip.scrollLeft || on.offsetLeft + on.offsetWidth > strip.scrollLeft + strip.clientWidth))
      strip.scrollLeft = on.offsetLeft - 8;  // The chosen tab stays in sight on a strip that scrolls.
    var main = el("main", "main");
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
    main.querySelectorAll("[data-feed-stream]").forEach(function (pane) {
      pane.scrollTop = feedScroll.has(pane.dataset.feedStream) ? feedScroll.get(pane.dataset.feedStream) : pane.scrollHeight;
    });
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
