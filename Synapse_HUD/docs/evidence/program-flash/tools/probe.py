"""The stage probe (speed-gaps tools/probe.patch, redone as text edits so it applies to today's host.py and hud.js and
to the branch's): logs PROBE <ms from the last cause> <stage> lines in host.log. Never committed into the app: it is
applied to an unpacked copy before it is zipped for the VM.

Usage: python probe.py APPDIR   (APPDIR holds synapse_hud/)"""
import sys
from pathlib import Path

app = Path(sys.argv[1])
host = app / "synapse_hud/host/host.py"
text = host.read_text(encoding="utf-8")
EDITS = [
    ("log=lambda line: None, clock=time.monotonic,", "log=lambda line: None, clock=time.perf_counter,"),
    ("    def log(self, line):\n        self.log_line(line)\n",
     "    def log(self, line):\n        self.log_line(line)\n\n"
     "    def probe(self, what):\n"
     "        at = getattr(self, '_pat', None)\n"
     "        if at is not None and self.clock() - at < 3:\n"
     "            self.log_line(f'PROBE {round((self.clock() - at) * 1000, 1)} {what}')\n\n"
     "    def page_ms(self, wall):\n"
     "        at = getattr(self, '_pat_wall', None)\n"
     "        return round(wall - at * 1000, 1) if at is not None and isinstance(wall, (int, float)) else None\n"),
    ("            changed, only = self.dirty.take()\n",
     "            changed, only = self.dirty.take()\n            if changed:\n"
     "                self.probe(f'loop woke only={only}')\n"),
    ("            self.cause, self.cause_open = (self.causes, at, what), not done\n",
     "            self.cause, self.cause_open = (self.causes, at, what), not done\n"
     "        self._pat = at\n        self._pat_wall = time.time() - (self.clock() - at)\n"
     "        self.probe(f'cause {what}')\n"),
    ("        now = self.current_view()  # Once for every dock; each takes its own nodes' parts (model_for).\n",
     "        self.probe('sync began')\n"
     "        now = self.current_view()  # Once for every dock; each takes its own nodes' parts (model_for).\n"
     "        self.probe('sync view built')\n"),
    ("                    self.present(window, self.model_for(window, now))\n",
     "                    self.present(window, self.model_for(window, now))\n"
     "                    self.probe(f'{dock_id} presented')\n"),
    ("            window.frame = frame  # Drawn again where the dock goes; the next drawn message places the window.\n",
     "            self.probe(f'{window.node_id} fit: new frame, drawn again')\n"
     "            window.frame = frame  # Drawn again where the dock goes; the next drawn message places the window.\n"),
    ("        self._note_laid(window, drawn, mark)\n",
     "        self._note_laid(window, drawn, mark)\n        self.probe(f'{window.node_id} placed')\n"),
    ("                    window.drawn = message\n                    window.note_drawn(message.get(\"seq\"))\n",
     "                    window.drawn = message\n"
     "                    self.probe(f\"{window.node_id} drawn seq {message.get('seq')} page {message.get('p_ms')} \"\n"
     "                               f\"in {self.page_ms(message.get('p_in'))} out {self.page_ms(message.get('p_out'))}\")\n"
     "                    window.note_drawn(message.get(\"seq\"))\n"),
]
# The window thread's script: main runs it per dock in Window._work; the branch may hand it on another way, so each
# known form is tried and at least one must match.
JS = [
    ("                    self.pw.run_js(f\"window.synapseHud && window.synapseHud.draw({self.payload(job[1], job[2])}, \"\n"
     "                                   f\"{job[2]})\")\n",
     "                    self.host.probe(f'{self.node_id} script start seq {job[2]}')\n"
     "                    self.pw.run_js(f\"window.synapseHud && window.synapseHud.draw({self.payload(job[1], job[2])}, \"\n"
     "                                   f\"{job[2]})\")\n"
     "                    self.host.probe(f'{self.node_id} script end seq {job[2]}')\n"),
    ("                    self.pw.run_js(f\"window.synapseHud && window.synapseHud.draw(\"\n"
     "                                   f\"{self.payload(job[1], job[2], job[3])}, {job[2]})\")\n",
     "                    self.host.probe(f'{self.node_id} script start seq {job[2]}')\n"
     "                    self.pw.run_js(f\"window.synapseHud && window.synapseHud.draw(\"\n"
     "                                   f\"{self.payload(job[1], job[2], job[3])}, {job[2]})\")\n"
     "                    self.host.probe(f'{self.node_id} script end seq {job[2]}')\n"),
    ("                    self.run_js(f\"window.synapseHud && window.synapseHud.draw(\"\n"
     "                                f\"{self.payload(job[1], job[2], job[3])}, {job[2]})\")\n",
     "                    self.host.probe(f'{self.node_id} script start seq {job[2]}')\n"
     "                    self.run_js(f\"window.synapseHud && window.synapseHud.draw(\"\n"
     "                                f\"{self.payload(job[1], job[2], job[3])}, {job[2]})\")\n"
     "                    self.host.probe(f'{self.node_id} script end seq {job[2]}')\n"),
    ("                    self.run_js(f\"window.synapseHud && window.synapseHud.draw({self.payload(job[1], job[2])}, \"\n"
     "                                f\"{job[2]})\")\n",
     "                    self.host.probe(f'{self.node_id} script start seq {job[2]}')\n"
     "                    self.run_js(f\"window.synapseHud && window.synapseHud.draw({self.payload(job[1], job[2])}, \"\n"
     "                                f\"{job[2]})\")\n"
     "                    self.host.probe(f'{self.node_id} script end seq {job[2]}')\n"),
]
for old, new in EDITS:
    if text.count(old) != 1:
        sys.exit(f"probe: {old.strip()[:70]!r} found {text.count(old)} times")
    text = text.replace(old, new)
hit = 0
for old, new in JS:
    if old in text:
        text, hit = text.replace(old, new), hit + 1
if not hit:
    sys.exit("probe: no script hand-off found")
# B2 (one hand-off per sync): when the sync hands its scripts over.
for old, new in [("            self.batch.flush()\n",
                  "            self.probe('batch handed')\n            self.batch.flush()\n")]:
    if text.count(old) == 1:
        text = text.replace(old, new)
        print("probe: batch hand-off probed")
host.write_text(text, encoding="utf-8", newline="\n")

page = app / "synapse_hud/pages/hud.js"
js = page.read_text(encoding="utf-8")
JS_EDITS = [
    ("  var downAt = null, hostDrawing = false;\n",
     "  var downAt = null, hostDrawing = false, probeT0 = null, probeIn = null;\n"),
    ("    if (downAt !== null && !hostDrawing) { msg.local_ms",
     "    if (probeT0 !== null) { msg.p_ms = Math.round(performance.now() - probeT0); probeT0 = null; msg.p_in = probeIn;"
     " msg.p_out = performance.timeOrigin + performance.now(); }\n"
     "    if (downAt !== null && !hostDrawing) { msg.local_ms"),
    ("    draw: function (p, n) {\n",
     "    draw: function (p, n) {\n      probeT0 = performance.now(); probeIn = performance.timeOrigin + probeT0;\n"),
]
for old, new in JS_EDITS:
    if js.count(old) != 1:
        sys.exit(f"probe: hud.js {old.strip()[:60]!r} found {js.count(old)} times")
    js = js.replace(old, new)
page.write_text(js, encoding="utf-8", newline="\n")
print("probe applied")
