"""The no-activation build of pywebview 6.2.1 (ARC-0011): the old overlay's patch, proven on WebView2 in the IMP-0003
VM spike, so no HUD window ever takes the foreground while it is made, shown or loaded.

Stock pywebview activates a window while building it: WinForms setters (MinimumSize, TopMost, ...) call SetWindowPos
without SWP_NOACTIVATE once the form's handle exists, Form.Show() activates, a transparent window activates on every
navigation, and the shown handler focuses the browser control. This module re-compiles pywebview's BrowserView and
create_window from the pinned source with:

- the form's handle made only after those setters, and ShowInTaskbar off before it exists (WS_EX_APPWINDOW would beat
  WS_EX_TOOLWINDOW and put the window in Alt+Tab; set later, it remakes the window under the starting WebView2);
- no Focus() on show, no dark title-bar theme (it puts a Mica backdrop behind the see-through page);
- every Show/Activate replaced by the host's own no-activate calls (_hud_prepare sets the ARC-0011 flags before the
  window is ever shown; _hud_show shows it without activating);
- two EdgeChrome handlers swapped: navigation start (the page may not navigate away from itself) and web messages
  (the page's js_api calls only, so pywebview's alert box and console printing never run).

The source is checked against VERSION and each replaced text before anything is compiled: a pywebview that differs
raises PatchError naming what differs, and the host does not start.
"""
from __future__ import annotations

import importlib.metadata
import inspect
from pathlib import Path

VERSION = "6.2.1"
# (file, segment the replacement is made in, exact text, replacement or None for "must be present", count)
PATCHES = [
    ("winforms.py", "BrowserView",
     "            hwnd = self.Handle.ToInt32()\n\n"
     "            # Set the initial size now that we have a window handle and can get DPI\n"
     "            # Size and MinimumSize need to be in physical pixels\n"
     "            scale = self._scale\n",
     "            scale = _HUD_SCALE  # window host: no handle yet, so no setter below can activate it\n", 1),
    ("winforms.py", "BrowserView",
     "            if window.menu or _state['menu']:\n",
     "            self.ShowInTaskbar = False  # window host: out of Alt+Tab and the taskbar\n"
     "            hwnd = self.Handle.ToInt32()  # window host: made only now, after the setters\n"
     "            if window.menu or _state['menu']:\n", 1),
    ("winforms.py", "BrowserView",
     "                self.shown.set()\n                self.browser.webview.Focus()\n",
     "                self.shown.set()\n", 1),
    ("winforms.py", "BrowserView",
     "            self.update_title_bar_theme()\n"
     "            SystemEvents.UserPreferenceChanged += self.on_system_theme_changed\n",
     "", 1),
    ("winforms.py", "BrowserView",
     "            def _show():\n                self.Show()\n                self.Activate()\n",
     "            def _show():\n                _hud_show(self)\n", 1),
    ("winforms.py", "create_window",
     "        browser = BrowserView.BrowserForm(window, cache_dir)\n",
     "        _hud_before_form()\n        browser = BrowserView.BrowserForm(window, cache_dir)\n", 1),
    ("winforms.py", "create_window",
     "        if window.hidden:\n"
     "            browser.Opacity = 0\n"
     "            browser.Show()\n"
     "            browser.Hide()\n"
     "            browser.Opacity = 1\n"
     "        elif window.transparent and is_chromium:\n"
     "            # hack to make transparent window work\n"
     "            # window is started hidden and shown on Navigating event.\n"
     "            # no idea why this works\n"
     "            browser.Show()\n"
     "            browser.Hide()\n"
     "        else:\n"
     "            browser.Show()\n",
     "        _hud_prepare(browser)\n", 1),
    ("edgechromium.py", None,
     "    def on_navigation_start(self, sender, args):\n"
     "        if self.pywebview_window.transparent:\n"
     "            self.form.Show()\n"
     "            self.form.Activate()\n", None, 1),
    ("edgechromium.py", None, "        self.webview.NavigationStarting += self.on_navigation_start\n", None, 1),
    ("edgechromium.py", None, "    def on_script_notify(self, _, args):\n", None, 1),
    ("edgechromium.py", None, "        self.webview.WebMessageReceived += self.on_script_notify\n", None, 1),
]


class PatchError(RuntimeError):
    pass


def check(version, texts):
    """What stops the no-activation build (empty when it applies). texts: {"winforms.py": source, ...}."""
    problems = []
    if version != VERSION:
        problems.append(f"pywebview is {version}; the window host is built for {VERSION} exactly")
    for name, _segment, needle, _replacement, count in PATCHES:
        found = texts.get(name, "").count(needle)
        if found != count:
            problems.append(f"webview/platforms/{name}: expected {count} of {needle.strip().splitlines()[0]!r}..., "
                            f"found {found}")
    return problems


def apply(wf, ec, hooks):
    """Patch the imported winforms (wf) and edgechromium (ec) modules. hooks: prepare(browser), show(browser),
    before_form(), navigation_start(edgechrome, sender, args), script_notify(edgechrome, sender, args)."""
    texts = {"winforms.py": Path(wf.__file__).read_text(encoding="utf-8"),
             "edgechromium.py": Path(ec.__file__).read_text(encoding="utf-8")}
    problems = check(importlib.metadata.version("pywebview"), texts)
    if problems:
        raise PatchError("; ".join(problems))
    segments = {"BrowserView": inspect.getsource(wf.BrowserView), "create_window": inspect.getsource(wf.create_window)}
    for _name, segment, needle, replacement, count in PATCHES:
        if segment is None:
            continue
        if segments[segment].count(needle) != count:
            raise PatchError(f"{segment}: expected {count} of {needle.strip().splitlines()[0]!r}")
        segments[segment] = segments[segment].replace(needle, replacement)
    wf.__dict__.update({"_HUD_SCALE": 1.0, "_hud_prepare": hooks["prepare"], "_hud_show": hooks["show"],
                        "_hud_before_form": hooks["before_form"]})
    for segment in ("BrowserView", "create_window"):  # BrowserView first: create_window's new code refers to it.
        exec(compile(segments[segment], wf.__file__, "exec"), wf.__dict__)  # noqa: S102 - pinned, checked source
    ec.EdgeChrome.on_navigation_start = hooks["navigation_start"]
    ec.EdgeChrome.on_script_notify = hooks["script_notify"]
