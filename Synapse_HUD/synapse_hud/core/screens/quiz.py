"""Fire Tablet quiz presentation and the fixed, opt-in Windows owner controls."""
from __future__ import annotations

from contextlib import closing
from http.client import HTTPConnection, HTTPException
import json
from math import isfinite
import re
from secrets import token_hex
from threading import Lock

from ..capabilities import CapabilityError
from ..feed import fingerprint
from ..permissions import OWNER
from ..services import SERVICE_NAME

MODES = ("full", "normal", "simple")
MODE_REVISION = re.compile(r"[0-9a-f]{32}")
PAIR_FIELDS = ("question_id", "request_id")
CURRENT_FIELDS = ("source", "selection_id", *PAIR_FIELDS)
DECK_PATH = "/v1/typing/prepared/deck"
TA_MANUAL = "http://127.0.0.1:8831/utcp"
TA_OWNER_VARIABLE = "TA_TABLET_OWNER_TOKEN"


class QuizError(ValueError):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def hst_of(value, max_bytes):
    """Only display a valid estimate and an ordered range containing the typical value."""
    if not isinstance(value, dict):
        return None
    typical, group, basis = (value.get(k) for k in ("typical_seconds", "reference_group", "basis"))

    def seconds(item):
        return type(item) in (int, float) and 0 < item <= 2**53 - 1 and isfinite(item)

    if (not seconds(typical) or not isinstance(group, str) or not group.strip() or
            basis not in ("unmeasured_estimate", "measured_human_data")):
        return None
    try:
        if len(group.encode("utf-8")) > max_bytes:
            return None
    except UnicodeEncodeError:
        return None
    result = {"typical_seconds": typical, "reference_group": group, "basis": basis}
    span = value.get("range")
    if isinstance(span, dict):
        low, high = span.get("low_seconds"), span.get("high_seconds")
        if seconds(low) and seconds(high) and low <= typical <= high:
            result["range"] = {"low_seconds": low, "high_seconds": high}
    return result


def explanation_of(result, max_bytes):
    """Preserve the legacy projection, and only display declared textual variants."""
    def parts(value):
        if not isinstance(value, list) or not all(isinstance(part, str) and part.strip() for part in value):
            return None
        return value

    legacy = parts(result.get("explanation", []))
    if legacy is None:
        return {"status": "unavailable"}
    out = {"status": "final", "parts": legacy}
    try:
        size = sum(len(line.encode("utf-8")) for line in legacy)
        if size > max_bytes:
            return {"status": "unavailable"}
    except UnicodeEncodeError:
        return {"status": "unavailable"}
    variants = result.get("explanations")
    if isinstance(variants, dict):
        modes = {mode: lines for mode in MODES if (lines := parts(variants.get(mode)))}
        try:
            if size + sum(len(line.encode("utf-8")) for lines in modes.values() for line in lines) <= max_bytes:
                out["modes"] = modes
        except UnicodeEncodeError:
            pass
    return out



def local_request(port, path, bearer, body=None):
    """One HTTP request to a fixed loopback endpoint. Never follows redirects or retries writes."""
    headers = {"Authorization": "Bearer " + bearer}
    if body is not None:
        headers["Content-Type"] = "application/json"
    try:
        with closing(HTTPConnection("127.0.0.1", port, timeout=3)) as connection:
            connection.request("GET" if body is None else "POST", path,
                               body=None if body is None else json.dumps(body), headers=headers)
            response = connection.getresponse()
            if response.status == 204:
                return 204, None
            if response.status not in (200, 202):
                return response.status, None
            raw = response.read(16385)
            if len(raw) <= 16384:
                return response.status, json.loads(raw)
    except (OSError, ValueError, HTTPException):
        pass
    raise QuizError(503, "the Windows quiz control service is unavailable")


class QuizControls:
    def __init__(self, services, vault, request=local_request):
        self.services, self.vault, self.request = services, vault, request
        self.action_lock = Lock()
        self.ref_lock = Lock()
        self.refs = {}  # One set of unspent actions for the single bound tablet.

    def _ta(self, binding, tool, body):
        name = binding.get("ta_service", "")
        records = self.services.records(name) if re.fullmatch(SERVICE_NAME, name) else []
        if len(records) != 1 or records[0]["owner"] != OWNER:
            raise QuizError(503, "the TA owner service is unavailable")
        fields = records[0]["fields"]
        if (fields.get("manual_url") != TA_MANUAL or fields.get("token_variable") != TA_OWNER_VARIABLE
                or not fields.get("token_secret")
                or fields["token_secret"] in (binding["ic_secret"], binding.get("reader_secret"))):
            raise QuizError(503, "the TA owner service is unavailable")
        try:
            _, variable, bearer = self.services.setup(name, OWNER, credentialed_record=records[0])
            if not variable or not bearer:
                raise CapabilityError("a dedicated bearer is required")
        except (CapabilityError, OSError):
            raise QuizError(503, "the TA owner credential is unavailable") from None
        return self.request(8831, "/tools/" + tool, bearer, body)

    def _ic(self, binding, path=DECK_PATH, body=None):
        if binding["ic_secret"] == binding.get("reader_secret"):
            raise QuizError(503, "the Input Cloner Deck credential is unavailable")
        try:
            bearer = self.vault.get(binding["ic_secret"])
        except OSError:
            bearer = None
        if not bearer:
            raise QuizError(503, "the Input Cloner Deck credential is unavailable")
        return self.request(8765, path, bearer, body)

    @staticmethod
    def _mode(status, reply):
        if (status == 200 and isinstance(reply, dict) and reply.get("mode") in MODES
                and isinstance(reply.get("revision"), str) and MODE_REVISION.fullmatch(reply["revision"])):
            return {key: reply[key] for key in ("mode", "revision")}
        raise QuizError(503, "the Explanation mode is unavailable")

    def mode(self, binding):
        return self._mode(*self._ta(binding, "explanation_mode_get", {}))

    def _stage(self, binding):
        status, stage = self._ic(binding)
        if (status != 200 or not isinstance(stage, dict) or type(stage.get("revision")) is not int
                or stage["revision"] < 0):
            raise QuizError(503, "the Windows staging status is unavailable")
        return stage

    @staticmethod
    def _expected(stage, pair, mode, action):
        current = stage.get("current")
        if (not pair or stage.get("result_status") != "ready" or not isinstance(current, dict)
                or current.get("source") != "quiz" or not isinstance(current.get("selection_id"), str)
                or not current["selection_id"] or any(current.get(key) != value for key, value in pair.items())):
            return None
        kind = {"g5": "answer", "g6": "explanation"}.get(action, stage.get("stage_kind"))
        if action == "g3" and stage.get("type_ready") is not True:
            return None
        if kind not in ("answer", "explanation") or stage.get(kind + "_available") is not True:
            return None
        expected = {key: current[key] for key in CURRENT_FIELDS}
        if kind == "explanation":
            if (not mode or mode["mode"] != current.get("explanation_mode")
                    or mode["revision"] != current.get("explanation_mode_revision")):
                return None
            expected["explanation_mode_revision"] = mode["revision"]
        return expected

    def _publish(self, keys):
        with self.ref_lock:
            if self.action_lock.locked():
                return dict.fromkeys(keys)
            self.refs = {action: self.refs[action] if action in self.refs and self.refs[action][0] == key
                         else (key, token_hex(16)) for action, key in keys.items() if key is not None}
            return {action: self.refs[action][1] if action in self.refs else None for action in keys}

    def _consume(self, action, ref):
        with self.ref_lock:
            saved = self.refs.get(action)
            if not saved or saved[1] != ref:
                raise QuizError(409, "the displayed quiz controls changed")
            del self.refs[action]
            return saved[0]

    def snapshot(self, binding, pair, view, variant_available):
        try:
            mode = self.mode(binding)
            capture = True
        except QuizError:
            mode, capture = None, False
        result = {"mode": mode}
        keys = {"mode": fingerprint([binding, mode]) if mode and view == "explanation" else None}
        if view == "deck":
            variants = None
            keys["g1"] = fingerprint(binding) if capture else None
            try:
                stage = self._stage(binding)
            except QuizError:
                stage = {}
            for action in ("g3", "g5", "g6"):
                expected = self._expected(stage, pair, mode, action)
                check_variant = action == "g6" or (action == "g3" and stage.get("stage_kind") == "explanation")
                if check_variant and expected:
                    if variants is None:
                        variants = variant_available(mode["mode"])
                    if not variants:
                        expected = None
                keys[action] = (fingerprint([binding, action, stage["revision"], expected]) if expected else None)
            staged = stage.get("stage_kind")
            state = stage.get("result_status")
            result["deck"] = {"keys": keys, "stage": staged if staged == "manual" or keys["g3"] else None,
                              "status": state if state == "pending" or keys["g5"] or keys["g6"] else "unavailable"}
        refs = self._publish(keys)
        if view == "deck":
            result["deck"]["keys"] = {action: refs[action] for action in ("g1", "g3", "g5", "g6")}
        else:
            result["mode_ref"] = refs["mode"]
        return result

    def act(self, binding, body, current, variant_available):
        """One explicit tap. The callback rechecks the bound screen and its current routed pair."""
        if not self.action_lock.acquire(blocking=False):
            raise QuizError(409, "a Windows quiz action is already in progress")
        try:
            return self._act(binding, body, current, variant_available)
        finally:
            self.action_lock.release()

    def _act(self, binding, body, current, variant_available):
        action = body.get("action")
        if action not in ("mode", "g1", "g3", "g5", "g6"):
            raise QuizError(400, "invalid Windows quiz action")
        if set(body) != ({"action", "ref", "mode", "revision"} if action == "mode" else {"action", "ref"}):
            raise QuizError(400, "invalid Windows quiz action")
        key = self._consume(action, body["ref"])
        if action == "mode":
            mode, revision = body.get("mode"), body.get("revision")
            if (mode not in MODES or
                    not isinstance(revision, str) or not MODE_REVISION.fullmatch(revision)):
                raise QuizError(400, "invalid Explanation mode change")
            prior = self.mode(binding)
            if prior["revision"] != revision or key != fingerprint([binding, prior]):
                raise QuizError(409, "the Explanation mode changed")
            current()
            status, reply = self._ta(binding, "explanation_mode_set", {"mode": mode, "expected_revision": revision})
            if status == 409:
                raise QuizError(409, "the Explanation mode changed")
            return {"mode": self._mode(status, reply)}
        if action == "g1":
            if key != fingerprint(binding):
                raise QuizError(409, "the displayed quiz controls changed")
            try:
                stage = self._stage(binding)
            except QuizError:
                stage = None
            current()
            status, reply = self._ta(binding, "capture_window", {})
            if (status not in (200, 202) or not isinstance(reply, dict) or reply.get("status") != "accepted"
                    or not isinstance(reply.get("selection_id"), str) or not reply["selection_id"]):
                raise QuizError(503, "Windows capture could not be confirmed")
            if stage is not None:
                try:
                    self._ic(binding, DECK_PATH + "/invalidate", {"revision": stage["revision"]})
                except QuizError:
                    pass  # TA has already advanced its selection. IC refuses old staging at G3.
            return {"accepted": True}
        stage = self._stage(binding)
        check_mode = action == "g6" or (action == "g3" and stage.get("stage_kind") == "explanation")
        mode = None
        if check_mode:
            staged = stage.get("current") or {}
            staged_mode, staged_revision = staged.get("explanation_mode"), staged.get("explanation_mode_revision")
            if (staged_mode in MODES and isinstance(staged_revision, str)
                    and MODE_REVISION.fullmatch(staged_revision)):
                mode = {"mode": staged_mode, "revision": staged_revision}
        expected = self._expected(stage, current(), mode, action)
        if not expected or key != fingerprint([binding, action, stage["revision"], expected]):
            raise QuizError(409, "the displayed result, mode or staging changed")
        if current() != {field: expected[field] for field in PAIR_FIELDS}:
            raise QuizError(409, "the displayed quiz result changed")
        status, reply = self._ic(binding, body={"action": action, "revision": stage["revision"], "expected": expected})
        if status == 409:
            raise QuizError(409, "the Windows result or staging changed")
        if status != 202 or reply != {"accepted": True}:
            raise QuizError(503, "the Windows action could not be confirmed")
        return {"accepted": True}
