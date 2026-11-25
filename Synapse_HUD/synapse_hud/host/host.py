"""The window host (ARC-0011, IMP-0010): every dock its own frameless pywebview/WebView2 window, drawn by the live
page (synapse_hud/pages/hud.html) from drawing.model(), plus the trusted ask surface.

Windows. Each shown dock (a top-level dock not held hidden or hidden by a show) gets a window. Before it is ever shown
(_prepare, on the window's thread) the flags go on in the proven order: capture exclusion while the window is not
layered; WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW and topmost; click-through (the dock's frame.click_through, off in edit
mode) by WS_EX_LAYERED and WS_EX_TRANSPARENT, turned off by removing only WS_EX_TRANSPARENT. The page is see-through
(black back colour, DWM per-pixel blending, WebView2's background transparent). A window is shown without activation
once its page has drawn; it is placed and sized from the dock's settings and what the page drew (place.py).

Tooltips. A key's tooltip is drawn in one window of its own (TIP_DOCK, tip.html), made once, click-through, never
focused, capture-excluded and put away while no tooltip shows, as Synapse_Overlay's keys use the system tooltip, a
window of its own. The dock's page says which key's tooltip shows and where the key and dock are in its frame; the
tooltip window draws it from that dock's model where the dock would have placed it. Showing or hiding a tooltip never
moves, grows or redraws a dock's window (docs/evidence/click-under-tooltip).

Menus. A dock's open menu is drawn in one window of its own (MENU_DOCK, menu.html), made once, never focused,
capture-excluded, topmost and put away while no menu shows, as Synapse_Overlay's right-click menu is (its Popup). The
dock's page keeps the menu's state and says which menu is open and where its element and dock are in its frame; the
menu window draws it from that dock's model where the dock would have placed it. Opening or shutting a menu never
moves, grows or redraws the dock's window: a menu that opened above its dock moved the window's origin in two steps,
and a click pressed between them did nothing (docs/evidence/menu-window). The menu window takes clicks: an entry acts
as the owner only on his real press and release in that window, where its page got the click (by_owner, as on a dock);
what only changes the menu (a picker, a warning, a confirm line, shutting it) goes back to the dock's page.

Focus. A window can take focus only while the pointer is over one of its text fields (WS_EX_NOACTIVATE comes off on
hover and back on leaving); a field counts as focused only while its window is the foreground, because WebView2 moves
page focus into a field when any part of a non-activating window is clicked: a page focus without the foreground is
blurred at once. When the field loses focus the window gives the foreground back to the window that had it.

Stacking. Only a first show, the owner's mouse-down on a window and an agent's raise (a show or open of the dock through
the view) bring a window to the front; redraws, fits and moves keep its place. After any raise, docks set keep_above
are lifted again, and the ask surface last, so it stays above every other window.

Edit mode (the view's edit flag, turned on and off by the edit capability): docks show their title bar as their
title_bar setting says; dragging the title bar moves a dock, the corner grip resizes it, by the owner's own mouse movement
only (Raw Input; a program moving the cursor moves nothing); on release the move is written back as the dock's
placement offsets and the size as sizing {mode: resizable, size}. Locked docks do not move.

Bypass warnings (core/approvals.py): a dock per client in bypass, opened while it is on and kept above other
windows; its x puts that client back to ask (Approvals.warning_closed), as hud.override's x turns the override off.

The trusted ask surface: the dock hud.ask (in the sealed store.surfaces, which agents can neither see nor change)
shows the oldest pending ask, naming the caller, the action and the node, above every other window. Only a real mouse
click on its Approve or Refuse button answers it: the press and the release seen by Raw Input
(win32.Clicks) as not injected (no SendInput or mouse_event from any program counts), the press sent by Windows to
that window, both inside it where the page got them, pressed at least the permission defaults' answer_after_s after
this ask was drawn there (a click meant for what was under the pointer before never answers it), on the ask the page
drew (its press names it). Each real press is bound to the page's own mouse-down for it as that comes and used up
there, so it counts for that click alone, never for a later one (bind_press). The host itself then calls
Permissions.approve or refuse with by='owner' and hands the outcome to Answers (the asking agent collects its grant
once with the answer tool). Nothing an agent can reach calls these. The ask's expiry is the permission engine's
monotonic number and is never shown as a clock time.

A panel a button opens (a dock whose show.when is opened: the settings window, the Services panel, the stack
monitor) shows only while
the view has it open: the button's open capability opens it and, with mode toggle, a second press shuts it, as does
its title bar's x; that is live state, so a restart starts it shut. A dock whose frame.moves_any_time is set moves
and resizes without edit mode, as Synapse_Overlay's settings and menu panels do. A service list (the Services panel) is drawn from the runner's lines (view values);
a click on one of its controls names the line it was drawn on and the control, and runs only if that line still has
that name and still offers that control; anything refused, then or after the owner's Approve, shows at the top of the
list as the list's own refusal words until his next click there, so no refusal is lost.

The Cameras panel (a camera list) is drawn from the cameras' lines (core/cameras/cameras.py, as Synapse_Overlay's
control.py _cameras): a click on a line's control names the line it was drawn on and the control, runs only if that
line is still there with that name (else "the list changed; try again") and the camera on it still offers that control,
and a refusal shows at the top of the panel ("Not done: ..."). A camera window (a camera view in a dock of its own, made
per camera) shows its camera's picture from the tool server's port and its Start or Stop in its title bar; its x ends
it, as Close does. Settings' Cameras rows say each camera's Connected or Disconnected status (cameras.row_view), and a
camera renamed there retitles its window (the registry's on_change, cameras.setting_changed).

The Screens panel (a screen list) is drawn from the screens' lines (core/screens/screens.py, as Synapse_Overlay's
control.py _screens): one card per screen with its switches. A click on a switch names the card it was drawn on (its
place and the screen's name) and the switch; it runs only if that card is still there with that name (else "the list
changed; try again") and drew that switch (else "<field> is not set here"), with the value the switch showed turned
over; a refusal shows at the top of the panel ("Not done: ...").

A run of the owner's own that a rule asks him about first (Disable and Restart on the Services panel) waits on the ask;
his Approve makes it go on with the grant (Behaviours.resume) and his Refuse cancels it. An ask that carries its own
words (the capability's: what Synapse will do) shows them in place of the surface's own lines.

The Layout panel (a dock whose show.when is opened, as Synapse_Overlay's Layout menu panel): a click on one of its
controls (an act) names the control, the line's index and label as drawn and the act; it runs only if that line is
still there with that label and still offers that act (the overlay's "the list changed; try again"), then the act's
behaviour on the layout the line names. A refusal shows under the panel's title as "Not done: <reason>" until the next
click there or the panel opens again. Layouts per program (REQ-0028): the program scan's start and end of a program
and the foreground watch (foreground.py) feed layouts.Switch.

The Lights panel (a light list, as Synapse_Overlay's Lights menu panel): a switch or the Brightness slider (on release)
names its row and the value; it runs only if the panel drew that row and still draws it, then the list's behaviour sets
that lighting setting through its schema. A refusal shows under the panel's title as "Not done: <reason>". The lights
worker (core/lighting) is the service's, not the host's: the host never talks to a light.
The bell (any button whose open behaviour targets a dock holding an attention list) shows the open attention
items' count and, from style.button, rings while one needs the owner (needs_you, or urgent even in quiet hours) unless
bell_animation is off or Windows' reduce motion is on, and chimes once per newly loud item when bell_sound is on
outside quiet hours. Its dock (show.with_attention) shows while closed if an item needs him, and the bell timers hide
it, never while Hide everything is on or its panel is open. The attention panel draws the items from the view; a click
on an answer, Dismiss or Show names the item and the act, and runs only if the drawn panel still offers it. An agent's
attention_show (core/attention.py show) moves the bell's dock to a bell place (attention.bell_at, placed by
attention.bell_placement from the dock's grid) until the call ends; the owner's press on the bell sends it home
(bell_pressed), and the panel opens on the item an agent called him to (take_open_on).

Hotkeys (REQ-0032). Synapse's own keys are the hotkeys setting, held on a thread of their own (win32.Hotkeys, by the
rules of config.hotkeys: core/hotkeys.py): a change in Settings is held at once, no restart; a key another program
holds leaves the action on its old key, said under Settings' Hotkeys group and tried again every retry_s. While
Synapse_Overlay's service holds its mutex the HUD holds none, so the overlay's keys are never taken (ARC-0011,
ARC-0015). A press counts only while the modifiers its key needs are held on a keyboard device (Raw Input on the
hotkey thread, as clicks are checked; every modifier let go when Windows switches desktop, as Ctrl+Alt+Del and Win+L do); one a program makes up with SendInput does nothing and is logged. A press runs what the record names for
that action, as the owner: a behaviour of its own (Hide everything with
the Notifications dock hidden too; the launcher opened or put away) or a key pressed as his click (Edit, Theme,
everything shown first). While a Settings keycap waits on a key (the page's keys message, only from a window that drew
one) every key is let go so the press reaches the page.

The launcher (REQ-0049, core/launcher.py; Synapse_Overlay host.py open_launcher, dismiss): its hotkey opens its dock
(show.when opened, over_everything: it shows while Hide everything is on). As it opens the window in front is
remembered; once shown, its window may activate, takes the foreground and its search field the keyboard. Escape, a
command run, another app taking the foreground or the hotkey again puts it away and gives the foreground back to that
window. A click on a command runs it as the owner (by_owner). Enter runs the highlighted one when its entry allows it
(by_key: every shipped entry), and only the owner's own Enter while the launcher has the keyboard (real_enter: an Enter
key-down on a keyboard device just before, used once): the second exception to keys acting as nobody (the owner, 19
November 2026: Enter runs every launcher entry, as Synapse_Overlay's). Nothing runs once the launcher is put away.

Hiding for full-screen video (REQ-0024, video.py, Synapse_Overlay autohide.py and host.py hidden_why): with the
video_hide setting on, a thread of its own looks every config.video_hide tick_s for a full-screen window in front while
a Windows media session plays; every dock whose centre is on that monitor is then not wanted, the Notifications dock
too, until the video has been gone grace_s. A notification created since the video began and still open brings back
the bell's dock (show.with_attention) and an open attention panel, with the bell alone in its dock (every other key
left out, as Hide everything leaves keys out). Never hidden by it: the trusted ask surface (sync_ask) and docks set
keep_above (an ask or a standing warning).

Per-dock auto-hide (REQ-0003, REQ-0043; core/autohide.py, Synapse_Overlay host.py autohide_loop): a thread of its own
looks at the pointer every config.auto_hide tick_s. A dock with frame.auto_hide_s (Gaming's and Quiet's panels: 10)
hides once the pointer has been away from its place that long, a field in it focused or edit mode on counting as the
pointer over it, and shows again when the pointer comes over where it sits; opened afresh, shown by an agent or
changed in its records it shows again for its time. A dock shown on hover stays hidden until the pointer is over its
place (drawn once, never shown, so that place is known) and goes hover_hide_s after it leaves. A dock shown on its
hotkey shows while its own key (held on the hotkey thread with Synapse's own keys, let go while no shown dock names it)
has it on. A dock with hide_under_pointer goes while the pointer is over it, only while it lets clicks through. Edit
mode shows them all. These come after every other reason a dock is hidden (Host.why_not: hover, timer, hotkey,
under_pointer). A rule that fails autohide's checks is not used and said once in the log.
"""
from __future__ import annotations

import base64
import json
import os
import queue
import threading
import time
import traceback
from pathlib import Path

from synapse_hud import lifecycle
from synapse_hud.core import apps as apps_mod
from synapse_hud.core import autohide as autohide_mod
from synapse_hud.core import drawing, layouts, readers
from synapse_hud.core import hotkeys as hotkeys_mod
from synapse_hud.core import launcher as launcher_mod
from synapse_hud.core.alerts import Alerts
from synapse_hud.core.attention import bell_placement, panel_order
from synapse_hud.core.behaviours import TERMINAL
from synapse_hud.core.cameras.cameras import window_key
from synapse_hud.core.lighting import lights as lights_mod
from synapse_hud.core import bars as bars_mod
from synapse_hud.core import monitor as monitor_core
from synapse_hud.core.monitor import CardsPage, Sampler
from synapse_hud.core.capabilities import CapabilityError, set_shown
from synapse_hud.core.permissions import OWNER
from synapse_hud.core.programs import is_script
from synapse_hud.core.services_run import fill
from synapse_hud.core.settings import Registry, SettingsError
from synapse_hud.core.store import NotFound, StaleRevision, StoreError
from synapse_hud.core.tree import Tree
from synapse_hud.pages import HUD_PAGE, MENU_PAGE, TIP_PAGE

from . import place, video as video_mod, win32

ASK_DOCK = "hud.ask"
OVERRIDE_DOCK = "hud.override"  # The override's standing warning (REQ-0046), open while the override is on.
TIP_DOCK = "hud.tip"  # The tooltip window's name (its title): no dock record, the host's own window.
MENU_DOCK = "hud.menu"  # The menu window's name (its title): no dock record, the host's own window.
MENU_STATES = ("pick", "confirm", "armed", "field")  # A dock's menu's state, as its page says it.
RELAYED = ("pick", "confirm", "armed")  # What the menu window may ask the dock's page to show on its menu (not field:
# a Rename field opens only on the owner's real click there, checked here: open_field).
ASK_TEXTS = ("hud.ask.what", "hud.ask.where")
APPROVE, REFUSE = "hud.ask.approve", "hud.ask.refuse"
TICK_S = 0.25
DRAG_STEP_S = 0.015
REDRAW_S, REDRAW_MANY, REDRAW_LOG_S = 2.0, 5, 10.0  # A dock drawn more than 5 times in 2 s is logged, once per 10 s.
DRAG_LIMIT_S = 120
FOCUS_SETTLE_S = 0.3
OFFSCREEN = -32000
CLICK_FRESH_S = 2  # A press or release older than this when the page's message arrives was not the one that sent it.
CATCH_UP_S = 0.25  # How long a page's message waits for the raw input of its click (posted at the same time) to be read.
ORDER_WAIT_S = 1  # How long a window's page message waits for the one the page sent before it to be matched.
CLICKS = ("press", "choose", "control", "drag", "setting", "act")  # Page messages that act as the owner on his own click.
LEAVE_MAX_MS = 600  # A window's closing motion never holds it longer (Synapse_Overlay host.py LEAVE_MAX_MS).
SNAP_CALL = ("Page.captureScreenshot", json.dumps({"format": "png", "fromSurface": True,  # scene_snapshot (REQ-0048).
                                                   "captureBeyondViewport": False}))
CHIME_FRESH_S = 5  # The bell's chime is handed to its page this long after it came, so a window drawn later never
# plays an old one.


class Dirty(threading.Event):
    """The host's redraw flag. set() (every listener's) draws every dock again; set(docks) only those docks, for a
    change nothing else reads (a program button's state, which only its own dock draws). One plain set() before the
    loop takes it makes the next drawing whole again."""

    def __init__(self):
        super().__init__()
        self._guard = threading.Lock()
        self._only = set()  # The docks to draw again; None: every dock.
        self.idle = threading.Event()  # Set while no drawing is asked for, being made or still to be drawn by a page.
        self.idle.set()
        self._making = False  # The loop took a drawing and has not handed it out yet.

    def set(self, docks=None):
        with self._guard:
            if docks is None:
                self._only = None
            elif self._only is not None:
                self._only |= set(docks)
            super().set()  # Inside the lock: a take() between storing the docks and raising the flag would drop them.
            self.idle.clear()

    def handed(self, pages_done):
        """The loop has handed out the drawing it took: idle, unless another was asked for since or a page has not
        drawn what it was handed yet (pages_done false: drawn() then says so)."""
        with self._guard:
            self._making = False
            if pages_done and not super().is_set():
                self.idle.set()

    def drawn(self, pages_done):
        """A page drew what it was handed: idle once every page has (pages_done), unless a drawing is asked for or
        being made."""
        with self._guard:
            if pages_done and not self._making and not super().is_set():
                self.idle.set()

    def clear(self):
        with self._guard:
            self._only = set()
            super().clear()

    def take(self):
        """(whether it was set, the docks to draw again: None for every dock) since the last take; cleared."""
        with self._guard:
            was, only, self._only = self.is_set(), self._only, set()
            self._making = was
            super().clear()
        return was, only


def _real(event, rect, now, at, scale):
    """A real press or release inside rect (the window, device px), where the page says it was (at: clientX, clientY
    in page px, so a click elsewhere is not passed off as this one), seen at most CLICK_FRESH_S before now."""
    _n, _kind, t, x, y, injected = event[:6]
    px, py, near = rect[0] + at[0] * scale, rect[1] + at[1] * scale, 2 * scale + 2
    return (not injected and rect[0] <= x < rect[0] + rect[2] and rect[1] <= y < rect[1] + rect[3]
            and abs(x - px) <= near and abs(y - py) <= near and now - t <= CLICK_FRESH_S)


def real_press(events, rect, root, now, at, scale, mark=None):
    """The oldest primary-button press Raw Input saw, not yet used (win32.Clicks.take()), that is the owner's own press
    where the page's mouse-down was, as (its number,), or None: real (_real), sent by Windows to the window root (a
    press that went to another window, through a click-through dock say, is not this window's) and made after input
    tick mark (so a press a mouse-down of this page has had is never bound again)."""
    if not (rect and at and root):
        return None
    for event in events:
        if event[1] == "down" and event[6] == root and win32.later(event[7], mark) and _real(event, rect, now, at, scale):
            return (event[0],)
    return None


def on_step(value, entry):
    """A slider entry's value as the page sent it, if it is one of the entry's steps (minimum to maximum by step, as the
    menu entry record says: Opacity 0.2 to 1 by 0.05), else None."""
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return None
    low, high, step = entry["minimum"], entry["maximum"], entry["step"]
    n = round((value - low) / step)
    snapped = round(low + n * step, 6)
    if abs(snapped - value) > 1e-6 or not low - 1e-9 <= snapped <= high + 1e-9:
        return None
    return int(snapped) if snapped == int(snapped) else snapped


def real_release(events, number, rect, now, at, scale):
    """The release of press number as (its number,), or None: the next primary-button event Raw Input saw after that
    press, a real release (_real) where the page says the click was."""
    if not (rect and at):
        return None
    after = [e for e in events if e[0] > number]
    return (after[0][0],) if after and after[0][1] == "up" and _real(after[0], rect, now, at, scale) else None


def parts(model):
    """A model as {part: JSON text}: each top-level value, and each entry of a top-level object on its own (a node, a
    menu, an asset, a view part), so a change is sent as the parts that changed (Window.payload)."""
    out = {}
    for k, v in model.items():
        if isinstance(v, dict) and v:
            for sub, w in v.items():
                out[(k, sub)] = json.dumps(w, ensure_ascii=False, separators=(",", ":"))
        else:
            out[(k,)] = json.dumps(v, ensure_ascii=False, separators=(",", ":"))
    return out


class Turn:
    """A window's page messages handled in the order the page sent them (pywebview runs each on a thread of its own,
    so a later one can overtake): order is the number the host gave the message on the window's UI thread as it came
    (_script_notify). Waits up to ORDER_WAIT_S for the one before it; late: it did not come in its turn, so it never
    counts as the owner's click. done() lets the next one go."""

    def __init__(self, window, order):
        self.window, self.order, self.late = window, order, False
        if not isinstance(order, int) or isinstance(order, bool):
            self.order = None
            return
        with window.turns:
            if window.turn >= order:
                self.late = True  # Numbered before one already let go.
            elif not window.turns.wait_for(lambda: window.turn >= order - 1, ORDER_WAIT_S):
                self.late = True

    def done(self):
        if self.order is not None:
            with self.window.turns:
                self.window.turn = max(self.window.turn, self.order)
                self.window.turns.notify_all()
            self.order = None


class Api:
    """A window's js_api: the page's only way to the host. The window it belongs to is fixed here, so a page can only
    ever speak for itself."""

    def __init__(self, window):
        self._window = window

    def page_message(self, message):
        self._window.host.on_message(self._window, message)


class Window:
    def __init__(self, host, node_id, ask=False, tip=False, menu=False):
        self.host, self.node_id, self.ask, self.tip, self.menu = host, node_id, ask, tip, menu
        self.title = f"Synapse HUD {node_id}"
        self.pw, self.hwnd = None, 0
        self.ready = threading.Event()
        self.lock = threading.RLock()
        self.visible = self.shown_before = self.closed = self.dragging = False
        self.want = False
        self.sent = None  # The model JSON last handed to the page.
        self.seq = 0  # Counts the models handed to the page; its drawn message names the one it drew.
        self.paged = None  # What the page holds: (seq, parts()) as last sent; None until it has a model.
        self.cause = None  # (cause, seq): the first model handed after the host's last cause (a press), until drawn.
        self.cause_done = None  # The last cause whose drawing was logged for this dock.
        self.laid = {}  # Edit mode's bar shown or not -> (mark, layout key, drawn): the last layout placed (Host._lay).
        self.laid_seq = None  # The seq of the last drawing kept in laid.
        self.model = None  # The model last handed to the page.
        self.changed = None  # What that model changed from the one before (note_drawn).
        self.draws, self.redraw_logged = [], -REDRAW_LOG_S  # The page's recent draws (monotonic s, seq) and last log.
        self.drawn = None  # The page's last drawn message.
        self.dock = None  # The dock's rect at the last fit (device px), with its edit-mode title bar if it shows.
        self.seen = None  # The dock's own place at the last fit: its rect without that title bar (place.with_bar).
        self.key_at = None  # (where, {key id: [x, y]}): each key's screen place (device px) when last placed whole.
        self.kept = None  # The key a dock Hide everything shrank was last placed by, and where (Host._keep_key).
        self.frame = None  # Where the page was told the dock sits on its monitor's work area (page px).
        self.ratio_off = None  # The page's device pixel ratio last logged as not the window's scale.
        self.form = self.controller = None  # pywebview's form and its WebView2 controller (pin_scale).
        self.pinned = None  # The scale the page was last set to draw at.
        self.scale_seen = None  # The window's scale at the host's last look at the display (Host.watch_display).
        self.blur_seq = 0  # Counts focus and blur messages: a blur decides only if nothing came after it.
        self.shown_n = 0  # Counts the times it was opened (the page's open motion plays once for each).
        self.leaving = None  # While its closing motion plays: when it ends (monotonic s).
        self.click_through = False
        self.let_in = False  # scene_capture: let into captures and not yet read back as kept out (Host._capture_switch).
        self.capture_job = None  # scene_capture: (done, box) of the last switch handed to its thread (Host._capture_switch).
        self.hover = self.focused = self.over = False
        self.prev = 0  # The foreground window before a field took focus.
        self.turns, self.turn = threading.Condition(), 0  # Page messages handled in the page's order (Turn).
        self.press = None  # The real press bound to the page's last mouse-down (bind_press), until a click uses it.
        self.mark = None  # The input tick a press must come after to be bound to the next mouse-down.
        self.jobs = queue.Queue()
        threading.Thread(target=self._work, daemon=True, name=f"window-{node_id}").start()

    # The page, through a worker: pywebview's run_js waits for the page, so never on the window or bridge threads.

    def _work(self):
        while True:
            job = self.jobs.get()
            if job is None:
                return
            draws = [job] if job[0] == "draw" else []
            while job[0] == "draw":  # Only the newest model matters.
                try:
                    nxt = self.jobs.get_nowait()
                except queue.Empty:
                    break
                if nxt is None:
                    return
                if nxt[0] != "draw":
                    self.jobs.put(nxt)
                    break
                draws.append(nxt)
            job = draws[-1] if draws else job
            try:
                if self.closed or not self.ready.wait(60):
                    continue
                if job[0] == "draw":
                    self.pw.run_js(f"window.synapseHud && window.synapseHud.draw({self.payload(job[1], job[2])}, "
                                   f"{job[2]})")
                elif job[0] == "js":
                    self.pw.run_js(job[1])
            except Exception:  # noqa: BLE001 - one failed job must not stop the window's queue.
                with self.lock:
                    self.paged = None  # Not known to have reached the page: the next model goes whole.
                self.host.log(f"{self.node_id}: {traceback.format_exc(limit=3)}")

    def payload(self, model, seq):
        """What the page is sent for model, as Synapse_Overlay sends a part only what changed (a key's state, the part
        it opens): the model whole while the page holds none, else only the parts that differ from what it holds
        (parts()) and the parts gone, with the seq of the model they change. The page draws it and changes only the
        elements that differ (draw.js morph)."""
        now = parts(model)
        with self.lock:
            paged, self.paged = self.paged, (seq, now)
        if paged is None or self.tip or self.menu:  # The tooltip and menu windows hold one each: sent whole.
            return json.dumps({"full": model}, ensure_ascii=False, separators=(",", ":"))
        base, was = paged
        put = ",".join(f"[{json.dumps(list(k), ensure_ascii=False)},{t}]" for k, t in now.items() if was.get(k) != t)
        gone = json.dumps([list(k) for k in was if k not in now], ensure_ascii=False, separators=(",", ":"))
        return f'{{"base":{base},"set":[{put}],"del":{gone}}}'

    def note_drawn(self, seq, now=time.monotonic):
        """The page drew. A dock drawn more than REDRAW_MANY times in REDRAW_S is logged (at most once per REDRAW_LOG_S):
        how many draws were new models from the host and how many the page made itself, and what changed in the
        model, so a dock that keeps redrawing on the owner's PC says why (16 November 2026: tooltips came and went while
        the pointer rested on a key, which a VM did not show)."""
        t = now()
        self.draws = [d for d in self.draws if t - d[0] <= REDRAW_S] + [(t, seq)]
        if len(self.draws) <= REDRAW_MANY or t - self.redraw_logged < REDRAW_LOG_S:
            return
        self.redraw_logged = t
        models = len({s for _, s in self.draws})
        self.host.log(f"{self.node_id}: drawn {len(self.draws)} times in {REDRAW_S:g} s ({models} models from the host, "
                      f"{len(self.draws) - models} redraws of its own); last change: {self.changed or 'none'}")

    def draw(self, model):
        text = json.dumps(model, ensure_ascii=False, separators=(",", ":"))
        with self.lock:
            if text == self.sent:
                return False
            before = self.model or {}
            self.changed = ", ".join(sorted(  # What this model changes, for note_drawn: its top keys and view keys.
                [k for k in set(model) | set(before) if k != "view" and model.get(k) != before.get(k)] +
                ["view." + k for k in set(model.get("view") or {}) | set(before.get("view") or {})
                 if (model.get("view") or {}).get(k) != (before.get("view") or {}).get(k)]))
            self.sent, self.model = text, model
            self.seq += 1
            seq = self.seq
            cause = getattr(self.host, "cause", None)
            if cause is not None and cause != self.cause_done and (self.cause is None or self.cause[0] != cause):
                self.cause = (cause, seq)  # The first model that cause brought (press_drawn logs it).
        self.jobs.put(("draw", model, seq))
        return True

    def press_drawn(self, drawn, now):
        """The page drew. If it drew the first model handed after the host's last cause (the owner's press, a program
        starting), how long from that cause to drawn is logged, once per dock; a page's own drawing straight after
        its own press (a right-click menu, a confirm line) is logged from the page's own figure (local_ms)."""
        seq, local = drawn.get("seq"), drawn.get("local_ms")
        with self.lock:
            pending = self.cause
            if pending is not None and isinstance(seq, int) and not isinstance(seq, bool) and seq >= pending[1]:
                self.cause, self.cause_done = None, pending[0]
            else:
                pending = None
        if pending is not None:
            _n, at, what = pending[0]
            self.host.log(f"{self.node_id}: drawn {round((now - at) * 1000)} ms after {what}")
        elif isinstance(local, (int, float)) and not isinstance(local, bool):
            self.host.log(f"{self.node_id}: drawn {round(local)} ms after its own press (the page's own drawing)")

    # The window.

    def create(self, webview):
        work = place.work({}, win32.monitors())
        self.host.by_title[self.title] = self  # Before: once the loop runs, the window is made (and prepared) inside.
        self.pw = webview.create_window(
            self.title, url=str(TIP_PAGE if self.tip else MENU_PAGE if self.menu else HUD_PAGE), js_api=Api(self), width=work[2], height=work[3], x=OFFSCREEN,
            y=OFFSCREEN, resizable=False, min_size=(1, 1), frameless=True, easy_drag=False, shadow=False, focus=False,
            on_top=False, transparent=True, background_color="#000000", text_select=False, zoomable=False,
            draggable=False)

    def prepared(self, browser):
        """On the window's thread, before it is ever shown: the ARC-0011 flags in the proven order."""
        self.hwnd = browser.Handle.ToInt64()
        blended = win32.see_through(self.hwnd)
        excluded = win32.exclude_from_capture(self.hwnd)  # Not layered yet: Windows refuses it after.
        self.click_through = self.host.wants_click_through(self)
        flags = win32.WS_EX_NOACTIVATE | win32.WS_EX_TOOLWINDOW
        if self.click_through:
            flags |= win32.WS_EX_LAYERED | win32.WS_EX_TRANSPARENT
        after = win32.set_ex(self.hwnd, add=flags)
        win32.to_front(self.hwnd, win32.rect(self.hwnd))
        self.host.log(f"{self.node_id}: window 0x{self.hwnd:x} blended {blended} capture-excluded {excluded} "
                      f"affinity 0x{win32.affinity(self.hwnd) or 0:x} ex 0x{after:x} topmost "
                      f"{bool(win32.ex(self.hwnd) & win32.WS_EX_TOPMOST)}")
        self.form = browser
        control = browser.browser.webview
        if _controller(control) is None:
            control.CoreWebView2InitializationCompleted += lambda sender, _args: self.pin_scale(sender)
        else:
            self.pin_scale(control)

    def pin_scale(self, control):
        """On the window's thread, once WebView2 is up: one page pixel is the window's own DPI scale in device pixels,
        as placing, sizing and click matching all take it to be (and as the render tool draws). Left to itself
        WebView2 draws at the monitor's scale times Windows' text size (Accessibility > Text size), so at 150% with
        text at 110% the page drew every dock 10% bigger than its window: cut off, and real clicks missed where the
        host looked. Its own monitor-scale tracking is off, or it sets that product again; keep_scale follows the
        window's scale instead. (Putting the value back from RasterizationScaleChanged fought WebView2 and the page
        never loaded.)"""
        try:
            controller = _controller(control)
            if controller is None:
                self.host.log(f"{self.node_id}: WebView2 has no controller; the page's scale is not pinned")
                return
            controller.ShouldDetectMonitorScaleChanges = False
            self.controller = controller
            self.keep_scale()
        except Exception:  # noqa: BLE001 - a .NET event handler: logged, and the window still shows.
            self.host.log(f"{self.node_id}: page scale not pinned: {traceback.format_exc(limit=4)}")

    def keep_scale(self, scale=None):
        """On the window's thread: the page's scale set to the window's now (another monitor, or the scaling changed),
        or to scale (the tooltip window draws at the scale of the dock it shows for)."""
        scale = scale or win32.scale(self.hwnd)
        if self.controller is not None and self.pinned != scale:
            self.controller.RasterizationScale = scale
            self.pinned = scale

    def follow_scale(self, scale):
        """From any thread: the window's scale is now scale; its page follows on the window's thread."""
        if self.controller is not None and self.pinned != scale and self.form is not None:
            from System import Action
            self.form.BeginInvoke(Action(lambda: self.keep_scale(scale)))

    def rescale(self, scale):
        """The display changed: the page is set to the window's scale now and handed its model again at the next sync
        even if it is the same, so it draws at that scale and its drawn message places the dock at its new size."""
        self.follow_scale(scale)
        with self.lock:
            self.sent = None

    def set_click_through(self, on):
        if not self.hwnd or on == self.click_through:
            return
        with self.host.capture_switch:
            if on:  # Let into captures for a picture, or not yet read back as kept out after one (a restore that
                # timed out): layered now, Windows would refuse to keep it out again. Noted before the look, so a
                # restore that lands after it asks for the redraw that makes it click-through (Host._capture_switch).
                self.host.capture_deferred.add(self.node_id)
                if self.host.capture_on or self.let_in:
                    return
                self.host.capture_deferred.discard(self.node_id)
            self.click_through = on
            if on:
                win32.set_ex(self.hwnd, add=win32.WS_EX_LAYERED | win32.WS_EX_TRANSPARENT)
            else:
                win32.set_ex(self.hwnd, remove=win32.WS_EX_TRANSPARENT)  # Only TRANSPARENT: affinity stays.

    def on_thread(self, fn):
        """Run fn on the window's own thread (its form's), without waiting."""
        from System import Action
        self.form.BeginInvoke(Action(fn))

    def page_png(self, wait_s):
        """scene_snapshot: the page as WebView2 draws it now, PNG bytes at the window's own pixel size (DevTools'
        screenshot of the view, Synapse_Overlay host.py _snap_page). Started on the window's thread, waited for here."""
        box, started = {}, threading.Event()

        def start():
            try:
                box["task"] = self.form.browser.webview.CoreWebView2.CallDevToolsProtocolMethodAsync(*SNAP_CALL)
            except Exception as e:  # noqa: BLE001 - said as this window's error.
                box["error"] = e
            finally:
                started.set()
        self.on_thread(start)
        if not started.wait(wait_s):
            raise TimeoutError(f"its window did not answer within {wait_s} s")
        if box.get("task") is None:
            raise RuntimeError(f"its browser is not ready ({type(box.get('error')).__name__})")
        if not box["task"].Wait(int(wait_s * 1000)):
            raise TimeoutError(f"its browser did not answer within {wait_s} s")
        return base64.b64decode(json.loads(str(box["task"].Result))["data"], validate=True)

    def close(self):
        self.closed = True
        self.jobs.put(None)
        try:
            if self.pw is not None:
                self.pw.destroy()
        except Exception:  # noqa: BLE001 - already gone.
            pass

    # Focus (ARC-0011 r5).

    def field(self, on):
        if self.click_through or not self.hwnd:
            return
        with self.lock:
            self.over = on  # The pointer is over a field (the page says so as it enters and leaves one).
            if on and not self.hover:
                self.hover = True
                front = win32.foreground()
                if front and front not in self.host.hwnds():
                    self.prev = front
                win32.set_ex(self.hwnd, remove=win32.WS_EX_NOACTIVATE)
            elif not on and self.hover and not (self.focused and win32.foreground() == self.hwnd):
                self.hover = self.focused = False
                win32.set_ex(self.hwnd, add=win32.WS_EX_NOACTIVATE)

    def let_go_keys(self):
        """Put away while one of its fields could take the keyboard (the menu window shut on a choice): it takes focus
        again only once the pointer is over a field, and the window in front before it took focus gets it back."""
        if not self.hwnd:
            return
        with self.lock:
            if not (self.hover or self.focused):
                return
            self.over = self.hover = self.focused = False
            self.blur_seq += 1
            win32.set_ex(self.hwnd, add=win32.WS_EX_NOACTIVATE)
            prev, self.prev = self.prev, 0
        gave = win32.foreground() == self.hwnd and win32.give_foreground(prev)
        self.host.log(f"{self.node_id}: put away with a field; foreground given back {gave}")

    def focus_page(self):
        """Keyboard focus into the page, on the window's thread, after the window took the foreground (the
        launcher's hotkey; Synapse_Overlay focus_page). Refused, its search field waits for a click."""
        form = self.form
        if form is None:
            return

        def focus():
            try:
                form.browser.webview.Focus()
            except Exception as e:  # noqa: BLE001 - logged; the field then waits for a click.
                self.host.log(f"{self.node_id}: could not focus the page: {type(e).__name__}")
        try:
            self.on_thread(focus)
        except Exception as e:  # noqa: BLE001 - the form is gone.
            self.host.log(f"{self.node_id}: could not focus the page: {type(e).__name__}")

    def page_focus(self):
        with self.lock:
            self.blur_seq += 1
            front = win32.foreground()
            if front == self.hwnd:
                self.focused = True
        if front == self.hwnd:
            self.host.log(f"{self.node_id}: field focused with the foreground")
            return
        self.host.log(f"{self.node_id}: page focus without the foreground (0x{front:x}); blurred")
        self.jobs.put(("js", "document.activeElement && document.activeElement.blur()"))

    def page_blur(self):
        """A field lost focus. While the window activates WebView2 blurs the field and focuses it again at once, so the
        blur decides only if no focus follows within FOCUS_SETTLE_S."""
        with self.lock:
            self.blur_seq += 1
            seq = self.blur_seq
        threading.Timer(FOCUS_SETTLE_S, self._blur_settled, args=(seq,)).start()

    def _blur_settled(self, seq):
        with self.lock:
            if seq != self.blur_seq or not self.focused:
                return
            self.focused = self.hover = False
            win32.set_ex(self.hwnd, add=win32.WS_EX_NOACTIVATE)
            prev, self.prev = self.prev, 0
            gave = win32.foreground() == self.hwnd and win32.give_foreground(prev)
            if self.over:  # Still under the pointer: the next click may focus it again, as Synapse_Overlay's field
                self.hover, self.prev = True, prev  # blur says field on again after focus_off. Taken off afresh: left
                win32.set_ex(self.hwnd, remove=win32.WS_EX_NOACTIVATE)  # off, the next click activated it 1 time in 3
                # in the VM; put on and off again as here, 4 in 4.
        self.host.log(f"{self.node_id}: field blurred; foreground given back {gave}"
                      + ("; the field is still under the pointer" if self.over else ""))


class Host:
    def __init__(self, store, permissions, behaviours, answers, log=lambda line: None, clock=time.monotonic,
                 runner=None, cameras=None, screens=None, attention=None, wall=time.time, linked=None, voice=None,
                 modes=None, kept=None, providers=None, runtime=None, approvals=None):
        self.store, self.permissions, self.behaviours, self.answers = store, permissions, behaviours, answers
        self.approvals = approvals  # core/approvals.py: Settings' Approvals group and the bypass warnings.
        self.containers = None  # core/containers.py, set by run_host: agents' containers (the owner's x, typed values).
        self.runner = runner  # The services Synapse runs (services_run.Runner): the service lists' lines.
        self.cameras = cameras  # the owner's cameras (cameras.Cameras): the camera lists' lines, the camera windows.
        self.screens = screens  # the owner's screens (screens.Screens): the screen lists' cards.
        self.attention = attention  # The attention items (core/attention.py): the bell and the attention panel.
        self.wall = wall  # The PC's clock, for quiet hours, item times and the bell's timers.
        # attention list id -> {"selected": item id or None, "notice": text or None}: the attention items' own, so an
        # agent's attention_show can open the panel on its item.
        self.attn_ui = attention.ui if attention is not None else {}
        if attention is not None:
            attention.monitors = lambda: [{"name": m["name"], "primary": bool(m["primary"])}  # attention_show's.
                                          for m in win32.monitors()]
        self.bell = None  # What the bell shows now (update_bell): count, state, chime number and when it chimed.
        self.chimed = None  # The open needs_you and urgent items the bell has counted (None: not looked at yet).
        self.attn_key = None  # What, of the items and the time, changes what is drawn (watch_attention).
        self.swept = 0.0
        self.notices = {}  # service list id -> its refusal line, until the owner's next click in it
        self.clock = clock
        self.clicks = win32.Clicks(clock)  # On while any HUD window shows: every click acting as the owner is checked.
        self.clicks_on = None
        self.ask_drawn = {}  # ask id -> (when the page drew it as it is now on the surface, _ask_look of that)
        self.view = behaviours.view
        self.models = drawing.Models(store)  # Each dock's model, built again only when what it is built from changed.
        self.epoch = 0  # Counts changes the models read that are not in the store (a secret saved in Settings).
        self.cause = None  # (n, when, what): the owner's last press, or a program scan's change; each dock drawn for it
        self.causes, self.cause_open = 0, False  # logs how long that took (Window.press_drawn).
        self.dock_ids = {}  # dock id -> (store generation, the ids of the nodes in it)
        self.tree = Tree(store, memo="generation")  # Each dock's settings read once per committed write, not per use.
        self.registry = Registry(store)
        self.notices = {}  # dock id -> the settings window's last refused change, shown until the next change or open
        self.refusals = 0
        self.log_line = log
        self.windows = {}  # dock id -> Window
        self.ask_window = None
        self.tip_window = None  # The tooltip window (TIP_DOCK).
        self.tip_on = None  # (dock window, key id, frame): the tooltip that shows, or is being drawn, for that dock.
        self.menu_window = None  # The menu window (MENU_DOCK).
        self.menu_on = None  # (dock window, menu node, frame): the menu that shows, or is being drawn, for that dock.
        self.ask_shown = None  # The ask id on the surface.
        self.by_title = {}  # Window titles are unique: "Synapse HUD <dock id>".
        self.lock = threading.RLock()
        self.capture_switch = threading.RLock()  # scene_capture: one capture switch at a time (REQ-0048).
        self.capture_gen, self.capture_on = 0, False  # Counts switches; whether the windows are let into captures.
        self.capture_deferred = set()  # Docks whose click-through waits for the picture to end (Window.set_click_through).
        self.snapshot_lock = threading.Lock()  # scene_snapshot: one at a time.
        self.dirty = Dirty()
        self.stopping = threading.Event()
        self.raises = []
        self.opens, self.open_count = {}, 0  # dock id -> {node, n}: a menu a behaviour opened beside node, to show
        self.closes = {}  # dock id -> n: its open menu closed by a press on another window, numbered like opens
        self.escape_watching = False  # A thread reads Escape while a menu shows (watch_escape).
        self.key_field = None  # [dock window, menu node, entry, shown]: the Rename field the owner opened (open_field).
        # The launcher (watch_launcher): the dock open now, the window in front when it opened (given the keyboard
        # back as it goes), whether it still has to take the keyboard, and whether it took the foreground.
        self.launcher_on, self.launcher_prev, self.launcher_due, self.launcher_took = None, 0, False, False
        self.clicks.on_press = self.outside_press
        self.webview = None
        self.monitors_seen = None  # win32.monitors() at the last look at the display (watch_display).
        self.text_scale = win32.text_scale()  # Windows' text size at the last look (watch_display): the docks' text.
        self.program_states = {}  # button id -> its program's state, open or idle (scan_programs)
        self.programs_now = threading.Event()  # Look at the programs again now (a press or menu entry ran one).
        self.program_said = 0  # Counts the states a run said (program_run), so a look begun before one never undoes it.
        behaviours.events.listeners.append(self.program_run)
        # A dock menu's Add an app list: the Start menu's apps, read on a thread of their own each time the list opens
        # (Synapse_Overlay docks.py op add); {"n", "state": loading, ready or failed, "list" or "reason"} or None.
        self.apps_list, self.apps_n, self.apps_for = None, 0, None
        self.start_apps = apps_mod.start_apps  # Windows' side of that list (tests stand in for it).
        self.browse_file = win32.browse_file  # Windows' open-file dialog for an entry's asks_file.
        self.browsing = False  # One open-file dialog at a time.
        # Each menu's note line (Synapse_Overlay's dock note): node id -> what a run from its menu is doing or said,
        # until the next choice on that menu; menu_runs: run id -> the node whose menu ran it, while it runs.
        self.menu_notes, self.menu_runs = {}, {}
        behaviours.events.listeners.append(self.menu_run)
        self.layout_switch = layouts.Switch(store, log=self.log)  # Layouts per program (REQ-0028).
        self.foreground = None  # foreground.ForegroundWatch while the host runs.
        # The stack monitor's sources, read on a thread of its own only while its panel is open (REQ-0034), except
        # the sources its alert rules read, which are read whether or not it shows; the rules are checked after each
        # read and post their items to the bell through the attention store (core/alerts.py, decision monitor-alerts).
        self.alerts = Alerts(store, attention, log=self.log)
        self.sampler = Sampler(store, readers.Context(store, permissions, runner=runner, linked=linked,
                                                      secret=self.registry.secret, providers=providers,
                                                      runtime=runtime, alerts=self.alerts),
                               on_change=self.dirty.set, background=self.alerts.background, after=self._alerts_checked)
        self.monitor_ui = {}  # monitor view id -> its panel's state: each logs card's filter and frozen lines, a detail
        self.linked = linked  # monitor_get's hosts: each one's last answer and what its last Set up said.
        # Settings, Monitor, Cards: each card's shown, tab and order, kept on the card (core/monitor.py CardsPage).
        self.registry.live["monitor_cards"] = CardsPage(store)
        if linked is not None:  # Settings' Linked hosts rows: each one's status and Set up (core/linked.py).
            setting = linked.setting_id()
            if setting:
                self.registry.extras[setting], self.registry.acts[setting] = linked.row_view, linked.act
            linked.listeners.append(self.dirty.set)
            linked.listeners.append(lambda: self.sampler.due("linked.hosts"))
        # Synapse's own hotkeys (REQ-0032): the rules from the hotkeys record, the keys held on win32.Hotkeys' thread.
        self.hotkey_rules = hotkeys_mod.Rules.load(store)
        self.holder = self.hotkeys = self.hotkeys_refused = None
        if self.hotkey_rules is not None:
            mutex = self.hotkey_rules.overlay_mutex
            self.holder = hotkeys_mod.Holder(self.hotkey_rules, win32.register_hotkey, win32.unregister_hotkey,
                                             blocked=lambda: lifecycle.held(mutex), log=self.log,
                                             on_change=self.dirty.set)
            self.hotkeys = win32.Hotkeys(self.holder, self.on_hotkey, self.hotkey_rules.retry_s)
        store.listeners.append(self.dirty.set)
        self.view.listeners.append(self._view_changed)
        if cameras is not None:
            cameras.listeners.append(self.dirty.set)  # The list, the pick, a window or a running camera changed.
            setting = cameras.setting_id()  # Settings' Cameras rows: each one's status; a rename retitles its window.
            if setting:
                self.registry.extras[setting] = cameras.row_view
            self.registry.on_change.append(cameras.setting_changed)
        self.feed_panel = None  # The PC's feed panel (core/feed_panel.py), when the Feed runs here.
        if screens is not None:
            screens.listeners.append(self.dirty.set)  # A screen came or went, or the screens list changed.
            # Settings' Clear the Feed row: its count follows posts and clears, and its Clear empties the Feed.
            from synapse_hud.core.feed import FeedClearPage
            self.registry.live["feed_clear"] = FeedClearPage(lambda: getattr(screens, "feed", None))
            # Settings' Built-in layouts and views (read-only, Duplicate) and Screen layouts (a layout per screen).
            from synapse_hud.core.feed_views import LibraryPage, ScreenLayoutsPage
            self.registry.live["io_shipped_layouts"] = LibraryPage(store, "layouts")
            self.registry.live["io_shipped_views"] = LibraryPage(store, "views")
            self.registry.live["io_screen_layouts"] = ScreenLayoutsPage(store, lambda: screens)
            if getattr(screens, "feed", None) is not None:
                screens.feed.listeners.append(self.dirty.set)
                # The PC's feed panel: opens on a new entry routed to pc, its rows are view values.
                from synapse_hud.core.feed_panel import FeedPanel
                self.feed_panel = FeedPanel(store, self.view, screens.feed, redraw=self.dirty.set)
        if runner is not None:
            # Settings' Services rows: each run service's status, and the runner's check on a row written.
            setting = next((s["id"] for s in store.nodes("setting")
                            if (s["fields"].get("records") or {}).get("kind") == "service"), None)
            if setting:
                self.registry.extras[setting] = runner.row_status
                self.registry.row_checks[setting] = runner.row_check
            runner.listeners.append(self.dirty.set)
            # A service's state changed: the Services tab reads it again now, as the Services panel redraws now.
            runner.listeners.append(lambda: self.sampler.due("synapse.services"))
        # Hiding for full-screen video (video.py): looked at on a thread of its own once run() starts it.
        self.video = video_mod.VideoHide(self.video_config, lambda: bool(self.registry.look().get("video_hide", True)),
                                         self.open_latest, self.detect_video, self.wall, log=self.log)
        self.video_win = self.video_media = None  # user32 and Windows' media sessions, made by run().
        # Per-dock auto-hide (core/autohide.py): the pointer looked at on a thread of its own once run() starts it.
        self.auto = autohide_mod.Tracker()
        self.auto_memo = None  # (store generation, {dock id: its rule or None})
        self.auto_said = {}  # dock id -> why its rule is refused, as last logged
        self.auto_marks = {}  # dock id -> its records' ids and revisions: a change shows a timed dock again
        self.auto_edit = False  # Edit mode at the last view change (on: every auto-hidden dock shows)
        self.voice_panel = None  # The speaking panel (core/voice/panel.py): its texts are view values.
        if voice is not None:  # Settings, Voice: its live rows and plays; the speaking panel opens while speech plays.
            from synapse_hud.core.voice.panel import SpeakingPanel, VoicePage
            VoicePage(store, self.registry, voice)
            self.voice_panel = SpeakingPanel(store, self.view, voice.speech, redraw=self.dirty.set)
            voice.speech.on_change.append(self.dirty.set)  # A try started or ended: its row says so.
            voice.speech.video = self.video.playing  # A route's not_video speech waits over video (the overlay's).
        # Capture modes and kept items (REQ-0046): Settings' Modes and captures and Kept items groups, drawn and changed
        # by their code; the override's standing warning open while the override is on.
        self.modes, self.kept = modes, kept
        if modes is not None:
            from synapse_hud.core.modes import ModesPage
            page = ModesPage(modes, behaviours)
            self.registry.live.update({"modes": page, "captures": page, "override": page})
            modes.listeners.append(self.dirty.set)
            modes.listeners.append(self.sync_override)
            self.sync_override()
        if kept is not None:
            self.registry.live["kept"] = kept
            kept.listeners.append(self.dirty.set)
        if approvals is not None:  # Settings' Approvals group; a mode changed: its row and warnings drawn again.
            self.registry.live["approvals"] = approvals.page
            approvals.listeners.append(self.dirty.set)

    def log(self, line):
        self.log_line(line)

    def _alerts_checked(self, snapshot):
        """After each sampler read: the alert rules against its values; the panel's alerts are read again now when the
        open alerts changed."""
        if self.alerts.check(snapshot):
            self.sampler.due("synapse.alerts")

    # Running.

    def run(self):
        """Make the windows and run pywebview's loop on this (the main) thread until quit()."""
        win32.dpi_aware()
        import webview
        import webview.platforms.edgechromium as ec
        import webview.platforms.winforms as wf

        from . import patch
        self.webview = webview
        patch.apply(wf, ec, {"prepare": self._prepare, "show": self._show, "before_form": lambda: None,
                             "navigation_start": _navigation_start, "script_notify": _script_notify})
        os.environ["WEBVIEW2_DEFAULT_BACKGROUND_COLOR"] = "00000000"
        os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = \
            "--disable-features=ElasticOverscroll,msWindowTabManagerPublic"
        webview.settings["OPEN_EXTERNAL_LINKS_IN_BROWSER"] = False
        self.ask_window = Window(self, ASK_DOCK, ask=True)
        self.ask_window.create(webview)
        self.tip_window = Window(self, TIP_DOCK, tip=True)
        self.tip_window.create(webview)
        self.menu_window = Window(self, MENU_DOCK, menu=True)
        self.menu_window.create(webview)
        self.sampler.start()
        wait = self.scan_programs()  # The program buttons' states before the first draw.
        from .foreground import ForegroundWatch, own_pids
        self.foreground = ForegroundWatch(self.on_front, own_pids(), poll=self.layout_switch.poll,
                                          wait_s=self.layout_switch.wait_s, log=self.log)
        if not self.foreground.start():
            self.log("foreground watch off: no layout follows a program in front")
        threading.Thread(target=self.watch_programs, args=(wait,), name="programs", daemon=True).start()
        if self.hotkeys is not None:
            self.watch_hotkeys()
            if not self.hotkeys.start():
                self.log("hotkeys off: their thread did not start")
        self.video_win, self.video_media = video_mod.Win(), video_mod.MediaSessions()
        threading.Thread(target=self.watch_video, name="video", daemon=True).start()
        threading.Thread(target=self.watch_autohide, name="autohide", daemon=True).start()
        for dock_id in self.wanted():
            self._open(dock_id)
        webview.start(self._loop, gui="edgechromium", private_mode=True, debug=False)

    def quit(self):
        self.stopping.set()
        self.sampler.stop()
        self.programs_now.set()
        if self.foreground is not None:
            self.foreground.stop()
        self.clicks.stop()
        if self.hotkeys is not None:
            self.hotkeys.stop()
        self.dirty.set()
        for window in [*self.windows.values(), self.ask_window, self.tip_window, self.menu_window]:
            if window is not None:
                window.close()

    def _loop(self):
        self.dirty.set()
        while not self.stopping.is_set():
            self.dirty.wait(TICK_S)
            changed, only = self.dirty.take()
            if self.stopping.is_set():
                return
            try:
                if self.watch_display() or self.watch_attention():
                    changed, only = True, None
                if changed:
                    self.sync(only)
                    self.watch_hotkeys()
                self.sync_ask(changed)
                self.watch_clicks()
            except Exception:  # noqa: BLE001 - logged; the next change tries again.
                self.log(traceback.format_exc(limit=5))
            finally:
                self.dirty.handed(self.pages_done())

    def pages_done(self):
        """Whether every wanted dock's page has drawn the last model handed to it."""
        return all((w.drawn or {}).get("seq") == w.seq for w in list(self.windows.values()) if w.want and w.seq)

    # Hotkeys (REQ-0032).

    def watch_hotkeys(self):
        """the owner's keys as the setting has them now go to the hotkey thread, which holds them at once (no restart);
        keys not usable as they stand are held as the defaults, logged once (core/hotkeys.keys_now). A keycap's pause
        ends when its window is no longer shown (shut, or hidden with everything; a shut window is kept, hidden)."""
        if self.hotkeys is None:
            return
        keys, why = hotkeys_mod.keys_now(self.store, self.hotkey_rules)
        if why and why != self.hotkeys_refused:
            self.log(f"hotkeys: the owner's keys are not usable ({why}); the defaults are held")
        self.hotkeys_refused = why
        self.hotkeys.want(keys)
        docks = self.dock_keys()  # The docks' own keys (Synapse_Overlay layout_keys): held while a shown dock names
        if self.holder.paused is None:  # one; one no dock names any more is turned off.
            self.auto.keep_keys(docks)
        self.hotkeys.want_docks(docks)
        owner = self.holder.paused
        if owner is not None and owner not in self.wanted():
            self.hotkeys.pause(owner, False)

    def hotkey_notes(self):
        """{settings group id: the hotkeys' note} for the settings window (another program holds a key, or the overlay
        holds its mutex), or {}."""
        if self.hotkeys is None:
            return {}
        note = self.hotkey_rules.note(self.holder.state())
        setting = self.store.get(self.hotkey_rules.setting)
        return {setting["parent_id"]: note} if note and setting else {}

    def on_hotkey(self, action):
        """A hotkey pressed (on a thread of its own): what the hotkeys record says the action runs, as the owner. Only a
        press made with its modifiers held on a keyboard device gets here (win32.Hotkeys.press): one a program makes up
        never. With
        shows_first, everything hidden is shown first (Synapse_Overlay open_themes, host.py:1593-1604). A dock's own
        key turns the docks it shows on or off (Synapse_Overlay toggle_key)."""
        if action.startswith(hotkeys_mod.DOCK_KEY):
            key = action[len(hotkeys_mod.DOCK_KEY):]
            on = self.auto.toggle(key)
            self.log(f"hotkey {key}: the docks it shows {'on' if on else 'off'}")
            self.dirty.set()
            return
        spec = self.hotkey_rules.by_action.get(action) if self.hotkey_rules else None
        if spec is None:
            return
        try:
            if spec.get("shows_first") and self.view.everything is not None:
                self.view.hide_everything("show")
            run = self.behaviours.run(OWNER, spec.get("presses") or spec["behaviour"])
            self.log(f"hotkey {action}: {run.get('state')} {run.get('error') or ''}".rstrip())
        except Exception as e:  # noqa: BLE001 - logged; the keys keep working.
            self.log(f"hotkey {action}: {type(e).__name__}: {e}")
        self.dirty.set()

    def keys_message(self, window, message):
        """A Settings keycap waits on a key (on) or no longer does (Synapse_Overlay host.py:1293-1298): only a window
        that drew a hotkey row may let go of the keys."""
        if self.hotkeys is None:
            return
        on = message.get("on") is True
        groups = (((window.model or {}).get("settings") or {}).get("groups") or [])
        if on and not any(r.get("kind") == "hotkey" for g in groups for r in g.get("rows") or []):
            self.log(f"{window.node_id}: keys ignored: it draws no hotkey row")
            return
        self.hotkeys.pause(window.node_id, on)

    # The launcher (REQ-0049, docs/reference/overlay-buttons/launcher.md; Synapse_Overlay host.py open_launcher,
    # dismiss_on_blur, dismiss).

    def launcher_page(self, node):
        """The launcher node's commands now, with what each runs (core/launcher.py)."""
        keys = hotkeys_mod.keys_now(self.store, self.hotkey_rules)[0] if self.hotkey_rules is not None else {}
        return launcher_mod.page(self.store, node, self.cameras, keys)

    def watch_launcher(self):
        """After each sync: the launcher's dock opened (its hotkey) or went (Escape, a command run, another app, its
        hotkey again). Opened, the window in front is remembered and the launcher takes the keyboard once its window
        shows (launcher_take, also from fit); gone, the keyboard goes back to that window (launcher_shut)."""
        docks = self._holding("launcher")
        now = next((d for d in sorted(docks) if self.view.is_open(d)), None)
        with self.lock:
            was, self.launcher_on = self.launcher_on, now
        if was is not None and was != now:
            self.launcher_shut(was)
        if now is not None and now != was:
            front = win32.foreground()
            with self.lock:
                self.launcher_prev = front if front and front not in self.hwnds() else 0
                self.launcher_due, self.launcher_took = True, False
        window = self.windows.get(now) if now is not None else None
        if self.launcher_due and window is not None and window.visible and window.want and window.leaving is None:
            self.launcher_take(window)

    def launcher_take(self, window):
        """The launcher's window takes the foreground (it may: the hotkey press was the owner's input to this process, as
        Synapse_Overlay's open_launcher) and its search field the keyboard; refused, it waits for a click."""
        with self.lock:
            if not self.launcher_due:
                return
            self.launcher_due = False
            prev = self.launcher_prev
        with window.lock:
            window.hover, window.prev = True, prev
            window.blur_seq += 1
        win32.set_ex(window.hwnd, remove=win32.WS_EX_NOACTIVATE)
        took = bool(win32.give_foreground(window.hwnd))
        with self.lock:
            self.launcher_took = took
        if took:
            window.focus_page()
        window.jobs.put(("js", "window.synapseHud && window.synapseHud.launcherOpen && "
                               "window.synapseHud.launcherOpen()"))
        self.log(f"{window.node_id}: opened; " + ("it has the keyboard" if took
                                                    else "the launcher could not take the foreground"))

    def launcher_shut(self, dock_id):
        """The launcher went: its window can no longer take focus, and the window that was in front gets the
        foreground back if one of the HUD's windows still has it (Synapse_Overlay give_back)."""
        with self.lock:
            prev, took = self.launcher_prev, self.launcher_took
            self.launcher_prev, self.launcher_due, self.launcher_took = 0, False, False
        for n in self.store.nodes("launcher"):  # A refusal is said while open only: it opens next with none.
            if n["parent_id"] == dock_id:
                self.notices.pop(n["id"], None)
        window = self.windows.get(dock_id)
        if window is None or not window.hwnd:
            return
        with window.lock:
            window.over = window.hover = window.focused = False
            window.blur_seq += 1
            window.prev = 0
        win32.set_ex(window.hwnd, add=win32.WS_EX_NOACTIVATE)
        gave = bool(took and prev and win32.foreground() in self.hwnds() and win32.give_foreground(prev))
        self.log(f"{dock_id}: put away; foreground given back {gave}")

    def launcher_message(self, window, message):
        """The launcher's page: Escape (dismiss) puts it away; its window lost the keyboard (blur) puts it away only if
        it had taken the foreground and another app has it now, as WebView2 moves focus inside its own windows too
        (Synapse_Overlay dismiss_on_blur). Putting it away acts for no one, so any key counts."""
        node = self._own_node(window, message.get("node"))
        if node is None or node["kind"] != "launcher":
            self.log(f"{window.node_id}: launcher message ignored: it draws no launcher")
            return
        dock_id, act = node["parent_id"], message.get("act")
        if act == "dismiss":
            self.view.close(dock_id)
        elif act == "blur":
            front = win32.foreground()
            with self.lock:
                took = self.launcher_took and self.launcher_on == dock_id
            if took and front and front not in self.hwnds():
                self.view.close(dock_id)

    def real_enter(self, window, node):
        """Whether the launcher page's Enter is the owner's own key: its window has the keyboard (it is in front) and an
        Enter key went down on a keyboard device just before (the launcher record's enter.fresh_s) while it was in
        front, not used by an earlier Enter (win32.Hotkeys.take_enter, which keeps nothing of any other key): one
        pressed in another app before the launcher opened never counts. A program's made-up Enter comes with no device,
        so it never counts, nor does a page message with no key behind it. Its raw input may be read just after the
        page's message, so this waits up to enter.catch_up_s for it. The second exception to keys acting as nobody
        (the owner, 19 November 2026: Enter runs every launcher entry, as Synapse_Overlay's; the first is Rename)."""
        hotkeys = self.hotkeys
        if hotkeys is None or not window.hwnd or win32.foreground() != window.hwnd:
            return False
        timing = node["fields"]["enter"]  # kind.launcher: from the launcher's record.
        end = time.monotonic() + float(timing["catch_up_s"])
        while not hotkeys.take_enter(float(timing["fresh_s"]), window.hwnd):
            if time.monotonic() >= end:
                return False
            time.sleep(0.01)
        return True

    def launcher_act(self, window, node, message, by_key=False):
        """Run a launcher entry: the owner's click on it (by_owner, checked before this), or his Enter in the search field
        (by_key, real_enter checked before this). The entry must be one the page drew and still listed now, with the
        launcher open; Enter runs an entry whose by_key allows it (every shipped one, the owner, 19 November 2026). Run,
        the launcher is put away; refused, it stays, saying why at its top until the next run there."""
        words = node["fields"]["words"]
        entry_id = message.get("entry")
        if not self.view.is_open(node["parent_id"]):  # Put away already (a double click, Enter held): nothing runs,
            self.log(f"{window.node_id}: {str(entry_id)[:80]!r} ignored: the launcher is put away")  # as the overlay's
            return  # click on a part no longer drawn.
        drawn = (((window.model or {}).get("view") or {}).get("values") or {}).get(node["id"])
        entry = launcher_mod.find(self.launcher_page(node), entry_id)
        reason, run = None, None
        if entry is None or launcher_mod.find(drawn, entry_id) is None:
            reason = words["gone"]
        elif by_key and not entry["run"]["by_key"]:
            reason = fill(words["click_only"], label=entry["label"])
        elif entry["run"].get("needs_shown") and entry["run"]["needs_shown"]["dock"] not in self.wanted():
            reason = entry["run"]["needs_shown"]["reason"]
        else:
            run = self._launch(entry["run"])
            if run.get("state") == "failed":
                reason = run.get("error") or ""
        how = "Enter" if by_key else "click"
        if reason is not None:
            self.refusals += 1
            self.notices[node["id"]] = fill(words["refused"], reason=reason)
            self.log(f"{window.node_id}: {how} on {str(entry_id)[:80]!r}: refused: {reason}")
        else:
            self.notices.pop(node["id"], None)
            self.log(f"{window.node_id}: {how} on {entry_id}: {run.get('state')}")
            self.view.close(node["parent_id"])
        self.dirty.set()

    def _launch(self, run):
        """What a launcher entry runs, as the owner: a button pressed as his click on it does (the bell goes home as his
        press on it sends it), or a behaviour given the entry's choice."""
        if run.get("presses"):
            bells = self._bell_buttons() if self.attention is not None else {}
            if run["presses"] in bells:
                self.attention.bell_pressed(not self.view.is_open(bells[run["presses"]]))
            out = self.behaviours.run(OWNER, run["presses"])
        else:
            out = self.behaviours.run(OWNER, run["behaviour"], choice=run.get("choice"))
            result = (out.get("result") or {}) if out.get("state") == "done" else {}
            runs = result.get("runs")
            if isinstance(runs, dict) and runs.get("run_id") and self.store.get(runs.get("entry") or ""):
                ran = self.behaviours.runs.get(runs["run_id"]) or {"run_id": runs["run_id"], "state": runs["state"]}
                self.menu_ran(result["dock"], self.store.get(runs["entry"])["fields"], ran)  # A new dock filling.
        self.programs_now.set()
        return out

    def watch_display(self):
        """The display changed while the HUD runs (a resolution or scaling change, a monitor plugged in or out, or a
        dock's window now on a monitor of another scale): every dock is drawn again at its window's scale and placed
        again for it, at once, as a fresh start would. Synapse_Overlay's service does the same: it reads its monitors
        every tick and on a change draws everything again for each monitor's new work area and DPI (main.py run
        loop, Hub.monitors_changed). Windows sends nothing the page sees: its scale is pinned (pin_scale). Windows'
        text size is looked at too: on a change every dock's text is drawn again at it (drawing's {text} sizes), as
        the overlay's pages follow it, while each page stays at its window's scale. Returns whether anything changed."""
        text, self.text_scale = self.text_scale, win32.text_scale()
        if text != self.text_scale:
            self.log(f"Windows' text size changed: {text}% -> {self.text_scale}%; every dock's text drawn again")
        monitors = win32.monitors()
        moved, self.monitors_seen = self.monitors_seen is not None and monitors != self.monitors_seen, monitors
        changed = []
        for window in [*list(self.windows.values()), self.ask_window]:
            if window is None or not window.hwnd:
                continue
            scale = win32.scale(window.hwnd)
            if window.scale_seen is not None and (moved or scale != window.scale_seen):
                window.rescale(scale)
                changed.append(f"{window.node_id} {window.scale_seen} -> {scale}")
            window.scale_seen = scale
        if changed:
            self.log(f"display changed{' (monitors)' if moved else ''}; drawn again at the window's scale: "
                     + ", ".join(changed))
        return bool(changed) or text != self.text_scale

    def video_config(self):
        return self.store.get(video_mod.CONFIG)["fields"]

    def detect_video(self, desktop):
        """The video monitors now (video.video_monitors): the HUD's own windows are this process's and the WebView2
        processes it started (foreground.own_pids, as the foreground watch leaves out)."""
        own = self.foreground.own if self.foreground is not None else (lambda: {os.getpid()})
        return video_mod.video_monitors(lambda: video_mod.full_screen_monitor(self.video_win, own, desktop),
                                        self.video_media)

    def open_latest(self):
        """created_at of the newest open attention item, or None."""
        if self.attention is None:
            return None
        return max((n["fields"]["created_at"] for n in self.attention.open_items()), default=None)

    def watch_video(self):
        """Until quit: VideoHide looked at every config.video_hide tick_s (Synapse_Overlay's hub tick), off the drawing
        thread so a slow media read never holds up a draw; a change draws every dock again (what shows, and the bell
        alone or whole)."""
        while not self.stopping.is_set():
            wait = 1.0
            try:
                wait = float(self.video_config()["tick_s"])
                if self.video.tick():
                    self.dirty.set()
            except Exception:  # noqa: BLE001 - logged; the next look tries again.
                self.log(f"video: {traceback.format_exc(limit=3)}")
            self.stopping.wait(wait)

    # Per-dock auto-hide (core/autohide.py; docs/reference/overlay-buttons/auto-hide.md).

    def auto_rules(self):
        """{dock id: its rule, or None while it is refused}, read again only after the store changed. A refused rule is
        said once in the log (Synapse_Overlay: a layout failing its checks is said and not used)."""
        generation = self.store.generation
        memo = self.auto_memo
        if memo is not None and memo[0] == generation:
            return memo[1]
        cfg = autohide_mod.config(self.store)
        rules, refused = autohide_mod.rules(self.store, cfg, self.hotkey_rules, typed=self.registry.typed)
        for dock_id, why in refused.items():
            if self.auto_said.get(dock_id) != why:
                self.log(autohide_mod.fill(cfg["words"]["not_used"], dock=dock_id, reason=why))
        self.auto_said, self.auto_memo = refused, (generation, rules)
        return rules

    def auto_why(self, dock_id):
        """Why the dock's own rule hides it now ("hover", "timer", "hotkey", "under_pointer"), or None."""
        return self.auto.reason(dock_id, self.auto_rules().get(dock_id), self.clock(), self.view.edit)

    def auto_fill(self, dock_id, why):
        """What a reason's words fill in for the scene: the dock's time (timer) or its key (hotkey)."""
        rule = self.auto_rules().get(dock_id) or {}
        if why == "timer":
            return {"s": rule.get("auto_hide_s")}
        if why == "hotkey":
            return {"key": rule.get("hotkey")}
        return {}

    def dock_keys(self):
        """The docks' own keys to hold: each key a dock shown on its hotkey names, unless the owner closed it."""
        out = set()
        for dock_id, rule in self.auto_rules().items():
            if rule and rule["show"] == autohide_mod.HOTKEY and rule["hotkey"]:
                try:
                    if self.why_not(dock_id) != "held_hidden":
                        out.add(rule["hotkey"])
                except (NotFound, StoreError):
                    continue
        return out

    def watch_autohide(self):
        """Until quit: the pointer looked at every config.auto_hide tick_s (Synapse_Overlay autohide_loop); a dock
        that hides or shows draws every dock again."""
        while not self.stopping.is_set():
            wait = 0.25
            try:
                cfg = autohide_mod.config(self.store)
                if cfg is not None:
                    wait = float(cfg["tick_s"])
                    if self.autohide_tick(cfg):
                        self.dirty.set()
            except Exception:  # noqa: BLE001 - logged; the next look tries again.
                self.log(f"auto-hide: {traceback.format_exc(limit=3)}")
            self.stopping.wait(wait)

    def autohide_tick(self, cfg=None, pointer=None):
        """One look at the pointer against every auto-hiding dock's place (where its window was last placed: device
        px, as the cursor); a field focused in it counts as the pointer over it. Returns the docks that changed."""
        cfg = cfg or autohide_mod.config(self.store)
        if cfg is None:
            return []
        with self.lock:
            windows = dict(self.windows)
        docks = {}
        for dock_id, rule in self.auto_rules().items():  # Not a closed one (Synapse_Overlay: drawn, not closed).
            if autohide_mod.tracked(rule) and not rule["closed"] and not (
                    rule["show"] == "opened" and not self.view.is_open(dock_id)):
                w = windows.get(dock_id)
                docks[dock_id] = (rule, list(w.dock) if w is not None and w.dock else None,
                                  bool(w is not None and w.focused))
        if docks and pointer is None:
            pointer = win32.cursor()
        return self.auto.tick(self.clock(), pointer, docks, self.view.edit, cfg["hover_hide_s"])

    def auto_changes(self):
        """A timed dock whose records changed shows again for its time (Synapse_Overlay drawn(): a redraw shows an
        auto-hidden part again)."""
        if self.auto_marks.get(None) == self.store.generation:
            return  # Nothing written since the last look.
        now, rules = self.clock(), self.auto_rules()
        self.auto_marks[None] = self.store.generation
        for dock_id in [d for d in self.auto_marks if d is not None and not (rules.get(d) or {}).get("auto_hide_s")]:
            self.auto_marks.pop(dock_id)
        for dock_id, rule in rules.items():
            if not rule or not rule["auto_hide_s"]:
                continue
            try:
                mark = tuple((n["id"], n["revision"]) for n in self.tree.subtree(dock_id))
            except (NotFound, StoreError):
                continue
            if dock_id in self.auto_marks and self.auto_marks[dock_id] != mark:
                self.auto.seen(dock_id, rule, now)
            self.auto_marks[dock_id] = mark

    def auto_measure(self):
        """The docks shown on hover not placed yet: drawn once, never shown, so the pointer has a place to come to."""
        out = []
        for dock_id, rule in self.auto_rules().items():
            if rule and rule["show"] == autohide_mod.HOVER:
                window = self.windows.get(dock_id)
                if (window is None or not window.dock) and self.why_not(dock_id) == "hover":
                    out.append(dock_id)
        return out

    def watch_programs(self, wait):
        """Until quit: each program button's state looked at again every `program.scan_s` (Synapse_Overlay's docks
        scan, SCAN_S), and at once after the owner's press or menu entry ran something, so a program he starts shows
        open as it starts (the overlay marks it open on start); on its own thread so reading the processes never holds
        up drawing."""
        while not self.stopping.is_set():
            self.programs_now.wait(wait)
            self.programs_now.clear()
            # A drawing asked for (the press's own) is made and drawn by the pages first, so this look never holds it
            # up: at most a loop tick, so a HUD that keeps drawing still looks.
            self.dirty.idle.wait(TICK_S)
            if self.stopping.is_set():
                return
            wait = self.scan_programs()

    def scan_programs(self):
        """Each program button's state now (Behaviours.states: open while its program has a window the owner sees,
        however it was started, else idle); the docks are drawn again when one changed. Returns how long until the
        next look: the shortest `program.scan_s` among the buttons, else the behaviour kind's default."""
        buttons = []
        for n in self.store.nodes("button"):  # In the owner's docks; a template's are in no dock.
            top = self.tree.path(n["id"])[0]
            if top["parent_id"] is None and top["kind"] == "dock":
                buttons.append(n["id"])
        with self.lock:
            said = self.program_said
        try:
            states = self.behaviours.states(buttons)
        except Exception:  # noqa: BLE001 - logged; the next look tries again.
            self.log(f"program states: {traceback.format_exc(limit=4)}")
            states = self.program_states
        self.program_states_now(states, said)
        waits = [(self.settings(b).get("program") or {}).get("scan_s") for b in states]
        default = self.store.kinds.by_name["behaviour"]["fields"]["default_settings"]["program"]["scan_s"]
        return min([w for w in waits if isinstance(w, (int, float))] or [default])

    def program_states_now(self, states=None, said=None, change=None):
        """The program buttons' states are now states (a whole look), or as they were with change ({button: state}, a
        run's report) for buttons already known: the docks are drawn again when one changed, and a program that started
        or ended switches its layout (layout_for). said: program_said when a look at the processes began; a run said a
        state since, so that older look is dropped and the look the run asked for (programs_now) decides."""
        with self.lock:
            if said is not None and said != self.program_said:
                return
            before = self.program_states
            if change is not None:
                change = {b: s for b, s in change.items() if b in before}
                self.program_said += bool(change)
                states = {**before, **change}
            changed, self.program_states = states != before, states
        if changed:
            moved = [b for b, st in states.items() if st != before.get(b)]
            if before:  # Not the first look, at start.
                self.note_cause(self.clock(), "the program scan found " + ", ".join(f"{b} {states[b]}" for b in moved),
                                done=True)
            # Only the docks holding a button whose state changed are drawn again (a dock draws only its own buttons'
            # states), as Synapse_Overlay changes only that key (docks.py:932): the others are not rebuilt first.
            docks = set()
            for button in {*states, *before}:
                if states.get(button) != before.get(button):
                    try:
                        docks.add(self.tree.path(button)[0]["id"])
                    except (NotFound, StoreError):
                        docks = None  # Gone meanwhile: everything is drawn again.
                        break
            self.dirty.set(docks)
            for button, state in states.items():  # A program started or ended: its layout, as layout_for says.
                was = before.get(button)
                if was is not None and (was == "open") != (state == "open"):
                    try:
                        self.layout_switch.program(button, state == "open")
                    except Exception:  # noqa: BLE001 - logged; the scan goes on.
                        self.log(f"layout for {button}: {traceback.format_exc(limit=3)}")

    def program_run(self, owner, event):
        """A run's report (Behaviours' events, on the thread that reported it): a program a button started began
        (running, with its pid) or ended (with its exit code: program.start's watch reports it as the process it waits
        on exits). That button shows it now, as Synapse_Overlay marks its key the moment the program starts and the
        moment proc.wait() returns (docks.py:900, 906-910), not at the next program.scan_s look; a look at the processes
        follows at once (another copy with a window shows it open again, as the overlay's next scan does)."""
        state = event.get("state")
        started, ended = state == "running" and "pid" in event, state in TERMINAL and "exit_code" in event
        if event.get("type") != "run" or not (started or ended):
            return  # Only a button whose capability says a state is in program_states, so only its runs change one.
        self.program_states_now(change={event.get("element"): "open" if started else "idle"})
        self.programs_now.set()

    def on_front(self, pid, exe):
        """A program's window came to the front (the foreground watch's thread): the program button whose program it
        is, among those with a layout_for, is told to the layout switch (none: the fallback may apply)."""
        buttons = []
        for n in self.store.nodes("button"):
            top = self.tree.path(n["id"])[0]
            if top["parent_id"] is None and top["kind"] == "dock" and \
                    (self.settings(n["id"]).get(layouts.FOR) or {}).get("when") in ("start", "front"):
                buttons.append(n["id"])
        self.layout_switch.front(self.behaviours.owner(buttons, pid) if buttons else None)

    def watch_clicks(self):
        """Raw mouse input is watched while any HUD window shows, and only then."""
        if any(w.visible for w in [*list(self.windows.values()), self.ask_window] if w is not None):
            on = self.clicks.start()
            if on != self.clicks_on:
                self.log("raw mouse input on" if on else "raw mouse input is off, so no click on the HUD counts")
            self.clicks_on = on
        elif self.clicks_on is not None:
            self.clicks.stop()
            self.clicks_on = None

    @staticmethod
    def _at(message):
        at = (message.get("x"), message.get("y"))
        ok = message.get("pointer") is True and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in at)
        return at if ok else None

    def bind_press(self, window, message, late=False):
        """The page's mouse-down (any button; only the primary one binds): the click before it is over, so the press
        bound to that is dropped, and the owner's real press that Windows sent to this window where the page got the
        mouse-down (real_press) is bound to this one and used up, so no other page message can ever count it. A
        press seen before a primary mouse-down that bound none (late, a key, a script, not his) is never bound to a
        later one either: the next must come after it (window.mark)."""
        window.press = None
        if message.get("button") != 0:
            return
        at = None if late else self._at(message)
        got = []
        if at is not None:
            rect, scale, root = win32.rect(window.hwnd), win32.scale(window.hwnd), win32.root(window.hwnd)
            mark = window.mark
            got = self.clicks.take(lambda events: real_press(events, rect, root, self.clock(), at, scale, mark),
                                   CATCH_UP_S)
        window.press = got[0] if got else None
        window.mark = got[0][7] if got else self.clicks.ticks()

    def note_cause(self, at, what, done=False):
        """the owner's click (timed from his raw press) or a program scan's change at `at` (the host clock): each dock
        drawn again for it logs how long that took (Window.press_drawn), so speed can be read on the owner's PC. It is the
        cause of the models handed while what it runs runs and in the first sync after (done_cause), never later."""
        with self.lock:
            self.causes += 1
            self.cause, self.cause_open = (self.causes, at, what), not done

    def done_cause(self):
        with self.lock:
            self.cause_open = False

    def by_owner(self, window, message, armed_at=float("-inf"), press=False):
        """Whether the page's message came from the owner's own mouse click on this window: the real press bound to its
        mouse-down (bind_press), pressed no earlier than armed_at, and the real release right after it where the page
        got the click (real_release); press: the press alone, with no release yet (a drag starting). Only then does
        it act as the owner. Injected input (another program's SendInput or mouse_event, voice control, eye trackers)
        and keys (watching the keyboard would see every key he types) act as nobody. The press and release are used
        up, so they never count for a second message. Two exceptions, both the owner, 19 November 2026: Rename alone
        commits on Enter, Tab or blur, and only in the Rename field his own click here opened (open_field,
        key_commit); and Enter in the launcher's search runs its highlighted entry, only his own Enter key while the
        launcher has the keyboard (real_enter, launcher_act)."""
        at, bound, window.press = self._at(message), window.press, None
        if at is None or bound is None or armed_at is None or bound[2] < armed_at:
            return False
        if press:
            return not any(e[0] > bound[0] and e[1] == "up" for e in self.clicks.seen())
        rect, scale = win32.rect(window.hwnd), win32.scale(window.hwnd)
        began, there = self.clock(), real_release(self.clicks.seen(), bound[0], rect, self.clock(), at, scale)
        got = bool(self.clicks.take(lambda events: real_release(events, bound[0], rect, self.clock(), at, scale),
                                    CATCH_UP_S))
        if not there:  # Its raw input came after the page's message, so the click waited for it (CATCH_UP_S).
            self.log(f"{window.node_id}: the click waited {round((self.clock() - began) * 1000)} ms for its raw input"
                     + ("" if got else ", and none came"))
        return got

    def _prepare(self, browser):
        window = self.by_title.get(browser.pywebview_window.title)
        import webview.platforms.winforms as wf
        browser.CreateControl()
        browser.BackColor = wf.Color.Black  # DWM reads black as see-through under the page.
        if window is not None:
            window.prepared(browser)
        browser.pywebview_window.events.shown.set()

    def _show(self, browser):  # pywebview's own show calls: never activate.
        win32.show(browser.Handle.ToInt64())

    # What is shown.

    def wanted(self):
        keeps = self._overlay_off()
        return [dock["id"] for dock in drawing.shown_docks(self.store) if self.why_not(dock["id"], keeps) is None]

    def why_not(self, dock_id, keeps=None):
        """None while the dock is wanted, else why not (Synapse_Overlay host.py hidden_why's codes, worded for
        scene_snapshot by config.scene_capture's hidden_why). keeps: _overlay_off()."""
        values = self.tree.settings(dock_id)["values"]
        show = values.get("show") or {}
        if show.get("when") == "opened" and not self.view.is_open(dock_id):
            return "opened"  # The settings window: only while its button has it open (Synapse_Overlay cog.open).
        if keeps is not None and dock_id not in keeps:
            return "overlay_off"  # Overlay on is off: everything but the control dock and Settings (layout.KEEP_ON).
        if show.get("over_everything") and show.get("when") == "opened":
            return None  # The launcher: open, it shows whatever Hide everything says (Synapse_Overlay hidden_why).
        if show.get("held_hidden") and not (show.get("with_attention") and self.needs()):
            return "held_hidden"
        rule = self.auto_rules().get(dock_id)  # Shown only when needed (Synapse_Overlay's show needed: held).
        if rule and rule["show"] == autohide_mod.NEEDS and not self.needs():
            return "held_hidden"
        if show.get("with_attention") and self.bell_timer_hides(dock_id):
            return "bell_timer"  # The bell's timers (bell_hide_after, bell_back_every): Synapse_Overlay "bell_timer".
        if self.video_hides(dock_id, values):
            return "video"  # Full-screen video on its monitor: Synapse_Overlay host "video".
        if not self.view.shown(dock_id):
            return "hidden"
        if self.view.hidden_by_everything(dock_id, bool(values.get("keep_above")), self._ids):
            return "everything"
        why = self.auto_why(dock_id)
        if why:
            return why  # Its own rule: auto-hide, hover, its hotkey, under the pointer (Synapse_Overlay hidden_why).
        if not (self.view.edit or self._draws_something(dock_id)):
            return "empty"
        return None

    # The bell and the attention panel (core/attention.py; docs/reference/overlay-buttons/bell.md).

    def needs(self):
        """Whether an open attention item needs the owner: the bell's dock then shows even while closed (attention.shown)."""
        return bool(self.attention and self.attention.needs())

    def bell_timer_hides(self, dock_id):
        """The bell's timers hide its dock now: never while everything is hidden (it is the way back) and never while
        an attention panel it opens is open."""
        if self.attention is None or self.view.everything is not None:
            return False
        if any(self.view.is_open(p) for p in self._attention_panels()):
            return False
        return self.attention.timers_off(self.wall())

    def video_hides(self, dock_id, values):
        """Full-screen video plays on the dock's monitor (its centre, where it was last placed, else its placement's
        area), unless it is kept above (an ask or a standing warning), or it is the bell's dock or an attention panel
        while a notification from the video is open (Synapse_Overlay host.py hidden_why "video")."""
        video, back = self.video.state
        if not video or values.get("keep_above"):
            return False
        if back and ((values.get("show") or {}).get("with_attention") or dock_id in self._attention_panels()):
            return False
        window = self.windows.get(dock_id)
        rect = window.dock if window is not None and window.dock else \
            place.area(values.get("placement") or {}, win32.monitors())
        return video_mod.covers(video, rect)

    def bell_alone(self, dock_id):
        """The bell's dock is back over video for a notification: the bell alone, without Hide everything or Mute
        (Synapse_Overlay attention._bell alone)."""
        try:
            return self.video.state[1] and bool((self.settings(dock_id).get("show") or {}).get("with_attention"))
        except (NotFound, StoreError):
            return False

    def _attention_panels(self):
        """The docks that hold an attention list (the attention panel)."""
        out = []
        for n in self.store.nodes("attention_list"):
            try:
                out.append(self.tree.path(n["id"])[0]["id"])
            except (NotFound, StoreError):
                continue
        return out

    def _bell_buttons(self):
        """{button id: panel dock id}: each button whose behaviour opens a dock holding an attention list (the bell);
        its state, count and ring are the items'."""
        panels, out = set(self._attention_panels()), {}
        for n in self.store.nodes("button"):
            ref = n["fields"].get("behaviour")
            b = self.store.get(ref) if ref else None
            if b and b["kind"] == "behaviour" and b["fields"].get("capability") == "open" \
                    and (b["fields"].get("inputs") or {}).get("target") in panels:
                out[n["id"]] = b["fields"]["inputs"]["target"]
        return out

    def reduced_motion(self):
        """Reduce motion as the look setting says (Synapse_Overlay panel.html reduced): always, or Windows' animation
        effects off while it follows Windows."""
        reduce = self.registry.look().get("motion_reduce")
        return reduce == "always" or (reduce == "follow_windows" and not win32.animations_on())

    def update_bell(self):
        """What the bell shows (Synapse_Overlay attention._bell): the open count; ringing while bell_animation is on
        and an urgent item is open, or a needs_you one outside quiet hours, unless motion is reduced; a chime once for
        each needs_you or urgent item it has not counted before, while bell_sound is on and outside quiet hours. At
        start the items already open count as counted, so the next new one chimes."""
        if self.attention is None:
            return None
        now, look = self.wall(), self.registry.look()
        b = self.attention.bell(now)
        ring = bool(look.get("bell_animation")) and (b["urgent"] or (b["needs_you"] and not b["quiet"])) \
            and not self.reduced_motion()
        old = self.bell or {"n": 0, "at": None}
        n, at = old["n"], old["at"]
        if self.chimed is not None and (b["loud"] - self.chimed) and look.get("bell_sound") and not b["quiet"]:
            n, at = n + 1, self.clock()
        self.chimed = set(b["loud"])
        state = "ringing" if ring else "open" if b["count"] else "clear"
        self.bell = {"count": b["count"], "state": state, "n": n, "at": at}
        return self.bell

    def bell_moved(self, dock_id, settings):
        """The bell's dock's placement at the place an agent's attention_show gave it, or None (at home)."""
        if self.attention is None or not (settings.get("show") or {}).get("with_attention"):
            return None
        at = self.attention.bell_at()
        if at is None:
            return None
        own = (settings.get("placement") or {}).get("monitor")
        return bell_placement(at[0], settings.get("grid") or {}, at[1] or own)

    def watch_attention(self):
        """Each tick: the items swept (expiry, closing FYIs) at most once a second, and a redraw when what the bell or
        its dock shows changes with the time (quiet hours starting or ending, a bell timer, ringing) or an agent's call
        moves the bell or sends it home (its dock placed again)."""
        if self.attention is None:
            return False
        now = self.clock()
        if now - self.swept >= 1:
            self.swept = now
            try:
                self.attention.sweep()
            except Exception:  # noqa: BLE001 - logged; the next tick sweeps again.
                self.log(f"attention sweep: {traceback.format_exc(limit=3)}")
        wall = self.wall()
        b = self.attention.bell(wall)
        call = self.attention.call_key()
        key = (b["quiet"], self.attention.timers_off(wall), self.reduced_motion(), call)
        moved = self.attn_key is not None and call != self.attn_key[-1]
        changed, self.attn_key = key != self.attn_key, key
        if moved:
            for window in list(self.windows.values()):
                try:
                    bell = (self.settings(window.node_id).get("show") or {}).get("with_attention")
                except (NotFound, StoreError):
                    continue
                if bell and window.want and window.drawn and window.hwnd:
                    self.fit(window, window.drawn)
        return changed

    def attention_values(self, node):
        """What the attention list draws (view values): the list grouped by thread or sender, or the item chosen in
        full with its answers, and the notice of the owner's last click there that could not be taken."""
        ui = self.attn_ui.setdefault(node["id"], {"selected": None, "notice": None})
        w, at = node["fields"]["words"], self.attention
        words, limits = at.words(), at.limits()
        tones = (self.store.get("style.attention_list") or {}).get("fields", {}).get("options", {}).get("tones") or {}
        items = {n["id"][len("attention."):]: n for n in at.open_items()}
        chosen = items.get(ui["selected"])
        if ui["selected"] is not None and chosen is None:
            ui["selected"] = None  # Closed since (withdrawn, expired): the list again.
        out = {"notice": ui["notice"], "count": len(items)}

        def poster(n):
            return n["owner"].partition(":")[2] or n["owner"]

        def meta(n):
            f = n["fields"]
            until = time.strftime(w["until"], time.localtime(f["expires_at"]))
            return fill(w["meta"], urgency=words["urgency"][f["urgency"]], kind=f["kind"], poster=poster(n),
                        until=until)

        if chosen is not None:
            f = chosen["fields"]
            item = {"id": ui["selected"], "kind": f["kind"], "title": f["title"], "meta": meta(chosen),
                    "body": f.get("body") or "", "tone": tones.get(f["urgency"], "plain")}
            reply = f.get("reply") or {}
            if f["kind"] != "notify":
                item["where"] = (fill(w["where_thread"], title=reply["title"]) if reply.get("title")
                                 else fill(w["where_self"], poster=poster(chosen)))
            media = []
            if f.get("media_gone"):
                item["media_gone"] = w["media_gone"]
            for i, m in enumerate(at.media(chosen)):
                if m["type"] == "text/html":  # Its own page on the tool server (attention_pages.py), framed sandboxed.
                    src = at.mock_src(ui["selected"], i)
                    if src:
                        media.append({"type": "mock", "src": src, "label": w["mock"]})
                else:
                    media.append({"type": "image", "src": f"data:{m['type']};base64,"
                                                          + base64.b64encode(m["data"]).decode("ascii")})
            item["media"] = media
            if f["kind"] == "notify":
                item["acts"] = [{"act": "dismiss", "n": 0, "label": w["dismiss"]}]
            else:
                decide = f["kind"] == "review"
                choices = words["decide"] if decide else f.get("choices") or []
                item["acts"] = [{"act": "answer", "n": i, "label": c} for i, c in enumerate(choices)]
                if decide or f.get("allow_text"):
                    item["comment"] = {"label": w["comment_needed"] if decide else w["comment_optional"],
                                       "max": limits["text_answer_max"]}
            out.update(mode="detail", item=item, back=w["back"])
            return out
        ordered = panel_order(list(items.values()))
        shown = ordered[:limits["panel_items_max"]]
        groups = {}
        for n in shown:
            reply = n["fields"].get("reply") or {}
            label = fill(w["thread"], title=reply["title"]) if reply.get("title") else fill(w["from"], poster=poster(n))
            groups.setdefault(label, []).append({
                "id": n["id"][len("attention."):], "title": n["fields"]["title"], "meta": meta(n),
                "chip": words["urgency"][n["fields"]["urgency"]], "tone": tones.get(n["fields"]["urgency"], "plain"),
                "tip": fill(w["show"], title=n["fields"]["title"][:80])})
        out.update(mode="list", sub=fill(w["sub_some"], n=len(items)) if items else w["sub_none"],
                   groups=[{"label": k, "rows": v} for k, v in groups.items()],
                   empty=None if items else w["empty"],
                   more=fill(w["more"], n=len(ordered) - len(shown)) if len(ordered) > len(shown) else None)
        return out

    def attention_act(self, window, node, message):
        """the owner's click in the attention panel (after by_owner found his real click): show an item, back to the
        list, answer one of the item's answers or dismiss a notify. The item and answer must be the ones the page drew
        there; an item no longer open says so at the top (Synapse_Overlay attention.click)."""
        ui = self.attn_ui.setdefault(node["id"], {"selected": None, "notice": None})
        words = node["fields"]["words"]
        drawn = (((window.model or {}).get("view") or {}).get("values") or {}).get(node["id"]) or {}
        act, item_id = message.get("act"), message.get("item")
        if act == "back" and drawn.get("mode") == "detail":
            ui.update(selected=None, notice=None)
        elif act == "show" and drawn.get("mode") == "list" and any(
                r["id"] == item_id for g in drawn.get("groups") or [] for r in g["rows"]):
            if self.attention.item(item_id) is None or self.attention.item(item_id)["fields"]["status"] != "open":
                ui.update(selected=None, notice=words["gone"])
            else:
                ui.update(selected=item_id, notice=None)
        elif act in ("answer", "dismiss") and drawn.get("mode") == "detail" and (drawn.get("item") or {}).get("id") \
                == item_id:
            n, label = message.get("n"), message.get("label")
            offered = next((a for a in drawn["item"].get("acts") or [] if a["act"] == act and a["n"] == n), None)
            if offered is None or offered["label"] != label:
                self.log(f"{window.node_id}: {act} {item_id}: not an answer the page drew; ignored")
                return
            comment = message.get("comment") if isinstance(message.get("comment"), str) else ""
            outcome, said = (self.attention.dismiss(item_id) if act == "dismiss"
                             else self.attention.answer(item_id, n, comment))
            if outcome == "answered":
                ui.update(selected=None, notice=None)
            elif outcome == "gone":
                ui.update(selected=None, notice=words["gone"])
            else:
                ui.update(notice=said)
            self.log(f"{window.node_id}: {act} {item_id}: {outcome} {said or ''}".rstrip())
        else:
            self.log(f"{window.node_id}: {act} {str(item_id)[:20]}: not on the panel as drawn; ignored")
            return
        self.dirty.set()

    def attention_seen(self, window, drawn):
        """The panel showed its items (its page drew this model and the window shows it): each is seen from now."""
        if self.attention is None or not window.visible or drawn.get("seq") != window.seq:
            return
        for value in (((window.model or {}).get("view") or {}).get("values") or {}).values():
            if not isinstance(value, dict) or value.get("mode") not in ("list", "detail"):
                continue
            if value["mode"] == "detail":
                ids = [value["item"]["id"]]
            else:
                ids = [r["id"] for g in value.get("groups") or [] for r in g["rows"]]
            self.attention.mark_seen(ids)

    def _overlay_off(self):
        """The docks that stay while the look setting overlay_on is off (its registry record's keeps), else None."""
        if self.registry.look().get("overlay_on", True):
            return None
        record = self.registry.by_path("overlay_on")
        return set((record or {}).get("fields", {}).get("keeps") or [])

    def _ids(self, node_id):
        try:
            return [n["id"] for n in self.tree.path(node_id)]
        except (NotFound, StoreError):
            return [node_id]

    def hidden_keys(self, dock_id):
        """What Hide everything hides inside a dock it leaves shown (every key but the one that brings them back, as
        the hide behaviour's keep says): not drawn, so the dock fits to what is left."""
        if self.bell_alone(dock_id):  # Over video the bell alone: every node not on the way to or under a bell.
            bells = list(self._bell_buttons())
            return [n["id"] for n in self.tree.subtree(dock_id)[1:]
                    if not any(b in self._ids(n["id"]) or n["id"] in self._ids(b) for b in bells)]
        if self.view.everything is None:
            return []
        settings = self.settings(dock_id)
        if (settings.get("show") or {}).get("over_everything"):
            return []  # The launcher is drawn whole while Hide everything is on.
        keep_above = bool(settings.get("keep_above"))
        return [n["id"] for n in self.tree.subtree(dock_id)[1:]
                if self.view.hidden_by_everything(n["id"], keep_above, self._ids)]

    def _bar_sources(self, wanted):
        """The monitor sources the status bars in the docks wanted now read (core/bars.py): none while no bars dock
        is on screen (decision monitor-alerts: only the alert rules' sources read in the background)."""
        out = set()
        for n in self.store.nodes("monitor_bars"):
            if n["parent_id"] in wanted:
                try:
                    out |= bars_mod.sources(self.store, n)
                except (KeyError, TypeError, NotFound, StoreError) as e:
                    self.log(f"{n['id']}: its sources could not be read: {type(e).__name__}")
        return out

    def monitor_listing(self):
        """monitor_get (service/tools.py): the sampler's last values as agents may read them, whether the panel is
        open, why a round failed and each linked host's state and Set up (core/monitor.py listing)."""
        hosts = self.linked.hosts() if self.linked is not None else []
        setup = self.linked.setup_said if self.linked is not None else (lambda name: None)
        return monitor_core.listing(self.store, self.sampler.snapshot(), self.sampler.failed,
                                    any(self.view.is_open(d) for d in self._holding("monitor_view")), hosts, setup)

    def _draws_something(self, dock_id):
        """Out of edit mode a dock is its buttons only: one holding nothing drawn shows nothing (not its padding),
        unless it is one of the owner's docks, which shows its one empty-dock key (Synapse_Overlay's +). The status bars'
        dock draws something while it has a bar to show (this PC's strip with a readout on, or a linked host)."""
        kinds = self.store.kinds.by_name
        held = [c for c in self.store.children(dock_id) if c["kind"] == "monitor_bars"]
        if held:
            return any(bars_mod.shown(self.store, c) for c in held)
        return any(c["kind"] != "menu" and (kinds.get(c["kind"]) or {}).get("fields", {}).get("render")
                   for c in self.store.children(dock_id)) or drawing.empty_key(self.store, self.tree, dock_id)

    def _open(self, dock_id):
        window = Window(self, dock_id)
        self.windows[dock_id] = window
        window.create(self.webview)
        return window

    def hwnds(self):
        return {w.hwnd for w in [*self.windows.values(), self.ask_window, self.tip_window, self.menu_window]
                if w is not None and w.hwnd}

    def settings(self, node_id):
        return self.tree.settings(node_id)["values"]

    # The scene's pictures (REQ-0048; docs/reference/overlay-buttons/scene-capture.md).

    def scene_windows(self):
        """[(key, window)]: every HUD window made, each dock's by its id, then the menu and tooltip windows; never the
        trusted ask surface, which agents can neither see nor have pictured (its dock is in the sealed store)."""
        with self.lock:
            windows = list(self.windows.items())
        out = [(dock_id, w) for dock_id, w in windows if w.hwnd and not w.closed]
        out += [(w.node_id, w) for w in (self.menu_window, self.tip_window) if w is not None and w.hwnd and not w.closed]
        return out

    def scene_docks(self):
        """scene_capture's docks: [{key, rect, visible}] for every dock window, rect as Windows has it while it shows,
        else where it was last placed (a window put away is off every screen)."""
        out = []
        for key, w in self.scene_windows():
            if w.ask or w.tip or w.menu:
                continue
            shown = bool(w.visible)
            rect = win32.rect(w.hwnd) if shown else (list(w.dock) if w.dock else win32.rect(w.hwnd))
            if rect is not None:
                out.append({"key": key, "rect": [int(v) for v in rect], "visible": shown})
        return out

    def part_state(self, dock_id):
        """scene_get's and part_get's view of a dock (core/scene_read.py): visible, hidden_because (why_not's code, None
        while it shows) and rect (where Windows has its window while it shows, else null)."""
        why = self.why_not(dock_id, self._overlay_off())
        with self.lock:
            window = self.windows.get(dock_id)
        shown = bool(window is not None and window.visible and window.hwnd and why is None)
        rect = win32.rect(window.hwnd) if shown else None
        return {"visible": shown, "hidden_because": why, "rect": [int(v) for v in rect] if rect else None}

    @staticmethod
    def monitor_list():
        """The monitors as scene_get lists them: name, primary and rect."""
        return [{"name": m["name"], "primary": bool(m["primary"]), "rect": list(m["rect"])} for m in win32.monitors()]

    @staticmethod
    def monitor_rects():
        return [m["rect"] for m in win32.monitors()]

    def capturable(self, on, wait_s, lift_s, again=False):
        """scene_capture: every HUD window but the ask surface let into screen captures (on) or kept out again
        (Synapse_Overlay host.py capturable). One switch at a time; a lift ends by itself after lift_s if nothing
        ends it first. Returns the keys of the windows that are not as asked, read back from Windows (a layered,
        click-through window refuses the change: kept out, it is not in the picture). A failed restore is tried once
        more at once, then again after each lift_s until every window reads back as kept out or another switch comes
        (again: one of those later tries, logged only when it ends), so no HUD window is left in captures."""
        with self.capture_switch:
            self.capture_gen += 1
            gen, self.capture_on = self.capture_gen, bool(on)
            if on:  # Set before any window is let in, so a switch that fails part way still ends by itself.
                self._keep_out_later(gen, wait_s, lift_s, "scene capture: a picture was never ended: the windows "
                                                          "are kept out again")
            failed = self._capture_switch(wait_s)
            if not on and failed and not again:
                self.log(f"scene capture: could not keep these out of captures, trying again: {', '.join(failed)}")
                failed = self._capture_switch(wait_s)
            if not on and failed:  # Still in captures: the host's own timer keeps trying (PR 284 review B loop 4).
                if not again:
                    self.log(f"scene capture: still capturable, trying again every {lift_s} s: {', '.join(failed)}")
                self._keep_out_later(gen, wait_s, lift_s, None, again=True)
            elif again:
                self.log("scene capture: kept out again after trying again")
            if not on and self.capture_deferred:  # Their click-through, held while they were let in, at the next sync.
                self.dirty.set(list(self.capture_deferred))
                self.capture_deferred.clear()
            return failed

    def _keep_out_later(self, gen, wait_s, lift_s, said, again=False):
        """After lift_s, unless another switch came since gen: the windows kept out of captures (said, if any, is
        logged first)."""
        def end():
            with self.capture_switch:
                if self.capture_gen == gen:
                    if said:
                        self.log(said)
                    self.capturable(False, wait_s, lift_s, again=again)
        timer = threading.Timer(lift_s, end)
        timer.daemon = True
        timer.start()

    def _capture_switch(self, wait_s):
        """Each window set as capture_on says, on its own thread, each waited for at most wait_s; the keys of those
        not read back as asked. A change that runs late sets what capture_on says then, never an older ask."""
        jobs = []
        for key, w in self.scene_windows():
            pending = getattr(w, "capture_job", None)
            if pending and not pending[0].is_set():  # Its thread has not run the last change yet, which sets what
                jobs.append((key, *pending))  # capture_on says when it runs: waited for, not queued again, so the
                continue  # host's tries never pile up behind a stuck thread (PR 284 review A loop 5).
            done, box = threading.Event(), {}

            def change(w=w, done=done, box=box):
                try:
                    want = win32.WDA_NONE if self.capture_on else win32.WDA_EXCLUDEFROMCAPTURE
                    win32.set_affinity(w.hwnd, want)
                    now = win32.affinity(w.hwnd)
                    box["ok"] = now == want
                    w.let_in = now != win32.WDA_EXCLUDEFROMCAPTURE  # Read by set_click_through, not under the lock.
                    if not w.let_in and w.node_id in self.capture_deferred:  # Kept out again, also after the
                        self.dirty.set([w.node_id])  # switch gave up on it: its held click-through at the redraw.
                finally:
                    done.set()
            w.capture_job = (done, box)
            try:
                w.on_thread(change)
            except Exception as e:  # noqa: BLE001 - that window is named; the others still change.
                self.log(f"scene capture: {key}: switch failed: {type(e).__name__}")
                done.set()
            jobs.append((key, done, box))
        until = time.monotonic() + wait_s
        return [key for key, done, box in jobs
                if not (done.wait(max(0.0, until - time.monotonic())) and box.get("ok"))]

    def snapshot(self, folder, wait_s):
        """scene_snapshot: every HUD window but the ask surface, with its rectangle, DPI, whether it shows and why not,
        whether Hide everything shrank it and its place in the stack, and each shown window pictured from its own
        browser into folder (Synapse_Overlay host.py snapshot), so nothing on screen changes. A picture that fails is
        named with its error; the rest still come. Front first."""
        import io

        from PIL import Image
        with self.snapshot_lock:
            root = Path(folder)
            items = self.scene_windows()
            order = {h: z for z, h in enumerate(win32.stack_order([w.hwnd for _, w in items]))}
            keeps = self._overlay_off()
            windows, jobs = [], []
            for n, (key, w) in enumerate(items):
                shown = bool(w.visible)
                if shown:
                    why = ""
                elif w.tip or w.menu:
                    why = "tip" if w.tip else "menu"
                else:
                    try:
                        why = self.why_not(key, keeps) or "drawing"
                    except (NotFound, StoreError):
                        why = "drawing"
                dpi = round(win32.scale(w.hwnd) * 96)
                entry = {"key": key, "rect": win32.rect(w.hwnd) or [0, 0, 0, 0], "dpi": dpi,
                         "scale": round(dpi / 96, 4), "visible": shown, "why": why,
                         "why_fill": self.auto_fill(key, why) if why in autohide_mod.REASONS else {},
                         "collapsed": bool(shown and w.kept and self.view.everything is not None),
                         "z": order.get(w.hwnd, len(order)), "file": None, "size": None, "page_size": None,
                         "alpha": None, "error": None}
                windows.append(entry)
                if shown:
                    name = f"{n:03d}-" + "".join(c if c.isascii() and (c.isalnum() or c in "._-") else "_"
                                                 for c in key)[:200] + ".png"
                    jobs.append((entry, w, root / name))

            def take(entry, w, path):
                try:
                    image = Image.open(io.BytesIO(w.page_png(wait_s)))
                    image.load()
                    entry["page_size"] = list(image.size)
                    width, height = entry["rect"][2:]
                    if image.width > width or image.height > height:  # The page may draw past its window's edges.
                        image = image.crop((0, 0, min(width, image.width), min(height, image.height)))
                    image.save(path, "PNG")
                    entry["file"], entry["size"] = path.name, list(image.size)
                    entry["alpha"] = "A" in image.getbands() and image.getchannel("A").getextrema()[0] < 255
                except Exception as e:  # noqa: BLE001 - named in the answer; the other windows are still pictured.
                    entry["error"] = f"{type(e).__name__}: {e}"[:300]
                    self.log(f"scene snapshot: {entry['key']}: {entry['error']}")
            threads = [threading.Thread(target=take, args=job, daemon=True, name="snapshot") for job in jobs]
            for t in threads:
                t.start()
            for t in threads:
                t.join(wait_s + 5)
            answer = [dict(e) for e in windows]  # Copies: a picture still running cannot change one being sent.
            for entry in answer:
                if entry["visible"] and entry["file"] is None and entry["error"] is None:
                    entry["error"] = "the picture did not finish"
            return sorted(answer, key=lambda e: e["z"])

    def wants_click_through(self, window):
        if getattr(window, "tip", False):
            return True  # A tooltip never takes a click meant for what is under it.
        if getattr(window, "menu", False):
            return False  # A menu's entries are clicked.
        if window.ask or self.view.edit:
            return False
        try:
            return bool((self.settings(window.node_id).get("frame") or {}).get("click_through"))
        except (NotFound, StoreError):
            return False

    def ids_in(self, dock_id):
        """The ids of the nodes in a dock, read again only after the store changed."""
        generation = self.store.generation
        got = self.dock_ids.get(dock_id)
        if got is None or got[0] != generation:
            try:
                got = (generation, {n["id"] for n in self.tree.subtree(dock_id)})
            except (NotFound, StoreError):
                got = (generation, set())
            self.dock_ids[dock_id] = got
        return got[1]

    def model_for(self, window, now=None):
        """The dock's model from the view now (now: current_view(), made once per sync for every dock). The view's
        per-node parts are cut to the dock's own nodes, so a change to another dock's key changes nothing here: the
        dock is not built again (drawing.Models) nor sent anything."""
        if window.ask:
            pending = self.permissions.pending().get(self.ask_shown) if self.ask_shown else None
            return self.ask_model(self.ask_shown, pending, window) if pending else window.model
        view = dict(self.current_view() if now is None else now)
        ids = self.ids_in(window.node_id)
        for part in ("states", "values", "force"):
            if isinstance(view.get(part), dict):
                view[part] = {k: v for k, v in view[part].items() if k in ids}
        if view.get("chime") and view["chime"]["node"] not in ids:
            del view["chime"]  # Only the bell's own window plays it.
        omit = self.hidden_keys(window.node_id)
        if omit:
            view["omit"] = omit
        if window.frame:
            view["frame"] = window.frame
        if window.node_id in self.opens:
            view["open"] = self.opens[window.node_id]
        if window.node_id in self.closes:
            view["close"] = self.closes[window.node_id]
        if window.node_id in self.notices:
            view["notice"] = self.notices[window.node_id]
        if window.node_id in self._holding("monitor_view"):  # The stack monitor: its sources' last values.
            view["monitor"] = self.sampler.snapshot()
            view["monitor_state"] = self._monitor_state(window.node_id)  # Its filters and a thread's detail.
        if window.node_id in self._holding("monitor_bars"):  # The status bars: the values they show (not when each was
            # read, so a read that changed nothing draws nothing again) and a failed round.
            reads = self._bar_sources([window.node_id])
            view["monitor"] = {k: {"value": v.get("value"), "why": v.get("why")}
                               for k, v in self.sampler.snapshot().items() if k in reads}
            view["monitor_failed"] = self.sampler.failed[1] if self.sampler.failed else None
        if window.node_id in self._holding("settings_view"):  # Its display choice offers this PC's monitors now.
            view["displays"] = self.displays()
            view["notes"] = self.hotkey_notes()  # The hotkeys' note under their group.
            view["row_extras"] = dict(self.registry.extras)  # Each Linked hosts row's status and Set up.
            view["speakers"] = self.registry.speakers()  # The voice's speaker choices: Windows' outputs now.
            view["live"] = self.live_rows()  # The Modes and captures and Kept items rows, worked out now.
        if self._opened_dock(window.node_id):  # The settings window counts its openings: its open motion plays once
            view["shown_n"] = window.shown_n  # for each (Synapse_Overlay panel.html motion on show).
            focus = self.view.focus_of(window.node_id)
            if focus:
                view["focus"] = focus  # The group settings_open asked for, shown once (cog.open_at).
        model = self.models.model(window.node_id, view, self.epoch)
        if model["view"].get("chime") and model["view"]["chime"]["node"] not in model["nodes"]:
            model["view"] = {k: v for k, v in model["view"].items() if k != "chime"}  # Hide everything left it out.
        return model

    def leave_ms(self):
        """How long a window's closing motion runs: 70% of motion_panels' duration (a fade of at most 100 ms while
        motion is reduced, none for type none), as Synapse_Overlay's panel.html motion() and its leave do."""
        look = self.registry.look()
        m = look.get("motion_panels") or {}
        ms = m.get("duration_ms", 0)
        reduce = look.get("motion_reduce")
        if m.get("type") == "none":
            ms = 0
        elif reduce == "always" or (reduce == "follow_windows" and not win32.animations_on()):
            ms = min(ms, 100)
        return min(round(ms * 0.7), LEAVE_MAX_MS)

    def current_view(self):
        """Edit mode and the buttons' states now: each program button's program open or idle (scan_programs), and
        the buttons a view flag sets (Edit, Hide everything) on or off."""
        with self.lock:
            states = dict(self.program_states)
        on = {"edit": self.view.edit, "hide_everything": self.view.everything is not None}
        states.update({b: ("on" if on[cap] else "off") for b, cap in self._state_buttons(on).items()})
        states.update(self._toggle_states())
        values = {}
        for n in self.store.nodes("monitor_view"):  # Its last click's words, or the last tool call's outcome.
            reading = self.monitor_ui.get(n["id"], {}).get("reading")
            if reading and ((self.sampler.snapshot().get(reading[0]) or {}).get("at") or 0) >= reading[1]:
                self.monitor_ui[n["id"]].pop("reading", None)  # Checked: "Checking..." goes, as the overlay's.
                self.notices.pop(n["id"], None)
            said = max([self.notices.get(n["id"]) or (0.0, None)] + ([self.runner.said] if self.runner else []),
                       key=lambda s: s[0])
            values[n["id"]] = {"notice": said[1]}
        if self.runner is not None:
            for n in self.store.nodes("service_list"):
                values[n["id"]] = {"lines": self.runner.lines(n), "notice": self.notices.get(n["id"])}
        if self.cameras is not None:
            for n in self.store.nodes("camera_list"):
                values[n["id"]] = {"lines": self.cameras.lines(n), "notice": self.notices.get(n["id"])}
            for n in self.store.nodes("camera_view"):
                if n["parent_id"] == window_key(n["fields"]["camera"]):  # A camera's window (not the template's).
                    values[n["id"]] = self.cameras.window_view(n)
        if self.screens is not None:
            for n in self.store.nodes("screen_list"):
                values[n["id"]] = {"lines": self.screens.lines(n), "notice": self.notices.get(n["id"])}
        if self.voice_panel is not None:
            values.update(self.voice_panel.values())
        if self.feed_panel is not None:
            values.update(self.feed_panel.values())
        for n in self.store.nodes("launcher"):  # Its commands now (themes, cameras here), only while it is open.
            if self.view.is_open(n["parent_id"]):
                values[n["id"]] = {**launcher_mod.shown(self.launcher_page(n)), "notice": self.notices.get(n["id"])}
        out = {"edit": self.view.edit, "states": states, "values": values, "text_scale": self.text_scale}
        with self.lock:
            if self.apps_list is not None:  # An Add an app list is open: the Start menu's apps as read for it.
                out["apps"] = self.apps_list
            if self.menu_notes:
                out["menu_notes"] = dict(self.menu_notes)
        if self.attention is not None:
            bell = self.bell or self.update_bell()
            for b in self._bell_buttons():
                states[b], values[b] = bell["state"], bell["count"]
                if bell["at"] is not None and self.clock() - bell["at"] <= CHIME_FRESH_S:
                    out["chime"] = {"node": b, "n": bell["n"]}  # The page plays it once (style.button chime).
            for n in self.store.nodes("attention_list"):
                values[n["id"]] = self.attention_values(n)
        return out

    def _toggle_states(self):
        """{button id: on or off}: a button whose behaviour flips an on-or-off setting (setting.change with toggle:
        Mute flips voice_on) shows that setting as it is now, however it was set (Synapse_Overlay attention._bell:
        the key follows voice-on)."""
        out = {}
        for n in self.store.nodes("button"):
            ref = n["fields"].get("behaviour")
            b = self.store.get(ref) if ref else None
            inputs = (b or {}).get("fields", {}).get("inputs") or {}
            if not (b and b["kind"] == "behaviour" and b["fields"].get("capability") == "setting.change"
                    and inputs.get("toggle") is True):
                continue
            try:
                value = drawing._at(self.settings(inputs.get("target") or n["id"]), inputs.get("setting") or "")
            except (NotFound, StoreError):
                continue
            if isinstance(value, bool):
                out[n["id"]] = "on" if value else "off"
        return out

    def outside_press(self, hit):
        """A mouse press Windows sent to another window (Notepad, the desktop, another dock) closes a dock's open
        menu, as a click outside a menu does in any program: the dock never has the keyboard or that click itself.
        Closing acts for no one, so any press counts; a press on the menu window showing a dock's menu is on that menu.
        Called on the raw input thread."""
        with self.lock:
            menu = self.menu_window
            on_menu = self.menu_on[0] if self.menu_on and menu is not None and menu.hwnd and \
                win32.root(menu.hwnd) == hit else None
            for window in self.windows.values():
                if getattr(window, "menu_open", False) and window.hwnd and win32.root(window.hwnd) != hit \
                        and window is not on_menu:
                    self._shut_menu_of(window)

    def _shut_menu_of(self, window):
        """Tell window's page its open menu has shut (numbered like openings, view.close), as a press elsewhere, Escape
        or another part's menu taking the menu window shuts it. Called with self.lock held."""
        window.menu_open = False
        self.open_count += 1
        self.closes[window.node_id] = self.open_count
        self.dirty.set()

    def watch_escape(self):
        """While a menu shows, Escape shuts it (Synapse_Overlay's Popup._watch reads Escape every POPUP_STEP_S): the
        docks and the menu window never take the keyboard, so the host reads Escape's state (only that key, never what
        the owner types) every style.menu watch_ms. Escape already held when the menu opened counts once let go and
        pressed again; while a field in the menu window has the keyboard, its own Escape puts its text back instead."""
        with self.lock:
            if self.escape_watching:
                return
            self.escape_watching = True
        ms = ((self.store.get("style.menu") or {}).get("fields", {}).get("options", {})).get("watch_ms")
        if not isinstance(ms, (int, float)) or isinstance(ms, bool) or ms <= 0:
            with self.lock:
                self.escape_watching = False
            self.log(f"style.menu watch_ms is {ms!r}, not a number of ms above 0: Escape does not shut menus")
            return
        step = ms / 1000

        def run():
            try:
                down = win32.escape_down()
                while not self.stopping.is_set():
                    with self.lock:
                        on = self.menu_on
                    if on is None:
                        return
                    self.stopping.wait(step)
                    now = win32.escape_down()
                    pressed, down = now and not down, now
                    menu = self.menu_window
                    with self.lock:
                        if pressed and self.menu_on is on and not getattr(menu, "focused", False):
                            self._shut_menu_of(on[0])
            except Exception:  # noqa: BLE001 - logged; the next menu shown watches again.
                self.log(f"menu Escape watch: {traceback.format_exc(limit=3)}")
            finally:
                with self.lock:
                    self.escape_watching = False
                    again = self.menu_on is not None
                if again and not self.stopping.is_set():
                    self.watch_escape()  # A menu shown as this watch ended.
        threading.Thread(target=run, daemon=True, name="menu-escape").start()

    def sync_opened(self):
        """Menus the open capability opened (a press that opens a picker): each is drawn as the menu of the element it
        opened beside, in that element's dock. The page is handed it numbered, so it opens once and the owner closes it
        as any menu; a menu that is not that element's own is left alone."""
        with self.view.lock:
            menus = {t: b for t, b in self.view.opened.items() if (self.store.get(t) or {}).get("kind") == "menu"}
            for target in menus:
                self.view.opened.pop(target)
        for target, beside in menus.items():
            try:
                if self.store.get(target)["parent_id"] != beside:
                    self.log(f"open {target}: not a menu of {beside}; not shown")
                    continue
                dock = self.tree.path(beside)[0]["id"]
            except (NotFound, StoreError, TypeError):
                continue
            with self.lock:
                self.open_count += 1
                self.opens[dock] = {"node": beside, "n": self.open_count}
                if dock in self.windows:
                    self.windows[dock].menu_open = True

    def _running_script(self, button_id):
        """Whether the button starts a script (no window to bring forward) that the HUD started and still runs."""
        if self.program_states.get(button_id) != "open":
            return False
        try:
            element, behaviour = self.behaviours.target(button_id)
            inputs, _, _ = self.behaviours.bind(element, behaviour["fields"].get("inputs"))
        except (NotFound, CapabilityError, StoreError, KeyError):
            return False
        return is_script(inputs or {})

    def warn_close(self, node):
        """Open the button's menu at its Close warning (the entry offered now whose confirm is a warning), as
        Synapse_Overlay's left click on a running script shows the close warning (docks.py slot start)."""
        menu = drawing.menu(self.store, self.tree, node["id"], self.current_view()) or {"sections": []}
        entry = next((e["id"] for s in menu["sections"] for e in s["entries"] if isinstance(e.get("confirm"), dict)),
                     None)
        if entry is None:
            self.log(f"{node['id']}: its script runs and its menu offers no Close")
            return
        dock = self.tree.path(node["id"])[0]["id"]
        with self.lock:
            self.open_count += 1
            self.opens[dock] = {"node": node["id"], "n": self.open_count, "confirm": entry}
            if dock in self.windows:
                self.windows[dock].menu_open = True
        self.dirty.set()
        self.log(f"{node['id']}: its script runs; its close warning shown")

    def _state_buttons(self, capabilities):
        """{button id: capability} for each button whose behaviour runs one of capabilities (the view flags that set
        a button's on or off state: Edit, Hide everything); the state's label, icon and look are the button's own
        records (fields.states)."""
        out = {}
        for n in self.store.nodes("button"):
            ref = n["fields"].get("behaviour")
            b = self.store.get(ref) if ref else None
            if b and b["kind"] == "behaviour" and b["fields"].get("capability") in capabilities:
                out[n["id"]] = b["fields"]["capability"]
        return out

    def _holding(self, kind):
        """The docks that hold a node of kind (the settings window, the stack monitor panel)."""
        return {n["parent_id"] for n in self.store.nodes(kind)}

    @staticmethod
    def displays():
        return [{"name": m["name"], "primary": m["primary"]} for m in win32.monitors()]

    def sync(self, only=None):
        """Windows for the docks wanted now; each drawn from its records and the view (only: just these docks drawn
        again, the rest as they are: Dirty.set(docks))."""
        with self.lock:
            closing = None if self.cause_open else self.cause  # This sync draws what it did; later ones are not its.
        self.sync_opened()
        self.update_bell()
        self.auto_changes()
        wanted = self.wanted()
        measure = self.auto_measure()
        self.sampler.set_active(bool(self._holding("monitor_view") & set(wanted)))  # Read only while it shows.
        self.sampler.set_shown(self._bar_sources(wanted))  # The status bars' sources: read only while they show.
        with self.lock:
            for dock_id in [d for d in self.windows if self.store.get(d) is None
                            or self.store.get(d)["parent_id"] is not None or self.store.get(d)["kind"] != "dock"]:
                self.hide_tip(self.windows[dock_id])
                self.hide_menu(self.windows[dock_id])
                self.windows.pop(dock_id).close()
            for dock_id in [*wanted, *measure]:
                if dock_id not in self.windows:
                    self._open(dock_id)
            raises, self.raises = self.raises, []
            windows = list(self.windows.items())
        for list_id in list(self.notices):
            try:
                if self.tree.path(list_id)[0]["id"] in wanted:
                    continue
            except (NotFound, StoreError):
                pass
            self.notices.pop(list_id, None)  # Its panel shut (or the list went): it starts with no refusal line.
        if not (self._holding("monitor_view") & set(wanted)):  # The monitor shut: a thread's detail goes (toggle).
            for state in self.monitor_ui.values():
                state.pop("detail", None)
        now = self.current_view()  # Once for every dock; each takes its own nodes' parts (model_for).
        for dock_id, window in windows:
            was, window.want = window.want, dock_id in wanted
            window.set_click_through(self.wants_click_through(window))
            if window.want:
                if not was:
                    window.shown_n += 1
                    window.leaving = None
                    self.notices.pop(dock_id, None)  # Opened afresh: the last refusal is not said again (cog.py:545).
                    for n in self.store.nodes("attention_list"):  # And the attention panel opens on its list
                        if n["parent_id"] == dock_id:  # (Synapse_Overlay toggle_panel: selection and notice cleared,
                            # or on the item an agent called the owner to).
                            self.attn_ui[n["id"]] = {"selected": self.attention.take_open_on() if self.attention
                                                     else None, "notice": None}
                            now = self.current_view()  # Its list as it opens, not the item chosen before it shut.
                if only is None or not was or dock_id in only:
                    self.present(window, self.model_for(window, now))
            elif dock_id in measure and not window.visible:  # Shown on hover, not placed yet: drawn, never shown.
                self.present(window, self.model_for(window, now))
            elif window.visible and window.hwnd:
                if self._opened_dock(dock_id) and window.leaving is None:
                    ms = self.leave_ms()
                    if ms > 0:  # Its closing motion first, then put away (Synapse_Overlay host.py _leave).
                        window.leaving = time.monotonic() + ms / 1000
                        window.jobs.put(("js", f"window.synapseHud && window.synapseHud.leave({ms})"))
                        threading.Timer(ms / 1000 + 0.02, self.dirty.set).start()
                        continue
                if window.leaving is not None and time.monotonic() < window.leaving:
                    continue
                window.leaving = None
                self.hide_tip(window)
                with self.lock:
                    if self.menu_on is not None and self.menu_on[0] is window:
                        self._shut_menu_of(window)  # The dock hid: its menu has shut (Synapse_Overlay's popup).
                self.hide_menu(window)
                win32.put_away(window.hwnd)
                window.visible = False
        for dock_id in raises:
            window = self.windows.get(dock_id)
            if window is not None and window.visible:
                self.raise_(window)  # An agent's raise (a show or open of the dock).
        self.watch_launcher()
        if closing is not None:
            with self.lock:
                if self.cause is closing:
                    self.cause = None

    def _opened_dock(self, dock_id):
        try:
            return (self.settings(dock_id).get("show") or {}).get("when") == "opened"
        except (NotFound, StoreError):
            return False

    def _view_changed(self, view, raised):
        with self.lock:
            self.raises += [r for r in raised if r not in self.raises]
        now, edit = self.clock(), bool(view.edit)
        if edit and not self.auto_edit:
            self.auto.edit_on(now)  # Edit mode shows every auto-hidden dock (Synapse_Overlay set_edit).
        self.auto_edit = edit
        if raised:  # Opened or shown afresh: a timed dock shows again for its time (Synapse_Overlay drawn()).
            rules = self.auto_rules()
            for node_id in raised:
                self.auto.seen(node_id, rules.get(node_id), now)
        self.dirty.set()

    # Stacking.

    def raise_(self, window):
        if not window.hwnd:
            return
        win32.to_front(window.hwnd)
        for other in list(self.windows.values()):
            if other is not window and other.visible and other.hwnd and self._keep_above(other):
                win32.to_front(other.hwnd)
        menu = self.menu_window
        if menu is not None and menu.visible and menu.hwnd:
            win32.to_front(menu.hwnd)  # A menu showing stays above the dock pressed.
        ask = self.ask_window
        if ask is not None and ask is not window and ask.visible:
            win32.to_front(ask.hwnd)
        tip = self.tip_window
        if tip is not None and tip.visible and tip.hwnd:
            win32.to_front(tip.hwnd)  # A tooltip showing stays above the dock pressed.

    def _keep_above(self, window):
        try:
            return bool(self.settings(window.node_id).get("keep_above"))
        except (NotFound, StoreError):
            return False

    # Fitting and showing.

    def present(self, window, model, laid=True):
        """Hand the page its model; a window shown again with nothing new to draw is fitted and shown at once (no
        drawn message would come). laid: in the frame a kept layout of the same model gives (laid_frame), so a change
        of frame it brings (edit mode's title bar) is drawn once, not drawn and then drawn again in its frame."""
        if laid:
            model = self.laid_frame(window, model)
        if not window.draw(model) and window.want and not window.visible and window.drawn:
            self.fit(window, window.drawn)

    @staticmethod
    def _layout_key(model):
        """What the page lays a model out from: all of it but where its dock sits (view.frame)."""
        return json.dumps({**model, "view": {**(model.get("view") or {}), "frame": None}}, ensure_ascii=False,
                          sort_keys=True, separators=(",", ":"), default=str)

    def laid_frame(self, window, model):
        """The model in the frame fit will place its dock in, when the page has laid out this same model (all of it
        but its frame) before with the same placement, work area, scale, edit-mode bar and dock beside it, and that
        drawing was placed (Window.laid, kept by fit): the frame fit works out from it. Else the model as it is: its
        drawing tells fit the frame, and a new frame is drawn again (fit). Either way fit places only a drawing made
        for the frame it works out, so a layout that came out otherwise is drawn again, as before."""
        if getattr(window, "ask", False) or getattr(window, "tip", False) or not window.hwnd or window.dragging:
            return model
        try:
            got = getattr(window, "laid", {}).get(bool(place.bar_shows(self.settings(window.node_id), self.view.edit)))
            if got is None:
                return model
            lay = self._lay(window, got[2])
        except (NotFound, StoreError, KeyError, TypeError):
            return model
        if lay["mark"] != got[0] or lay["frame"] == window.frame or self._layout_key(model) != got[1]:
            return model
        window.frame = lay["frame"]
        return {**model, "view": {**model["view"], "frame": window.frame}}

    def _lay(self, window, drawn):
        """Where the dock goes for a drawn message, moving nothing: its frame, its rect with its edit-mode title bar
        (dock) and without (own), the natural rect, side, work area, scale, mark (what its place is worked out from
        besides the drawn size), the keys Hide everything left out and the key it keeps in place."""
        settings = self.settings(window.node_id)
        scale = win32.scale(window.hwnd)
        monitors = win32.monitors()
        placement = self.bell_moved(window.node_id, settings) or settings.get("placement") or {}
        work = place.work(placement, monitors)
        bar = place.bar_shows(settings, self.view.edit)
        size = place.size(settings, [drawn["dock_width"], drawn["dock_height"]], scale, bar)
        where, grid = place.area(placement, monitors), settings.get("grid")
        beside, beside_anchor = self._beside(placement, size, scale, monitors)
        tall = drawn.get("bar")
        if bar and not place.resizable(settings) and isinstance(tall, (int, float)) and 0 < tall < drawn["dock_height"]:
            # A dock of buttons in edit mode: its row is placed as without the bar, and the bar goes above it.
            high = min(size[1] - 1, round(tall * scale))
            row = [min(size[0], max(1, round(drawn.get("row_width", drawn["dock_width"]) * scale))), size[1] - high]
            own = place.inside(place.dock_rect(placement, where, row, scale, beside, grid, beside_anchor), work)
            anchor = (placement if placement.get("beside") and beside else place.on_grid(placement, grid)).get(
                "anchor", "top_right")
            dock = place.with_bar(own, size, high, work, anchor)
            side = "right" if anchor in ("top_right", "right", "bottom_right") else "left"
        else:
            natural = place.dock_rect(placement, where, size, scale, beside, grid, beside_anchor)
            own = dock = place.inside(natural, work)
            side = None
        mark = json.dumps([placement, grid, work, scale, bool(bar), beside, beside_anchor], sort_keys=True, default=str)
        omit = [] if getattr(window, "ask", False) else self.hidden_keys(window.node_id)  # As model_for leaves out.
        kept = self._keep_key(window, drawn, dock, scale, mark, omit)
        if kept:  # Shrunk by Hide everything: placed so its kept key stays on the pixels it had, not by its anchor.
            to = place.inside([dock[0] + kept[1], dock[1] + kept[2], dock[2], dock[3]], work)
            dx, dy = to[0] - dock[0], to[1] - dock[1]
            dock, own = to, [own[0] + dx, own[1] + dy, own[2], own[3]]
            if side is None:
                natural = [natural[0] + dx, natural[1] + dy, natural[2], natural[3]]
        lims = place.limits(settings, bar)
        frame = place.frame(dock, work, scale, (settings.get("sizing") or {}), size, lims[:2], side, lims[2:])
        if placement.get("anchor") == "full" and not placement.get("beside") and not placement.get("grid"):
            # It fills the area its placement gives (the launcher's box: a share of the screen, as the overlay's
            # region anchor and size), so the page draws it that size.
            frame["size"] = {"width": round(dock[2] / scale), "height": round(dock[3] / scale)}
        if side is None:  # The room its placement leaves it before it is kept on screen (a panel scrolls past it).
            frame["room"] = place.room(natural, work, scale, placement, beside_anchor if beside else None)
        return {"scale": scale, "work": work, "dock": dock, "own": own, "frame": frame, "mark": mark, "omit": omit,
                "kept": kept}

    def fit(self, window, drawn, seen=()):
        """The dock's place from its settings and the size the page drew it at. The page is told where that is on the
        monitor's work area (view.frame) and draws there; once it has, the window is cut to the box the page reports
        (the dock: its open menu and a tooltip have windows of their own), so the dock stays put whatever opens. Docks placed beside this one
        are placed again when it moves or grows (seen: the docks this fit came through, so a ring stops)."""
        if not window.hwnd or window.dragging:
            return
        scale = win32.scale(window.hwnd)
        window.follow_scale(scale)
        ratio = drawn.get("ratio")
        if isinstance(ratio, (int, float)) and abs(ratio - scale) > 0.01 and ratio != window.ratio_off:
            window.ratio_off = ratio  # Said once per wrong ratio: the dock is drawn the wrong size for its window.
            self.log(f"{window.node_id}: the page draws at {ratio} device px per page px, the window's scale is {scale}")
        lay = self._lay(window, drawn)
        work, dock, own, frame, mark, omit, kept = (lay[k] for k in ("work", "dock", "own", "frame", "mark", "omit",
                                                                      "kept"))
        scale = lay["scale"]
        moved, window.dock, window.seen = own != window.seen, dock, own
        if moved:
            self.fit_beside(window.node_id, (*seen, window.node_id))
        if frame != window.frame:
            window.frame = frame  # Drawn again where the dock goes; the next drawn message places the window.
            self.present(window, self.model_for(window), laid=False)
            return
        if drawn.get("frame") != frame:
            return  # Drawn for an older frame: the draw for this one is on its way.
        rect = place.from_page(drawn, work, scale, dock)
        if not window.want:
            return
        self._note_keys(window, drawn, dock, scale, mark, omit, kept)
        self._note_laid(window, drawn, mark)
        if not window.visible and window.shown_before:
            win32.bring_back(window.hwnd, rect)  # Put away, never hidden: see win32.put_away.
            self.log(f"{window.node_id}: shown again at {rect}")
        else:
            win32.place(window.hwnd, rect)
        if not window.visible:
            if not window.shown_before:
                win32.show(window.hwnd)
            window.visible = True
            self.fit_beside(window.node_id, (*seen, window.node_id))  # Shown (again): docks beside it come along.
            if not window.shown_before or window.ask:
                window.shown_before = True
                self.raise_(window)  # A first show comes to the front (the ask surface every time); showing again
                self.log(f"{window.node_id}: shown at {rect}; foreground 0x{win32.foreground():x}")  # keeps its place.
            if window.node_id == self.launcher_on and self.launcher_due:
                self.raise_(window)
                self.launcher_take(window)  # The launcher shown: it takes the keyboard now.

    @staticmethod
    def _key_places(drawn, dock, scale):
        """{key id: [x, y]}: each key's screen place (device px) from the page's drawn message (its keys' offsets in the
        dock, page px) and the dock's rect."""
        keys = drawn.get("keys")
        out = {}
        for k, off in (keys.items() if isinstance(keys, dict) else ()):
            if isinstance(off, list) and len(off) == 2 and all(
                    isinstance(v, (int, float)) and not isinstance(v, bool) for v in off):
                out[k] = [dock[0] + round(off[0] * scale), dock[1] + round(off[1] * scale)]
        return out

    def _keep_key(self, window, drawn, dock, scale, mark, omit):
        """A dock Hide everything shrank (omit: the keys it left out) is placed so the first key it kept is on the
        screen pixels that key had when the dock was last placed whole (Window.key_at), so a second click on the same
        spot shows everything again, as Synapse_Overlay's key stays put (overlay-better item 3). Returns (key id, dx,
        dy) to move the dock by, or None: nothing left out, or the dock's place changed since (mark: its placement,
        the work area, scale, edit-mode bar and the dock it sits beside), so it is placed by its anchor."""
        held = getattr(window, "key_at", None)
        if not omit or not held or held[0] != mark:
            return None
        hidden = set(omit)
        for k, (x, y) in self._key_places(drawn, dock, scale).items():
            if k not in hidden and k in held[1]:
                return k, held[1][k][0] - x, held[1][k][1] - y
        return None

    def _note_laid(self, window, drawn, mark):
        """A drawing placed as it is (made for the frame fit works out) of the model last handed: kept with that model's
        layout key as the layout of it at this place (laid_frame), one for edit mode's bar shown and one for not."""
        model, seq = getattr(window, "model", None), drawn.get("seq")
        if model is None or seq != getattr(window, "seq", None) or seq == getattr(window, "laid_seq", None):
            return
        window.laid_seq = seq
        window.laid[bool(place.bar_shows(self.settings(window.node_id), (model.get("view") or {}).get("edit")))] = \
            (mark, self._layout_key(model), drawn)

    def _note_keys(self, window, drawn, dock, scale, mark, omit, kept):
        """As the dock is placed: drawn whole (nothing left out, and the model last handed is the one drawn), each
        key's screen place is kept for _keep_key; shrunk by Hide everything, where its kept key went is logged once."""
        if not omit:
            if drawn.get("seq") == getattr(window, "seq", drawn.get("seq")):
                window.key_at = (mark, self._key_places(drawn, dock, scale))
            window.kept = None
            return
        at = None
        if kept:
            at = (kept[0], *self._key_places(drawn, dock, scale).get(kept[0], ()))
        if at != getattr(window, "kept", None):
            window.kept = at
            self.log(f"{window.node_id}: {at[0]} kept at {list(at[1:])}" if at else
                     f"{window.node_id}: shrunk by Hide everything with no kept key known; placed by its anchor")

    def _beside(self, placement, size=None, scale=1.0, monitors=None, seen=()):
        """The rect of the dock placement.beside names, where it was last placed (so hiding it moves nothing), and the
        anchor it is placed from (place.anchor_of: the side a dock in a column goes and the edge it lines up with).
        In a column, a dock of the top level not placed this run (closed before the HUD started) keeps its turn in the
        stack, as a closed dock keeps its slot in Synapse_Overlay's docks.parts: its rect is where it would go one
        asking dock tall (size) and no width, so the asking dock lines up with it as with a dock and its own width never
        moves it, beside its own beside dock in turn. Else None, None (its own anchor applies)."""
        dock_id = (placement.get("beside") or {}).get("dock")
        if size is not None and (placement.get("beside") or {}).get("direction") != "column":
            size = None  # Only a column holds a slot: a row's place before its dock is placed is its own anchor.
        other = self.windows.get(dock_id)
        try:
            values = self.settings(dock_id) if dock_id else None
            node = self.store.get(dock_id) if dock_id else None
        except (NotFound, StoreError):
            values = node = None
        anchor = place.anchor_of(values.get("placement"), values.get("grid")) if values else None
        if other is not None and other.seen:
            return other.seen, anchor
        if values is None or node is None or node["kind"] != "dock" or node["parent_id"] is not None \
                or size is None or dock_id in seen:
            return None, None
        theirs = values.get("placement") or {}
        monitors = monitors if monitors is not None else win32.monitors()
        rect, their_anchor = self._beside(theirs, size, scale, monitors, (*seen, dock_id))
        stand_in = place.dock_rect(theirs, place.area(theirs, monitors), [0, size[1]], scale, rect,
                                   values.get("grid"), their_anchor)
        return place.inside(stand_in, place.work(theirs, monitors)), anchor

    def fit_beside(self, dock_id, seen=()):
        """Place again every shown dock that sits beside dock_id (it moved, grew, shrank or was shown)."""
        for other in list(self.windows.values()):
            if other.node_id in seen or not other.want or not other.drawn:
                continue
            try:
                beside = (self.settings(other.node_id).get("placement") or {}).get("beside") or {}
            except (NotFound, StoreError):
                continue
            if beside.get("dock") == dock_id:
                self.fit(other, other.drawn, (*seen, dock_id))

    # Page messages (each on its own pywebview bridge thread).

    def on_message(self, window, message):
        if not isinstance(message, dict):
            return
        turn = Turn(window, message.get("_order"))
        try:
            self._message(window, message, turn)
        finally:
            turn.done()

    def _message(self, window, message, turn):
        kind = message.get("type")
        if not isinstance(kind, str):
            return
        if getattr(window, "tip", False):
            self._tip_message(window, message, kind)
            return
        if getattr(window, "menu", False):
            self._menu_message(window, message, kind, turn)
            return
        try:
            if kind == "ready":
                if self.hotkeys is not None:  # A page loaded afresh waits on no key (Synapse_Overlay host.py:2036).
                    self.hotkeys.pause(window.node_id, False)
                with window.lock:
                    window.sent = window.paged = None  # A page loaded afresh holds no model.
                # Nor a tooltip or an open menu: a page reloaded (a WebView2 crash) never says the one it showed has
                # gone, so the tooltip and menu windows put away what they showed for this dock.
                self.hide_tip(window)
                self.hide_menu(window)
                window.ready.set()
                self.dirty.set()
            elif kind == "drawn":
                if all(isinstance(message.get(k), (int, float)) for k in ("x", "y", "width", "height",
                                                                        "dock_width", "dock_height")):
                    window.drawn = message
                    window.note_drawn(message.get("seq"))
                    window.press_drawn(message, self.clock())
                    self.fit(window, message)
                    self.dirty.drawn(self.pages_done())
                    if window.ask:
                        self.ask_seen(window, message)
                    else:
                        self.attention_seen(window, message)
            elif kind == "resync":  # The page did not hold the model a change was made against: sent whole.
                with window.lock:
                    window.sent = window.paged = None
                self.dirty.set()
            elif kind == "chimed":  # The page played the bell's chime (or could not: its audio was not allowed).
                self.log(f"{window.node_id}: chime {message.get('n')} played {message.get('ok') is True}")
            elif kind == "down":
                self.bind_press(window, message, turn.late)
                turn.done()
                self.raise_(window)
            elif kind == "menu":
                window.menu_open = True  # A right-click menu: a press on another window closes it (outside_press).
            elif kind == "field":
                window.field(message.get("on") is True)
            elif kind == "keys":
                self.keys_message(window, message)
            elif kind == "focus":
                window.page_focus()
            elif kind == "blur":
                window.page_blur()
            elif kind == "tip":
                self.tip(window, message)
            elif kind == "menu_view":
                self.menu_view(window, message)
            elif kind == "choose":  # A menu's entries are drawn and chosen in the menu window, never in a dock's.
                window.press = None
                self.log(f"{window.node_id}: choose ignored: a menu entry counts only in the menu window")
            elif kind == "change":  # the owner typed in a field: kept as an agent's container item's value.
                self.container_value(window, message)
            elif kind == "launcher":  # Its Escape, or its window lost the keyboard: put away (acts for no one).
                self.launcher_message(window, message)
            elif kind == "launch":  # Enter in its search: only the owner's real Enter while it has the keyboard.
                node = self._own_node(window, message.get("node"))
                real = (node is not None and node["kind"] == "launcher" and not turn.late
                        and self.real_enter(window, node))
                turn.done()
                if real:
                    self.launcher_act(window, node, message, by_key=True)
                else:
                    self.log(f"{window.node_id}: launch ignored: not the owner's own Enter in the launcher's search")
            elif window.ask:
                if kind == "press":
                    self.answer(window, message, turn.late)
            elif kind in CLICKS:
                pressed = window.press[2] if window.press else None  # When Raw Input saw the press.
                real = not turn.late and self.by_owner(window, message, press=kind == "drag")
                turn.done()  # Matched or not: what it runs need not hold up the page's next message.
                if real and pressed is not None:
                    self.note_cause(pressed, f"the owner's {kind} on {window.node_id}")
                if not real:
                    self.log(f"{window.node_id}: {kind} ignored: not the owner's own mouse click on this dock")
                elif kind == "press":
                    node = self._own_node(window, message.get("node"))
                    if node and node["kind"] == "service_list":
                        self.service_act(window, node, message)
                    elif node and node["kind"] == "monitor_view":
                        self.monitor_act(window, node, message)
                    elif node and node["kind"] == "attention_list" and self.attention is not None:
                        self.attention_act(window, node, message)
                    elif node and node["kind"] == "camera_list" and self.cameras is not None:
                        self.camera_act(window, node, message)
                    elif node and node["kind"] == "camera_view":
                        self.camera_window_act(window, node, message)
                    elif node and node["kind"] == "launcher":
                        self.launcher_act(window, node, message)
                    elif node and node["kind"] == "screen_list" and self.screens is not None:
                        self.screen_act(window, node, message)
                    elif node and node["kind"] == "button" and self._running_script(node["id"]):
                        self.warn_close(node)  # As the overlay's slot start: a running script's key asks to close.
                    elif node and node["kind"] == "button" and node["fields"].get("behaviour"):
                        bells = self._bell_buttons() if self.attention is not None else {}
                        if node["id"] in bells:  # the owner opened or shut the bell: it goes home (attention_show).
                            self.attention.bell_pressed(not self.view.is_open(bells[node["id"]]))
                        run = self.behaviours.run(OWNER, node["id"])
                        self.programs_now.set()
                        self.log(f"{window.node_id}: pressed {node['id']}: {run.get('state')} "
                                 f"{run.get('error') or ''}".rstrip())
                elif kind == "choose":
                    self.choose(window, message)
                elif kind == "control":
                    self.control(window, message)
                elif kind == "setting":
                    self.setting(window, message)
                elif kind == "act" and (self._own_node(window, message.get("node")) or {}).get("kind") == "light_list":
                    self.lights_act(window, message)
                elif kind == "act":
                    self.layout_act(window, message)
                elif message.get("what") in ("move", "resize"):
                    threading.Thread(target=self.drag, args=(window, message["what"]), daemon=True).start()
                if real:
                    self.done_cause()
        except Exception:  # noqa: BLE001 - logged; the page carries on.
            self.log(f"{window.node_id}: {kind}: {traceback.format_exc(limit=4)}")

    # The tooltip window (TIP_DOCK).

    def tip(self, window, message):
        """A dock's page shows a key's tooltip (node, with the key's and the dock's boxes in the frame it drew in, page
        px) or none (node null). It is drawn in the tooltip window from the dock's model, so the dock's own window never
        moves, grows or is drawn again for it. A dock saying none takes away only its own tooltip: the pointer may
        already rest on another dock's key."""
        tip, node = self.tip_window, message.get("node")
        if tip is None:
            return
        model = window.model or {}
        boxes = all(isinstance(message.get(k), list) and len(message[k]) == 4 and all(
            isinstance(v, (int, float)) and not isinstance(v, bool) for v in message[k]) for k in ("key", "dock"))
        if not (isinstance(node, str) and node in (model.get("nodes") or {}) and boxes and window.frame
                and message.get("frame") == window.frame and window.visible):
            self.hide_tip(window)
            return
        view = model.get("view") or {}
        tip_view = {part: {node: view[part][node]} for part in ("states", "values", "force")
                    if isinstance(view.get(part), dict) and node in view[part]}
        tip_view.update(frame=window.frame, tip={"node": node, "key": message["key"], "dock": message["dock"]})
        if view.get("still"):
            tip_view["still"] = True
        drawn_model = {"root": node, "nodes": {node: model["nodes"][node]}, "styles": model.get("styles") or {},
                       "vars": model.get("vars") or {}, "theme": model.get("theme") or {}, "look": model.get("look") or {},
                       "view": tip_view}
        with self.lock:  # Asked and handed over in one order, so the newest ask is the model drawn last.
            self.tip_on = (window, node, window.frame)
            if window.hwnd:
                tip.follow_scale(win32.scale(window.hwnd))
            again = not tip.draw(drawn_model) and tip.drawn
        if again:
            self.show_tip(tip.drawn)  # Drawn already for this key where it is: shown again as it was.

    def _tip_message(self, window, message, kind):
        try:
            if kind == "ready":
                with window.lock:
                    window.sent = window.paged = None
                window.ready.set()
            elif kind == "drawn" and all(isinstance(message.get(k), (int, float)) and not isinstance(message.get(k), bool)
                                         for k in ("x", "y", "width", "height")):
                window.drawn = message
                self.show_tip(message)
        except Exception:  # noqa: BLE001 - logged; the page carries on.
            self.log(f"{window.node_id}: {kind}: {traceback.format_exc(limit=4)}")

    def show_tip(self, drawn):
        """The tooltip window's page drew: if it drew the newest tooltip asked for, and its dock still shows where the
        page measured its key, the window goes where the page put the tooltip in that dock's frame (as place.from_page
        puts a dock's box), above every window, without activation."""
        tip = self.tip_window
        with self.lock:
            on = self.tip_on
            if on is None or tip is None or not tip.hwnd or drawn.get("seq") != tip.seq or drawn.get("node") != on[1]:
                return
            owner, _node, frame = on
            if not (owner.visible and owner.dock and owner.frame == frame == drawn.get("frame") and owner.hwnd):
                return
            scale = win32.scale(owner.hwnd)
            dock = owner.dock
            work = [dock[0] - round(frame["x"] * scale), dock[1] - round(frame["y"] * scale),
                    round(frame["width"] * scale), round(frame["height"] * scale)]
            rect = place.from_page(drawn, work, scale, dock)
            win32.bring_back(tip.hwnd, rect)
            if not getattr(tip, "shown_before", False):
                win32.show(tip.hwnd)  # pywebview never shows a HUD window itself (patch.py): the first show is ours.
                tip.shown_before = True
            win32.to_front(tip.hwnd)
            tip.visible = True

    def hide_tip(self, owner=None):
        """Put the tooltip window away (cloaked and off-screen, never hidden: win32.put_away); with owner, only if the
        tooltip is that dock's."""
        tip = self.tip_window
        with self.lock:
            if owner is not None and (self.tip_on is None or self.tip_on[0] is not owner):
                return
            self.tip_on = None
            if tip is not None and tip.visible and tip.hwnd:
                win32.put_away(tip.hwnd)
                tip.visible = False

    # The menu window (MENU_DOCK).

    def menu_view(self, window, message):
        """A dock's page says which of its menus is open (node, with its state: pick, confirm, armed, motion; and its
        element's and the dock's boxes and the title bar's bottom in the frame it drew in, page px) or none (node
        null). It is drawn in the menu window from the dock's model, so the dock's own window never moves, grows or is
        drawn again for it. A dock saying none takes away only its own menu."""
        menu, node = self.menu_window, message.get("node")
        if menu is None:
            return
        model = window.model or {}
        boxes = all(isinstance(message.get(k), list) and len(message[k]) == 4 and all(
            isinstance(v, (int, float)) and not isinstance(v, bool) for v in message[k]) for k in ("key", "dock"))
        bar = message.get("bar")
        states = {k: message.get(k) for k in MENU_STATES}
        if not (isinstance(node, str) and node in (model.get("menus") or {}) and node in (model.get("nodes") or {})
                and boxes and (bar is None or isinstance(bar, (int, float)) and not isinstance(bar, bool))
                and all(v is None or isinstance(v, str) for v in states.values())
                and message.get("motion") in (None, "enter", "leave")
                and window.frame and message.get("frame") == window.frame and window.visible):
            self.hide_menu(window)
            return
        picked = next((e for s in model["menus"][node]["sections"] for e in s["entries"]
                       if e["id"] == states.get("pick") and "apps" in e), None)
        self.want_apps((window.node_id, node, picked["id"]) if picked else None)
        view = dict(model.get("view") or {})
        view.update(states, frame=window.frame, menu=node, menu_motion=message.get("motion"),
                    menu_at={"key": message["key"], "dock": message["dock"], "bar": bar})
        drawn_model = {**model, "view": view}
        with self.lock:  # Asked and handed over in one order, so the newest ask is the model drawn last.
            if self.menu_on is not None and self.menu_on[0] is not window:
                self._shut_menu_of(self.menu_on[0])  # Another part's menu takes the window: the first one has shut.
            held = self.key_field
            if held is not None and (held[0] is not window or held[1] != node):
                self.key_field = None  # Another menu shows: the field the owner opened went.
            elif held is not None and states.get("field") == held[2]:
                held[3] = True  # The dock's page shows it open.
            elif held is not None and held[3]:
                self.key_field = None  # Shown open, now shut.
            self.menu_on = (window, node, window.frame)
            if window.hwnd:
                menu.follow_scale(win32.scale(window.hwnd))
            again = not menu.draw(drawn_model) and menu.drawn
        if again:
            self.show_menu(menu.drawn)  # Drawn already for this menu where it is: shown again as it was.
        self.watch_escape()

    def _menu_message(self, window, message, kind, turn):
        """The menu window's page: ready, drawn, down (the owner's press bound to its mouse-down, as on a dock), choose (an
        entry: it acts as the owner only on his real click in this window, for the dock whose menu shows and only on that
        menu) and menu_state (what only changes the menu: handed to that dock's page, the menu's owner)."""
        try:
            if kind == "ready":
                with window.lock:
                    window.sent = window.paged = None
                window.ready.set()
            elif kind == "drawn" and all(isinstance(message.get(k), (int, float)) and not isinstance(message.get(k), bool)
                                         for k in ("x", "y", "width", "height")):
                window.drawn = message
                self.show_menu(message)
            elif kind == "down":
                self.bind_press(window, message, turn.late)
                turn.done()
            elif kind == "field":  # Its text fields (Rename, Add an app's search) take the keyboard as a dock's do.
                window.field(message.get("on") is True)
            elif kind == "focus":
                window.page_focus()
            elif kind == "blur":
                window.page_blur()
            elif kind == "field_open":  # the owner's click on a Rename line: its field opens (key_commit).
                real = not turn.late and self.by_owner(window, message)
                turn.done()
                self.open_field(window, message, real)
            elif kind == "choose" and message.get("key") is True:  # A Rename field's Enter, Tab or blur.
                turn.done()
                with self.lock:
                    on, armed = self.menu_on, self.key_field
                    ok = on is not None and armed is not None and \
                        tuple(armed[:3]) == (on[0], message.get("node"), message.get("entry"))
                    if ok:
                        self.key_field = None  # One commit per opening.
                if not ok or not on[0].visible:
                    self.log(f"{window.node_id}: choose by a key ignored: {message.get('entry')!r} is not a Rename "
                             "field the owner's click opened")
                else:
                    self.choose(on[0], message, window.model, by_key=True)
                    # Committed: its field turns back into its line (Synapse_Overlay's Rename), so it never shows a
                    # field that no longer commits; another commit needs his click on that line again.
                    said = json.dumps({"node": on[1], "field": None}, ensure_ascii=True)
                    on[0].jobs.put(("js", f"window.synapseHud && window.synapseHud.menuState({said})"))
            elif kind == "choose":
                with self.lock:
                    on = self.menu_on
                pressed = window.press[2] if window.press else None  # When Raw Input saw the press.
                real = not turn.late and self.by_owner(window, message)
                turn.done()
                if not real:
                    self.log(f"{window.node_id}: choose ignored: not the owner's own mouse click on this menu")
                elif on is None or message.get("node") != on[1] or not on[0].visible:
                    self.log(f"{window.node_id}: choose ignored: {message.get('node')!r} is not the menu showing")
                else:
                    if pressed is not None:
                        self.note_cause(pressed, f"the owner's choose on {on[0].node_id}'s menu")
                    self.choose(on[0], message, window.model)  # As the menu window drew it.
                    self.done_cause()
            elif kind == "menu_state":
                with self.lock:
                    on = self.menu_on
                said = {"close": True} if message.get("close") is True else \
                    {k: message[k] for k in RELAYED if isinstance(message.get(k), str)}
                if on is None or message.get("node") != on[1] or len(said) != 1:
                    return
                said["node"] = on[1]
                on[0].jobs.put(("js", "window.synapseHud && window.synapseHud.menuState("
                                f"{json.dumps(said, ensure_ascii=True)})"))
        except Exception:  # noqa: BLE001 - logged; the page carries on.
            self.log(f"{window.node_id}: {kind}: {traceback.format_exc(limit=4)}")

    def open_field(self, menu_window, message, real):
        """the owner's real click on a key_commit field's line in the menu window (Rename): its field opens on the dock's
        page and is the one field whose Enter, Tab or blur may commit (the owner, 19 November 2026: Rename alone commits
        on Enter, Tab or blur). Anything else, or a click that was not his, opens nothing."""
        with self.lock:
            on = self.menu_on
        node, entry = message.get("node"), message.get("entry")
        menu = ((menu_window.model or {}).get("menus") or {}).get(node) if on is not None and node == on[1] else None
        drawn = next((e for s in (menu or {}).get("sections", []) for e in s["entries"] if e["id"] == entry), None)
        if not real or drawn is None or drawn.get("entry_type") != "field" or not drawn.get("key_commit"):
            self.log(f"{menu_window.node_id}: field_open ignored: not the owner's own click on a Rename line showing")
            return
        with self.lock:
            self.key_field = [on[0], node, entry, False]  # False until the dock's page says it shows open.
        said = json.dumps({"node": node, "field": entry}, ensure_ascii=True)
        on[0].jobs.put(("js", f"window.synapseHud && window.synapseHud.menuState({said})"))

    def show_menu(self, drawn):
        """The menu window's page drew: if it drew the newest menu asked for, and its dock still shows where the page
        measured its element, the window goes where the page put the menu in that dock's frame (as place.from_page
        puts a dock's box), above the docks, without activation; the ask surface stays above it."""
        menu = self.menu_window
        with self.lock:
            on = self.menu_on
            if on is None or menu is None or not menu.hwnd or drawn.get("seq") != menu.seq or drawn.get("node") != on[1]:
                return
            owner, _node, frame = on
            if not (owner.visible and owner.dock and owner.frame == frame == drawn.get("frame") and owner.hwnd):
                return
            scale = win32.scale(owner.hwnd)
            dock = owner.dock
            work = [dock[0] - round(frame["x"] * scale), dock[1] - round(frame["y"] * scale),
                    round(frame["width"] * scale), round(frame["height"] * scale)]
            rect = place.from_page(drawn, work, scale, dock)
            win32.bring_back(menu.hwnd, rect)
            if not getattr(menu, "shown_before", False):
                win32.show(menu.hwnd)  # pywebview never shows a HUD window itself (patch.py): the first show is ours.
                menu.shown_before = True
            win32.to_front(menu.hwnd)
            menu.visible = True
            ask = self.ask_window
            if ask is not None and ask.visible and ask.hwnd:
                win32.to_front(ask.hwnd)  # The ask surface stays above every other window.

    def hide_menu(self, owner=None):
        """Put the menu window away (cloaked and off-screen, never hidden: win32.put_away); with owner, only if the
        menu is that dock's."""
        menu = self.menu_window
        with self.lock:
            if owner is not None and (self.menu_on is None or self.menu_on[0] is not owner):
                return
            self.menu_on = None
            self.key_field = None  # Its Rename field went with it.
            if menu is not None and menu.visible and menu.hwnd:
                win32.put_away(menu.hwnd)
                menu.visible = False
        self.want_apps(None)  # An Add an app list shut with its menu.
        if menu is not None:
            menu.let_go_keys()  # A field there may have had the keyboard: it goes back to the window that had it.

    def container_value(self, window, message):
        """the owner's value in a field of an agent's container (core/containers.py set_value): kept on the item, which a
        command button binds at his click; one that does not fit the field is refused and logged."""
        node = self._own_node(window, message.get("node"))
        if node is None or self.containers is None or not self.containers.is_container(node["parent_id"]):
            return
        try:
            self.containers.set_value(node["id"], message.get("value"))
        except Exception as e:  # noqa: BLE001 - logged; the field keeps what is stored.
            self.log(f"{window.node_id}: value for {node['id']} refused: {type(e).__name__}: {str(e)[:200]}")

    def _own_node(self, window, node_id):
        """The node, if it is one the window drew (a page speaks only for what it shows)."""
        model = window.model
        if not isinstance(node_id, str) or not model or node_id not in model["nodes"]:
            return None
        return self.store.get(node_id)

    def choose(self, window, message, drawn_model=None, by_key=False):
        """An entry of a menu of window's dock, as drawn from drawn_model (the menu window's: what the owner saw), else
        from the model last handed to the dock's page. by_key: a Rename field's Enter, Tab or blur (key_commit)."""
        model = window.model if drawn_model is None else drawn_model
        node_id, entry_id = message.get("node"), message.get("entry")
        node = self.store.get(node_id) if isinstance(node_id, str) and model and node_id in model["nodes"] \
            and self._own_node(window, node_id) else None
        menu = (model or {}).get("menus", {}).get(node["id"]) if node else None
        drawn = next((e for s in (menu or {}).get("sections", []) for e in s["entries"] if e["id"] == entry_id), None)
        if drawn is None:
            return
        option = message.get("option")
        if "options" in drawn and option not in [o["id"] for o in drawn["options"]]:
            self.log(f"{window.node_id}: chose {entry_id} for {node['id']}: {option!r} is not in the list it drew")
            return  # A picker runs only for an entry of the list the page was given.
        entry = self.store.get(entry_id)
        f = entry["fields"]
        if by_key and not (f.get("entry_type") == "field" and f.get("key_commit") and f.get("fills")):
            self.log(f"{window.node_id}: chose {entry_id} for {node['id']} by a key: refused, only Rename commits so")
            return
        if f.get("unlocked_only") and self.tree.locked(node["id"]):
            self.log(f"{window.node_id}: chose {entry_id} for {node['id']}: refused, the dock is locked")
            layers = drawing._layers(self.store, self.tree, node)
            said = next((x["fields"]["locked_note"] for x in reversed(layers) if x["fields"].get("locked_note")), None)
            if said:  # Its menu's refusal words (Synapse_Overlay: the dock is locked: unlock it first).
                with self.lock:
                    self.menu_notes[node["id"]] = said
                self.dirty.set()
            return  # Drawn before the lock: a locked dock allows only what Synapse_Overlay's lock allows.
        offered = drawing.menu(self.store, self.tree, node["id"], self.current_view()) or {"sections": []}
        if not any(e["id"] == entry_id for s in offered["sections"] for e in s["entries"]):
            self.log(f"{window.node_id}: chose {entry_id} for {node['id']}: refused, not offered now (its program's "
                     "state or edit mode changed since it was drawn)")
            return
        if "options" in drawn:  # A line acts as its words said (the Docks list's Open or Close), as the overlay's
            # line sends the act it names: one drawn before its dock opened or closed does nothing.
            now = next((e for s in offered["sections"] for e in s["entries"] if e["id"] == entry_id), {})
            was = next(o for o in drawn["options"] if o["id"] == option)
            if was not in now.get("options", []):
                self.log(f"{window.node_id}: chose {entry_id} ({option}) for {node['id']}: refused, the line said "
                         f"{was.get('state') or was.get('label')!r} and is not that now")
                return
        given = None
        if f.get("fills"):  # A field's text, saved by its check icon: what the behaviour is given as that input.
            text = message.get("value")
            if not isinstance(text, str) or len(text) > f.get("max_length", 200):
                self.log(f"{window.node_id}: chose {entry_id} for {node['id']}: its text is not one the field takes")
                return
            given = {f["fills"]: text}
        with self.lock:
            self.menu_notes.pop(node["id"], None)  # Each choice on a menu clears its note (Synapse_Overlay docks.py).
        self.dirty.set()
        if f.get("setting") and f.get("entry_type") == "slider":
            value = on_step(message.get("value"), f)
            if value is None:
                self.log(f"{window.node_id}: chose {entry_id} for {node['id']}: {message.get('value')!r} is not one of "
                         "its steps")
                return
            self.set_setting(node["id"], f["setting"], value)
            self.log(f"{window.node_id}: set {f['setting']} on {node['id']} to {value}")
        elif f.get("setting") and f.get("entry_type") == "choice":  # One of its options (Behaviour): kept as it is.
            self.set_setting(node["id"], f["setting"], option)
            self.log(f"{window.node_id}: set {f['setting']} on {node['id']} to {option}")
        elif f.get("setting") and f.get("entry_type") == "toggle":
            now = drawing._at(self.settings(node["id"]), f["setting"])
            values = f.get("values")  # A toggle over a setting that is not true or false: its on and off values.
            if values:
                self.set_setting(node["id"], f["setting"], values["off"] if now == values["on"] else values["on"])
            else:
                self.set_setting(node["id"], f["setting"], not now)
        elif f.get("behaviour") and f.get("asks_file"):
            self.ask_file(window, node["id"], entry_id, f)
        elif f.get("behaviour"):
            choice = option if "options" in drawn else None
            run = self.behaviours.run(OWNER, entry_id, subject=node["id"], choice=choice, given=given)
            self.programs_now.set()
            self.menu_ran(node["id"], f, run)
            result = (run.get("result") or {}) if run.get("state") == "done" else {}
            runs, entry = result.get("runs"), None
            if isinstance(runs, dict) and runs.get("run_id"):
                entry = self.store.get(runs["entry"])
            if entry is not None:  # A new dock filling itself (Make's most used): its own menu's note says so.
                ran = self.behaviours.runs.get(runs["run_id"]) or {"run_id": runs["run_id"], "state": runs["state"]}
                self.menu_ran(result["dock"], entry["fields"], ran)
            picked = f" ({choice})" if choice else ""
            self.log(f"{window.node_id}: chose {entry_id}{picked} for {node['id']}: {run.get('state')} "
                     f"{run.get('error') or ''}".rstrip())

    def ask_file(self, window, node_id, entry_id, f):
        """An entry that asks the owner for a file first (asks_file: Browse): Windows' open-file dialog, opened by his own
        click and owned by the dock's window so it shows above the docks, on a thread of its own; the file he picks is
        given to the entry's behaviour as its fills input, run as his choice from that menu. Cancelled: nothing."""
        spec = f["asks_file"]
        with self.lock:
            if self.browsing:
                self.log(f"{window.node_id}: chose {entry_id}: an open-file dialog is open already")
                return
            self.browsing = True
        owner = window.hwnd

        def ask():
            try:
                path = self.browse_file(spec["title"], spec["filters"], owner)
            except Exception:  # noqa: BLE001 - logged; nothing runs.
                self.log(f"{window.node_id}: {entry_id}: the open-file dialog failed: {traceback.format_exc(limit=2)}")
                path = None
            finally:
                with self.lock:
                    self.browsing = False
            if not path:
                self.log(f"{window.node_id}: chose {entry_id} for {node_id}: no file picked")
                return
            try:
                run = self.behaviours.run(OWNER, entry_id, subject=node_id, given={spec["fills"]: path})
            except (NotFound, StoreError) as e:  # The entry or dock went while the dialog was open.
                self.log(f"{window.node_id}: chose {entry_id} for {node_id}: {e}")
                return
            self.menu_ran(node_id, f, run)
            self.log(f"{window.node_id}: chose {entry_id} for {node_id} with a file: {run.get('state')} "
                     f"{run.get('error') or ''}".rstrip())
        threading.Thread(target=ask, daemon=True, name="open-file").start()

    def menu_ran(self, node_id, f, run):
        """A run from node_id's menu: its note line says the entry's working words while it runs, then its refusal or
        what it said (a result's said), as Synapse_Overlay's dock note does; a run that ends saying nothing clears it."""
        state, run_id = run.get("state"), run.get("run_id")
        with self.lock:
            if state in TERMINAL:
                self._menu_said(node_id, run)
            elif run_id:
                self.menu_runs[run_id] = node_id
                if f.get("working"):
                    self.menu_notes[node_id] = f["working"]
                now = self.behaviours.runs.get(run_id) or {}
                if now.get("state") in TERMINAL and self.menu_runs.pop(run_id, None):  # It ended meanwhile.
                    self._menu_said(node_id, now)
        self.dirty.set()

    def _menu_said(self, node_id, run):
        said = run.get("error") if run.get("state") == "failed" else (run.get("result") or {}).get("said")
        if isinstance(said, str) and said:
            self.menu_notes[node_id] = said[:300]
        else:
            self.menu_notes.pop(node_id, None)

    def menu_run(self, owner, event):
        """A run's report (Behaviours' events): one a menu started that has ended says so on that menu's note line."""
        if event.get("type") != "run" or event.get("state") not in TERMINAL:
            return
        with self.lock:
            node_id = self.menu_runs.pop(event.get("run_id"), None)
            if node_id is None:
                return
            self._menu_said(node_id, event)
        self.dirty.set()

    def want_apps(self, key):
        """An Add an app list opened (key: dock window id, menu node, entry id): the Start menu's apps are read afresh,
        on a thread of their own, as Synapse_Overlay's op add lists them each time the picker opens; key None (the list
        shut, or its menu) lets the list go."""
        with self.lock:
            if key == self.apps_for:
                return
            self.apps_for = key
            if key is None:
                if self.apps_list is None:
                    return
                self.apps_list = None
            else:
                self.apps_n += 1
                self.apps_list = {"n": self.apps_n, "state": "loading"}
        self.dirty.set()
        if key is None:
            return

        def read():
            try:
                got = {"state": "ready", "list": [{"id": a["id"], "label": a["name"]} for a in self.start_apps()]}
            except Exception as e:  # noqa: BLE001 - said in the list (its failed words).
                got = {"state": "failed", "reason": str(e)[:200]}
            with self.lock:
                if self.apps_for != key:
                    return  # Shut, or opened again, while it was read.
                self.apps_n += 1
                self.apps_list = {"n": self.apps_n, **got}
            self.dirty.set()
        threading.Thread(target=read, daemon=True, name="start-apps").start()

    def service_act(self, window, node, message):
        """the owner's click on a control of a service list's line: the line must still be the one drawn at that place
        with that name, and still offer that control (Synapse_Overlay control.py _named, services_run.act); then its
        behaviour runs for the service on that line. A refusal, now or from the run, is the list's notice."""
        words = node["fields"]["words"]
        self.notices.pop(node["id"], None)  # Each click in the list clears its last refusal.
        drawn = (((window.model or {}).get("view") or {}).get("values") or {}).get(node["id"]) or {}
        lines, row, label, act = drawn.get("lines") or [], message.get("row"), message.get("label"), message.get("act")
        now = self.runner.lines(node) if self.runner is not None else []
        ok_row = isinstance(row, int) and not isinstance(row, bool) and 0 <= row < min(len(lines), len(now))
        reason, run = None, None
        if not ok_row or lines[row]["label"] != label or now[row]["label"] != label or now[row]["id"] != lines[row]["id"]:
            reason = words["changed"]
        elif act not in [a["id"] for a in now[row]["acts"]]:
            names = {a["id"]: a["label"] for a in node["fields"]["acts"]}
            reason = fill(words["not_offered"], name=label, act=names.get(act, str(act)[:20]))
        else:
            behaviour = next(a["behaviour"] for a in node["fields"]["acts"] if a["id"] == act)
            run = self.behaviours.run(OWNER, behaviour, choice=now[row]["id"])
            if run.get("state") == "failed":
                reason = run.get("error") or ""
        if reason is not None:
            self.notices[node["id"]] = fill(words["refused"], reason=reason)
        self.log(f"{window.node_id}: {act} {label}: " + (f"refused: {reason}" if reason is not None else
                                                          str(run.get("state"))))
        self.dirty.set()

    def _monitor_state(self, dock_id):
        """The stack monitor panel's own state in dock_id (its logs cards' filters and frozen lines, a detail shown),
        as the page build reads it."""
        views = [n["id"] for n in self.store.nodes("monitor_view") if n["parent_id"] == dock_id]
        return self.monitor_ui.setdefault(views[0], {}) if views else {}

    def monitor_act(self, window, node, message):
        """the owner's click on a stack monitor control (Synapse_Overlay monitor.py click), checked against what is drawn
        now. A row's control (Restart, Unload, Show, Logs): the row must still be the one drawn at that place on that
        card with that name, and still offer that control, read from the sampler's values now. A card's (Connect,
        Open T3, Check, Apply the filter) or a detail's (Open T3, Back): the card must offer it. Restart and Unload run
        the card's behaviour with the row's service, which the monitor's rules ask the owner about first. What happens is
        the panel's notice."""
        from synapse_hud.core import monitor as monitor_mod
        words = node["fields"]["words"]
        state = self.monitor_ui.setdefault(node["id"], {})
        card_id, row, label, act = (message.get(k) for k in ("card", "row", "label", "act"))
        card = self.store.get(card_id) if isinstance(card_id, str) else None
        f = (card or {}).get("fields") or {} if (card or {}).get("kind") == "monitor_card" else {}
        reason, run, said = None, None, None
        if act == "back" and row is None:
            state.pop("detail", None)
        elif row is None:  # A card's heading control, or the detail's.
            detail = state.get("detail") if (state.get("detail") or {}).get("card") == card_id else None
            spec = next((a for a in f.get("acts", []) + ((f.get("detail") or {}).get("acts", []) if detail else [])
                         if a["id"] == act), None)
            if spec is None:
                reason = words["changed"]
            elif spec.get("filter"):
                reason = self._monitor_filter(state, card, message.get("values"))
            elif spec.get("reads"):
                if self.sampler.read_now(spec["reads"]):  # Said until that read lands (monitor.py _stray_check).
                    said = words["checking"]
                    state["reading"] = (spec["reads"], time.time())
            elif spec.get("settings"):
                views = self.store.nodes("settings_view")
                if not views:
                    reason = words["changed"]
                else:
                    self.behaviours.view.open(views[0]["parent_id"], beside=views[0]["parent_id"],
                                              focus=f"settings.{spec['settings']}")
            else:
                given = None
                if spec.get("expand"):  # Its program under this PC's own folders (%LOCALAPPDATA%).
                    inputs = (self.store.get(spec["behaviour"]) or {}).get("fields", {}).get("inputs") or {}
                    given = {k: os.path.expandvars(v) for k, v in inputs.items() if isinstance(v, str) and "%" in v}
                run = self.behaviours.run(OWNER, spec["behaviour"], given=given or None)
                if run.get("state") == "failed":
                    reason = run.get("error") or ""
                elif run.get("state") == "done" and spec.get("expand"):
                    said = fill(words["opening"], label=spec["label"].removeprefix("Open ").strip())
        else:
            drawn = ((window.model or {}).get("monitor") or {}).get("tabs") or []
            snapshot = self.sampler.snapshot()
            now = monitor_mod.page(self.store, node, snapshot, ui=state).get("tabs") or []

            def rows(tabs):
                c = next((c for t in tabs for c in t["cards"] if c["id"] == card_id), None)
                return [r for b in (c or {}).get("blocks", []) for r in b.get("rows", [])]
            was, is_now = rows(drawn), rows(now)
            spec = next((a for a in (f.get("rows") or {}).get("acts", []) if a["id"] == act), None)
            ok = isinstance(row, int) and not isinstance(row, bool) and 0 <= row < min(len(was), len(is_now))
            if spec is None or not ok or was[row]["label"] != label or is_now[row]["label"] != label \
                    or was[row].get("key") != is_now[row].get("key"):
                reason = words["changed"]
            elif act not in [a["id"] for a in is_now[row].get("acts", [])]:
                reason = fill(words["not_offered"], name=label, act=spec["label"])
            elif spec.get("detail"):
                state["detail"] = {"card": spec["detail"], "key": is_now[row]["key"]}
            elif spec.get("logs"):  # The Logs tab (the page shows it) on this service's log.
                item = next((i for i in ((snapshot.get(f["rows"]["source"]) or {}).get("value") or {}).get(
                    "items") or [] if i.get("id") == is_now[row]["key"]), {})
                kept = state.setdefault("filter", {}).setdefault(spec["logs"], {})
                kept.update(source=item.get("name") or label, paused=False)
                (state.get("frozen") or {}).pop(spec["logs"], None)
            else:
                run = self.behaviours.run(OWNER, spec["behaviour"], choice=is_now[row]["key"])
                if run.get("state") == "failed":
                    reason = run.get("error") or ""
                elif run.get("state") == "waiting":
                    said = fill(words["asked"], act=spec["label"].lower(), name=label)
        if reason is not None:
            said = fill(words["refused"], reason=reason)
        if said is not None:
            self.notices[node["id"]] = (time.monotonic(), said)
        else:
            self.notices.pop(node["id"], None)  # Each click in the panel clears its last line.
        self.log(f"{window.node_id}: {act} {label or card_id}: " + (
            f"refused: {reason}" if reason is not None else str((run or {}).get("state") or "done")))
        self.dirty.set()

    def _monitor_filter(self, state, card, values):
        """Apply the filter on a logs card (Synapse_Overlay monitor.py _filter): a source, a level, search text of at
        most the card's search_max and pause on or off; pausing keeps the lines on screen now. Why not, or None."""
        from synapse_hud.core import monitor as monitor_mod
        spec = card["fields"].get("logs")
        values = values if isinstance(values, dict) else {}
        source, level = values.get("source", "all"), values.get("level")
        search, paused = values.get("search", ""), values.get("paused", False)
        if spec is None or set(values) - {"source", "level", "search", "paused"} or level not in readers.LEVELS \
                or not isinstance(search, str) or len(search) > spec["search_max"] or not isinstance(paused, bool) \
                or not isinstance(source, str) or len(source) > 40:
            return f"a source, a level, search text of at most {(spec or {}).get('search_max', 0)} characters and " \
                   f"pause on or off"
        default = self.tree.settings(card["id"])["values"].get("log_level") or readers.LEVELS[1]
        filters, frozen = state.setdefault("filter", {}), state.setdefault("frozen", {})
        was = filters.get(card["id"]) or {}
        filters[card["id"]] = {"source": source, "level": level, "search": search, "paused": paused,
                               "default": default}
        if not paused:
            frozen.pop(card["id"], None)
        elif not was.get("paused") or card["id"] not in frozen:  # Paused now: the lines on screen stay as they are.
            got = self.sampler.snapshot().get(spec["source"]) or {}
            frozen[card["id"]] = monitor_mod.log_lines(spec, got.get("value"), got.get("why"), source, level, search)
        return None

    def camera_act(self, window, node, message):
        """the owner's click on a control of a Cameras panel line (Synapse_Overlay control.py _named and _camera_act): the
        line must still be the one drawn at that place with that name, and its camera must still offer that control;
        then the control's behaviour runs for that camera. A refusal, now or from the run, is the panel's notice."""
        words = node["fields"]["words"]
        self.notices.pop(node["id"], None)  # Each click in the panel clears its last refusal.
        drawn = (((window.model or {}).get("view") or {}).get("values") or {}).get(node["id"]) or {}
        items = (drawn.get("lines") or {}).get("items") or []
        row, label, act = message.get("row"), message.get("label"), message.get("act")
        reason, run = None, None
        if not (isinstance(row, int) and not isinstance(row, bool) and 0 <= row < len(items)) \
                or items[row]["label"] != label:
            reason = words["changed"]
        else:
            camera_id = items[row]["id"]
            now = next((i for i in self.cameras.lines(node)["items"] if i["id"] == camera_id), None)
            if now is None or act not in [a["id"] for a in now["acts"]]:
                reason = fill(words["not_offered"], act=str(act)[:20])
            else:
                behaviour = next(a["behaviour"] for a in node["fields"]["acts"] if a["id"] == act)
                run = self.behaviours.run(OWNER, behaviour, choice=camera_id)
                if run.get("state") == "failed":
                    reason = run.get("error") or ""
        if reason is not None:
            self.notices[node["id"]] = fill(words["refused"], reason=reason)
        done = (run or {}).get("result") or {}
        self.log(f"{window.node_id}: {act} {label}: " + (f"refused: {reason}" if reason is not None else
                                                          str(done.get("status") or run.get("state"))))
        self.dirty.set()

    def camera_window_act(self, window, node, message):
        """the owner's Start or Stop in a camera window's title bar: only the one the window offers now runs, by its
        behaviour (camera.window on the view's camera)."""
        act = message.get("act")
        running = self.cameras.window_view(node)["running"] if self.cameras is not None else False
        offered = "stop" if running else "start"
        spec = next((a for a in node["fields"]["acts"] if a["id"] == act), None)
        if spec is None or act != offered:
            self.log(f"{window.node_id}: {str(act)[:20]!r} refused: not offered now ({offered} is)")
            self.dirty.set()
            return
        run = self.behaviours.run(OWNER, spec["behaviour"])
        self.log(f"{window.node_id}: {act}: {run.get('state')} {run.get('error') or ''}".rstrip())
        self.dirty.set()

    def screen_act(self, window, node, message):
        """the owner's click on a switch of a Screens panel card (Synapse_Overlay control.py click, op set on screen.<n>):
        the card must still be the one drawn at that place with that screen's name, and must have drawn that switch;
        then the list's behaviour sets it for that screen. A refusal, now or from the run, is the panel's notice."""
        words = node["fields"]["words"]
        self.notices.pop(node["id"], None)  # Each click in the panel clears its last refusal.
        drawn = (((window.model or {}).get("view") or {}).get("values") or {}).get(node["id"]) or {}
        cards = (drawn.get("lines") or {}).get("cards") or []
        row, label, field, value = message.get("row"), message.get("label"), message.get("act"), message.get("value")
        reason, run = None, None
        if not (isinstance(row, int) and not isinstance(row, bool) and 0 <= row < len(cards)) \
                or cards[row]["name"] != label:
            reason = words["changed"]
        elif field not in [s["field"] for s in cards[row]["switches"]]:
            reason = fill(words["not_here"], field=str(field)[:48])
        elif type(value) is not bool:
            reason = words["not_bool"]
        else:
            run = self.behaviours.run(OWNER, node["fields"]["behaviour"],
                                      given={"screen": label, "field": field, "on": value})
            if run.get("state") == "failed":
                reason = run.get("error") or ""
        if reason is not None:
            self.notices[node["id"]] = fill(words["refused"], reason=reason)
        done = (run or {}).get("result") or {}
        self.log(f"{window.node_id}: {field} {label}: " + (f"refused: {reason}" if reason is not None else
                                                            str(done.get("status") or run.get("state"))))
        self.dirty.set()

    def live_rows(self):
        """{live setting id: its rows now} (REQ-0046), as plain data, so a change to them builds the window again."""
        out = {}
        for s in self.store.nodes("setting"):
            if "live" in s["fields"] and s["fields"]["live"] in self.registry.live:
                try:
                    out[s["id"]] = self.registry.rows(s)
                except Exception as e:  # noqa: BLE001 - one group's code failing never stops the window drawing.
                    self.log(f"settings: {s['id']} could not be drawn: {type(e).__name__}: {str(e)[:200]}")
        return out

    def sync_override(self):
        """The override's standing warning (hud.override) open while the override is on, shut while it is off."""
        if self.modes is None or self.store.get(OVERRIDE_DOCK) is None:
            return
        try:
            on = self.modes.state()["override_on"]
        except ValueError as e:
            self.log(f"modes: {str(e)[:200]}")
            return
        if on and not self.view.is_open(OVERRIDE_DOCK):
            self.view.open(OVERRIDE_DOCK, beside=OVERRIDE_DOCK)
            self.log("override on: its standing warning shown")
        elif not on and self.view.is_open(OVERRIDE_DOCK):
            self.view.close(OVERRIDE_DOCK)
            self.log("override off: its standing warning shut")

    def notice_run(self, run):
        """A resumed run that failed (checked again on the owner's Approve): said on its service list, or for a mode
        change at the settings window's top, as is a mode delete whose after-check found the mode still there (in the
        mode list's words, still_there)."""
        node = self.store.get(run.get("element") or "") if run else None
        if node is not None and node["kind"] == "mode_list":
            done = run.get("result") if run.get("state") == "done" else None
            if run.get("state") == "failed":
                said = str(run.get("error") or "")
            elif isinstance(done, dict) and done.get("result") == "still_there":
                said = fill(node["fields"]["words"]["still_there"], mode=done.get("name") or done.get("mode_id"),
                            reason=done.get("reason") or "")
            else:
                return
            views = self.store.nodes("settings_view")
            if views:
                self.refusals += 1
                self.notices[views[0]["parent_id"]] = {"text": said[:600], "n": self.refusals}
                self.dirty.set()
            return
        if node is not None and node["kind"] == "service_list" and run.get("state") == "failed":
            self.notices[node["id"]] = fill(node["fields"]["words"]["refused"], reason=run.get("error") or "")
            self.dirty.set()
        elif node is not None and node["kind"] == "monitor_view" and run.get("state") in ("failed", "cancelled"):
            said = fill(node["fields"]["words"]["refused"], reason=run.get("error") or run.get("state"))
            self.notices[node["id"]] = (time.monotonic(), said)
            self.dirty.set()

    def control(self, window, message):
        control = message.get("control")
        if control == "lock":
            locked = (self.settings(window.node_id).get("frame") or {}).get("locked")
            self.set_setting(window.node_id, "frame.locked", not locked)
        elif control == "close" and self._opened_dock(window.node_id):
            self.view.close(window.node_id)  # The settings window's x: shut until its button opens it (cog.dismiss).
            self.log(f"{window.node_id}: closed by its x")
            if window.node_id == OVERRIDE_DOCK and self.modes is not None:  # Closing the warning: the override off.
                self.modes.override_now(False)
                self.log("override off: the owner closed its warning")
            elif self.approvals is not None:  # A bypass warning closed: that client back to ask.
                caller = self.approvals.warning_closed(window.node_id)
                if caller is not None:
                    self.log(f"bypass off for {caller}: the owner closed its warning")
        elif control == "close" and self.containers is not None and self.containers.is_container(window.node_id):
            self.containers.dismiss(window.node_id)  # An agent's container: it goes and its owners hear it closed.
            self.log(f"{window.node_id}: an agent's container closed by its x")
        elif control == "close":  # Kept closed across restarts until Docks opens it (Synapse_Overlay docks.dismiss).
            try:
                set_shown(self.store, self.view, window.node_id, "close")
                self.log(f"{window.node_id}: closed by its x; Docks opens it again")
            except CapabilityError as e:
                self.log(f"{window.node_id}: close refused: {e}")
        elif control == "add_app":  # An empty dock's + out of edit mode (Synapse_Overlay panel.html:1527-1531).
            if not drawing.empty_key(self.store, self.tree, window.node_id):
                self.log(f"{window.node_id}: + refused: the dock is not one of the owner's empty docks")
            elif self.tree.locked(window.node_id):
                self.log(f"{window.node_id}: + refused: the dock is locked")
            elif not self.view.edit:
                self.view.set_edit("on")  # On, never a toggle: the page opens Add an app once it draws edit mode.
                self.log(f"{window.node_id}: + turned edit mode on")

    SETTING_KEYS = ("op", "value", "field", "row", "label", "fields", "act", "text", "key", "seen")

    def setting(self, window, message):
        """the owner's change in the settings window (only after by_owner found his real click): the setting must be one
        the page drew there; the registry checks and stores it, and a refusal is said at the window's top until the
        next change or opening, as Synapse_Overlay's cog.click does (cog.py:553-566)."""
        node = self._own_node(window, message.get("node"))
        drawn = ((window.model or {}).get("settings") or {}).get("settings") or []
        target = message.get("setting")
        if node is None or node["kind"] != "settings_view" or target not in drawn:
            self.log(f"{window.node_id}: setting {str(target)[:60]!r} is not one this window drew")
            return
        change = {k: message[k] for k in self.SETTING_KEYS if k in message}
        if change.get("op") == "set" and "field" in change and change["field"] is None:
            change.pop("field")
        try:
            self.registry.displays = self.displays()
            self.registry.apply(target, change)
        except SettingsError as e:
            self.refusals += 1  # Each refusal draws afresh, so a control moved to a refused value goes back.
            self.notices[window.node_id] = {"text": f"{e}", "n": self.refusals}
            self.log(f"{window.node_id}: {target} {change.get('op')}: refused: {e}")
            self.dirty.set()
            return
        self.notices.pop(window.node_id, None)
        self.epoch += 1  # A secret is saved outside the store, and the models read whether one is set.
        self.log(f"{window.node_id}: {target} {change.get('op')}: saved")
        self.dirty.set()

    def layout_act(self, window, message):
        """the owner's click on a control of the Layout panel (Synapse_Overlay control.py click): the control, line and
        label must be as drawn and as they are now, and the act one that line offers; then the act's behaviour runs for
        the layout the line names. A refusal is the panel's notice ("Not done: <reason>") until the next click there."""
        node = self._own_node(window, message.get("node"))
        if node is None or node["kind"] != "layout_list":
            self.log(f"{window.node_id}: act on {str(message.get('node'))[:60]!r}: not a layout list this window drew")
            return
        f, words = node["fields"], node["fields"]["words"]
        control, index, label, act = (message.get(k) for k in ("control", "row", "label", "act"))
        drawn = (window.model or {}).get("layouts") or {"groups": []}
        now = layouts.page(self.store, words)
        reason, run = None, None
        if not (layouts.has(drawn, control) and layouts.has(now, control)):
            reason = words["gone"]  # The overlay's "that control is no longer in this menu".
        else:
            here, there = layouts.find(now, control, index, label), layouts.find(drawn, control, index, label)
            if here is None or there is None:
                reason = words["changed"]
            else:
                row, item = here
                behaviour, choice, given = None, None, None
                if row["kind"] == "toggle":
                    if not isinstance(message.get("value"), bool):
                        reason = "that switch is only on or off"
                    behaviour = f["acts"]["auto" if control == "layout.auto" else "lights"]
                    choice, given = row.get("id"), {"on": message.get("value")}
                elif act not in [a["id"] for a in item.get("acts") or []]:
                    reason = words["gone"]
                else:
                    behaviour, choice = f["acts"][act], item.get("id")
                if reason is None:
                    run = self.behaviours.run(OWNER, behaviour, choice=choice, given=given)
                    if run.get("state") == "failed":
                        reason = run.get("error") or ""
        if reason is not None:
            self.refusals += 1
            self.notices[window.node_id] = {"text": words["refused"].replace("{reason}", reason), "n": self.refusals}
        else:
            self.notices.pop(window.node_id, None)
        self.log(f"{window.node_id}: {control} {act} {label!r}: "
                 + (f"refused: {reason}" if reason is not None else str(run.get("state"))))
        self.dirty.set()

    def lights_act(self, window, message):
        """the owner's switch or slider on the Lights panel (Synapse_Overlay control.py click, menu lights): the row must
        be one the panel drew and still draws; its behaviour sets that setting to the value given, checked by its
        schema. A refusal is the panel's notice ("Not done: <reason>") until the next click there; it is drawn again
        either way, so a control moved to a refused value goes back."""
        node = self._own_node(window, message.get("node"))
        words = node["fields"]["words"]
        control, value = message.get("control"), message.get("value")
        drawn = (window.model or {}).get("lights") or {"groups": []}
        row = lights_mod.find_row(lights_mod.page(self.store, node), control)
        reason, run = None, None
        if message.get("act") != "set" or row is None or lights_mod.find_row(drawn, control) is None:
            reason = words["gone"]  # The overlay's "that control is no longer in this menu".
        elif row["kind"] == "toggle" and not isinstance(value, bool):
            reason = words["only_on_off"]
        else:
            run = self.behaviours.run(OWNER, node["fields"]["acts"]["set"], given={"setting": control, "value": value})
            if run.get("state") == "failed":
                reason = run.get("error") or ""
        self.refusals += 1
        if reason is not None:
            self.notices[window.node_id] = {"text": fill(words["refused"], reason=reason), "n": self.refusals}
        else:
            self.notices.pop(window.node_id, None)
        self.log(f"{window.node_id}: {str(control)[:40]} {value!r}: "
                 + (f"refused: {reason}" if reason is not None else str(run.get("state"))))
        self.dirty.set()

    def set_setting(self, node_id, dotted, value):
        """the owner's change to one setting on node_id (from his click), kept on that node."""
        path = dotted.split(".")
        for _ in range(3):
            node = self.store.get(node_id)
            settings = json.loads(json.dumps(node["settings"]))
            here = settings
            for key in path[:-1]:
                here = here.setdefault(key, {})
            here[path[-1]] = value
            try:
                return self.store.update(node_id, {"settings": settings}, node["revision"])
            except StaleRevision:
                continue
        raise StoreError(f"{node_id} kept changing; {dotted} not set")

    # Edit mode (or any time for a dock whose frame.moves_any_time says so, the settings window as Synapse_Overlay's):
    # move and resize, written back to the dock's record.

    def drag(self, window, what):
        settings = self.settings(window.node_id)
        frame = settings.get("frame") or {}
        if window.ask or not (self.view.edit or frame.get("moves_any_time")) or frame.get("locked") or not window.dock:
            return
        if what == "resize" and not place.resizable(settings):
            return  # A dock of buttons is as big as its buttons, as in Synapse_Overlay.
        sx, sy = self.clicks.moved()  # Only the owner's own movement (Raw Input) moves it, never a made-up cursor move.
        r0, d0 = win32.rect(window.hwnd), list(window.dock)
        own = row = list(getattr(window, "seen", None) or d0)  # Its own place: kept without its edit-mode title bar.
        if own != d0:  # Its row as Synapse_Overlay's kept() gives it (host.py:640-654, 944-955): on the side it keeps,
            right = (getattr(window, "frame", None) or {}).get("side") == "right"  # under the bar above it; with no room
            # for the bar above (place.with_bar left the window's top at the row's own), at its own place, never the
            # bar's push-down (audit item 9: a sideways drag and back left the dock 48 px lower).
            row = [d0[0] + d0[2] - own[2] if right else d0[0], own[1] if d0[1] == own[1] else d0[1] + d0[3] - own[3],
                   own[2], own[3]]
        scale = win32.scale(window.hwnd)
        monitors = win32.monitors()
        work = place.work(settings.get("placement") or {}, monitors)
        px, py = win32.cursor()  # Moved on by his own movement only; the screen under it bounds the move.
        dx = dy = 0
        top = work[1]  # The top of the work area it was let go on.
        nw, nh = d0[2], d0[3]
        lo_w, lo_h, hi_w, hi_h = (round(v * scale) for v in place.limits(settings, place.bar_shows(settings, True)))
        if what == "resize":  # Never past its screen's work area from its top left, as Synapse_Overlay's
            corner = place.monitor_at(d0[0], d0[1], monitors)  # _corner_limits; its minimum wins where that is less.
            wx, wy, ww, wh = corner["work"] if corner else work
            hi_w, hi_h = min(hi_w, wx + ww - d0[0]), min(hi_h, wy + wh - d0[1])
        window.dragging = True
        until = time.monotonic() + DRAG_LIMIT_S

        def follow():
            nonlocal dx, dy, nw, nh, top
            cx, cy = self.clicks.moved()
            cx, cy = round(cx - sx), round(cy - sy)
            if what == "move":  # Never past the edge of the screen it is dragged on (Synapse_Overlay host.py drag).
                under = place.monitor_at(px + cx, py + cy, monitors)
                top = (under["work"] if under else work)[1]
                nx, ny, _, _ = place.inside([r0[0] + cx, r0[1] + cy, r0[2], r0[3]], under["work"] if under else work)
                dx, dy = nx - r0[0], ny - r0[1]
                win32.place(window.hwnd, [nx, ny, r0[2], r0[3]])
            else:
                nw = min(max(lo_w, d0[2] + cx), max(lo_w, hi_w))
                nh = min(max(lo_h, d0[3] + cy), max(lo_h, hi_h))
                win32.place(window.hwnd, [r0[0], r0[1], max(r0[2], nw), max(r0[3], nh)])

        try:
            while self.clicks.held() and win32.primary_button_down() and time.monotonic() < until \
                    and not window.closed:
                follow()
                time.sleep(DRAG_STEP_S)
            follow()  # A mouse's last move is known once the next report (the release) is read.
        finally:
            window.dragging = False
        node = self.store.get(window.node_id)
        if what == "move" and (dx, dy) != (0, 0):
            placement = settings.get("placement") or {}
            if row[1] > d0[1] and d0[1] + dy <= top:
                # Let go with its title bar against the top of the screen: the bar has no room above, so its row is
                # kept at the top and sits there once edit mode is off; in edit mode the bar pushes it down again.
                row = [row[0], d0[1], row[2], row[3]]
            # Moved from its own place by the drag plus the row's drawn shift, so a beside dock's offsets carry it too.
            moved = place.dropped(placement, own, dx + row[0] - own[0], dy + row[1] - own[1], work, scale,
                                  settings["keep"]["edge_parts"])
            mine = node["settings"].get("placement") or {}
            # A dock in a column beside another (Settings under Control) leaves it: its place is now its own.
            keys = ("anchor", "offset_x", "offset_y", "grid", "region") + \
                (("beside",) if moved.get("beside") != placement.get("beside") else ())
            self.set_setting(window.node_id, "placement", {**mine, **{k: moved[k] for k in keys if k in moved}})
            self.log(f"{window.node_id}: moved by {dx},{dy}; anchor {moved.get('anchor')}, "
                     f"offsets now {moved['offset_x']},{moved['offset_y']}")
        elif what == "resize" and (nw, nh) != (d0[2], d0[3]):
            size = {"width": max(1, round(nw / scale)), "height": max(1, round(nh / scale))}
            self.set_setting(window.node_id, "sizing", {**(settings.get("sizing") or {}), "mode": "resizable", "size": size})
            self.log(f"{window.node_id}: resized to {size}")
        if window.drawn:
            self.fit(window, window.drawn)

    # The trusted ask surface.

    def sync_ask(self, changed):
        window = self.ask_window
        if window is None:
            return
        pending = self.permissions.pending()
        hides = self.view.hidden_by_everything(ASK_DOCK, keep_above=True)  # Kept above: only an agent's hide spares it.
        with self.lock:
            shown = self.ask_shown
            if shown not in pending:  # The oldest: an ask with a short timeout_s never jumps ahead of one already
                shown = next(iter(pending), None)  # waiting, so repeating one cannot keep the owner's other asks away.
            fresh, self.ask_shown = shown != self.ask_shown, shown
            self.ask_drawn = {k: v for k, v in self.ask_drawn.items() if k == shown}
            away = shown is not None and hides
            if away:  # the owner's own Hide everything hides the ask too (the overlay keeps kept-above parts only for an
                self.ask_drawn = {}  # agent's hide); shown again, the wait before a click answers starts afresh.
        if shown is None or away:
            if window.visible and window.hwnd:
                self.hide_tip(window)
                win32.put_away(window.hwnd)
                window.visible = False
            window.want = False
            return
        window.want = True
        if fresh or changed:
            self.present(window, self.ask_model(shown, pending[shown], window))
            if fresh:
                self.log(f"ask {shown} on the surface: {pending[shown]['caller']} {pending[shown]['action']} "
                         f"on {pending[shown]['node_id']}")
        if fresh and window.visible:
            self.raise_(window)
        if window.drawn:
            self.ask_seen(window, window.drawn)  # Catches a move that came with no drawn message.

    def _ask_look(self, window):
        """What the owner sees of the ask: the model the page was last handed and where on the screen the ask itself is
        (page px: the window's place, less where the page's box starts, plus where the dock sits in the frame). A
        menu opening grows the window around the ask without moving it, so it is no move."""
        rect, drawn, frame = win32.rect(window.hwnd), window.drawn, window.frame
        if not (rect and drawn and frame):
            return window.seq, None
        scale = win32.scale(window.hwnd)
        return window.seq, (round(rect[0] / scale - drawn["x"] + frame["x"]),
                            round(rect[1] / scale - drawn["y"] + frame["y"]))

    def ask_seen(self, window, drawn):
        """The page drew the newest model of this ask and the window shows it where the page drew it: from now, plus
        answer_after_s, a real click can answer it. Drawn again differently (new wording or layout) or moved, the wait
        starts again, so a button that moves under the pointer never takes a click meant for something else."""
        with self.lock:
            ask_id = self.ask_shown
            if not (ask_id and drawn.get("ask") == ask_id and drawn.get("seq") == window.seq and window.visible
                    and drawn.get("frame") == window.frame):
                return
            look = self._ask_look(window)
            if self.ask_drawn.get(ask_id, (None, None))[1] != look:
                self.ask_drawn[ask_id] = (self.clock(), look)

    def ask_model(self, ask_id, ask, window):
        node = self.store.get(ask["node_id"])
        words = {"{caller}": ask["caller"], "{action}": ask["action"], "{node_id}": ask["node_id"],
                 "{node}": node["label"] if node else ask["node_id"]}
        own = ask.get("words") or {}  # The capability's own words (a Disable: what Synapse will do), in their place.
        model = drawing.model(self.store, ASK_DOCK, {"edit": False, "text_scale": self.text_scale, "trusted": True,
                                                     **({"frame": window.frame} if window.frame else {})})
        for text_id, key in zip(ASK_TEXTS, ("what", "where")):
            if text_id in model["nodes"]:
                text = model["nodes"][text_id]["fields"]["text"]
                for k, v in words.items():
                    text = text.replace(k, v)
                model["nodes"][text_id]["fields"]["text"] = own.get(key) or text
        model["ask"] = ask_id  # The page names it in what it reports, so a click answers only the ask it drew.
        return model

    def answer(self, window, message, late=False):
        """the owner's click on Approve or Refuse: a real mouse click inside the ask window, on the ask the page drew,
        once it has been there answer_after_s; nothing else."""
        node = message.get("node")
        if node not in (APPROVE, REFUSE) or not window.visible or late:
            window.press = None
            return
        with self.lock:
            ask_id = self.ask_shown
            ask = self.permissions.pending().get(ask_id) if ask_id else None
            if ask is None or message.get("ask") != ask_id:
                window.press = None
                self.log("ask: a press for an ask that is not the one on the surface was ignored")
                return
            drawn = self.ask_drawn.get(ask_id)
            armed = (drawn[0] + self.permissions._setting("answer_after_s")
                     if drawn and drawn[1] == self._ask_look(window) else None)  # Not as drawn then: not yet.
        real = self.by_owner(window, message, armed)  # May wait CATCH_UP_S: not while holding the host's lock.
        with self.lock:
            if not real or self.ask_shown != ask_id or self.ask_drawn.get(ask_id) != drawn or \
                    drawn[1] != self._ask_look(window) or ask_id not in self.permissions.pending():
                self.log("ask: a press that was not the owner's mouse click on the ask was ignored")
                return
            service = "service" in ask  # A service's own ask: its grant waits in Permissions for ask_wait or the run.
            if node == APPROVE:
                grant = self.permissions.approve(ask_id, by=OWNER)
                mine = ask["caller"] == OWNER and ask_id in self.behaviours.waiting
                if not (mine or service):
                    self.answers.give(ask, ask_id, grant)
            else:
                grant, mine = None, ask["caller"] == OWNER and ask_id in self.behaviours.waiting
                self.permissions.refuse(ask_id, by=OWNER)
                if not (mine or service):
                    self.answers.refused(ask, ask_id)
            self.ask_shown = None
        self.log(f"ask {ask_id}: {'approved' if node == APPROVE else 'refused'} by the owner's click")
        if mine:  # His own run waiting on it goes on (Approve) or is cancelled (Refuse), off the host's lock.
            run = self.behaviours.resume(ask_id, grant)
            self.notice_run(run)
            self.log(f"ask {ask_id}: the owner's run {(run or {}).get('state')} {(run or {}).get('error') or ''}".rstrip())
        self.dirty.set()


def _controller(control):
    """The WinForms WebView2 control's CoreWebView2Controller (None before WebView2 is up). Only the controller sets
    the page's scale, and the control (Microsoft.Web.WebView2.WinForms 1.0.3856.49, bundled with the pinned pywebview)
    keeps it in a private field."""
    from System.Reflection import BindingFlags
    field = control.GetType().GetField("_coreWebView2Controller", BindingFlags.NonPublic | BindingFlags.Instance)
    return field.GetValue(control) if field is not None else None


def _navigation_start(self, sender, args):
    """The page loads once; it may never navigate anywhere else."""
    count = getattr(self, "_hud_navigations", 0)
    self._hud_navigations = count + 1
    if count:
        args.Cancel = True


def _script_notify(self, _sender, args):
    """The page's js_api calls only: pywebview's alert box, console printing and file drops never run. Each page
    message is numbered here, on the window's UI thread in the order the page sent it, so the host handles them in
    that order (Turn) although each runs on a thread of its own. One posted with no reply id (the HUD's own pages,
    hud.js, tip.js and menu.js, post them so) is handed to the window's Api with no reply: pywebview's reply is a
    script run in the page through this same UI thread, which every window shares, so each message held up the next
    drawing."""
    import webview.platforms.edgechromium as ec
    try:
        name, param, value_id = json.loads(args.get_WebMessageAsJson())
        if name in ("_pywebviewAlert", "console"):
            return
        param = json.loads(param)
        if name == "page_message" and isinstance(param, list) and param and isinstance(param[0], dict):
            self._hud_order = getattr(self, "_hud_order", 0) + 1
            param[0]["_order"] = self._hud_order  # Whatever the page put there is replaced.
            api = getattr(self.pywebview_window, "_js_api", None)
            if value_id is None and isinstance(api, Api):
                threading.Thread(target=_page_message, args=(api, param[0]), daemon=True,
                                 name="page-message").start()
                return
        ec.js_bridge_call(self.pywebview_window, name, param, value_id)
    except Exception:  # noqa: BLE001 - anything else the page sends is dropped.
        return


def _page_message(api, message):
    """A page message with no reply, on a thread of its own (as pywebview runs a js_api call): a failure is logged."""
    try:
        api.page_message(message)
    except Exception:  # noqa: BLE001 - logged; the page carries on.
        api._window.host.log(f"{api._window.node_id}: page message: {traceback.format_exc(limit=3)}")
