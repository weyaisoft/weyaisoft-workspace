"""the owner's answers to asks, handed to the agent that asked (REQ-0008, IMP-0010); no window code.

The trusted ask surface (synapse_hud/host) is the only caller of give() and refused(): it calls Permissions.approve or
refuse itself with by='owner' and passes the outcome here. The asking caller collects it once with collect(), through
the answer tool (synapse_hud/service/tools.py); providers (IMP-0013) later push the same answer into the agent's thread.

A grant token is held here, in memory only, until its caller collects it or it lapses (the grant's own lapse, on the
same monotonic clock, so a held token never outlives the grant it opens). collect() answers only the caller the ask
was for: anyone else is told nothing about it.
"""
from __future__ import annotations

import threading
import time


class Answers:
    def __init__(self, permissions, clock=time.monotonic):
        self.permissions, self.clock = permissions, clock
        self.lock = threading.Lock()
        self.given = {}  # ask_id -> {caller, grant, expires}
        self.refused_asks = {}  # ask_id -> {caller, expires}
        self.listeners = []  # Called with (caller, ask_id, answer) when the owner answers (providers, IMP-0013).

    def give(self, ask, ask_id, grant):
        """the owner approved ask (as pending() showed it) and approve() returned grant."""
        lapse = self.permissions._setting("grant_lapse_s")
        with self.lock:
            self._expire()
            self.given[ask_id] = {"caller": ask["caller"], "grant": grant, "expires": self.clock() + lapse}
        self._tell(ask["caller"], ask_id, "approved")

    def refused(self, ask, ask_id):
        lapse = self.permissions._setting("grant_lapse_s")
        with self.lock:
            self._expire()
            self.refused_asks[ask_id] = {"caller": ask["caller"], "expires": self.clock() + lapse}
        self._tell(ask["caller"], ask_id, "refused")

    def collect(self, caller, ask_id):
        """For caller: {answer: approved, grant} once, then the grant is gone from here; {answer: refused};
        {answer: waiting} while the owner has not answered; {answer: unknown} for an ask that is not caller's, ended or
        was never made."""
        with self.lock:
            self._expire()
            given = self.given.get(ask_id)
            if given and given["caller"] == caller:
                del self.given[ask_id]
                return {"answer": "approved", "ask_id": ask_id, "grant": given["grant"]}
            no = self.refused_asks.get(ask_id)
            if no and no["caller"] == caller:
                return {"answer": "refused", "ask_id": ask_id}
        pending = self.permissions.pending().get(ask_id)
        if pending and pending["caller"] == caller:
            return {"answer": "waiting", "ask_id": ask_id}
        return {"answer": "unknown", "ask_id": ask_id}

    def _expire(self):
        now = self.clock()
        for table in (self.given, self.refused_asks):
            for key in [k for k, v in table.items() if v["expires"] <= now]:
                del table[key]

    def _tell(self, caller, ask_id, answer):
        for listener in list(self.listeners):
            listener(caller, ask_id, answer)
