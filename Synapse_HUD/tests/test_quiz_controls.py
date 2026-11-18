import unittest
from types import SimpleNamespace
from unittest import mock

from synapse_hud.core.capabilities import CapabilityError
from synapse_hud.core.services import Services
from synapse_hud.core.screens.quiz import (
    QuizControls, QuizError, explanation_of, hst_of
)


class QuizProjectionTests(unittest.TestCase):
    def test_hst_requires_ordered_range_and_allowed_basis(self):
        value = {
            "typical_seconds": 12.5,
            "range": {"low_seconds": 8, "high_seconds": 20},
            "reference_group": "measured learners",
            "basis": "measured_human_data",
            "private": "omit",
        }
        self.assertEqual(hst_of(value, 1000), {
            "typical_seconds": 12.5,
            "range": {"low_seconds": 8, "high_seconds": 20},
            "reference_group": "measured learners",
            "basis": "measured_human_data",
        })
        value["range"]["low_seconds"] = 13
        self.assertNotIn("range", hst_of(value, 1000))

    def test_explanation_keeps_legacy_full_and_declared_variants_only(self):
        result = explanation_of({
            "explanation": ["Full saved claim"],
            "explanations": {
                "normal": ["Short saved claim"],
                "simple": ["Plain saved claim"],
                "other": ["omit"],
            },
            "raw": "omit",
        }, 1000)
        self.assertEqual(result, {
            "status": "final",
            "parts": ["Full saved claim"],
            "modes": {"normal": ["Short saved claim"], "simple": ["Plain saved claim"]},
        })


class QuizControlsTests(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.services = SimpleNamespace(
            records=lambda name: [{
                "owner": "owner",
                "fields": {
                    "manual_url": "http://127.0.0.1:8831/utcp",
                    "token_variable": "TA_TABLET_OWNER_TOKEN",
                    "token_secret": "training_assistant_tablet_owner",
                },
            }],
            setup=lambda *args, **kwargs: ("http://127.0.0.1:8831/utcp",
                                             "TA_TABLET_OWNER_TOKEN", "owner-token"),
        )
        self.vault = SimpleNamespace(get=lambda name: "ic-token" if name == "ic-slot" else None)
        def request(port, path, bearer, body=None):
            self.calls.append((port, path, bearer, body))
            if path.endswith("/deck") and body is None:
                return 200, {
                    "revision": 4, "stage_kind": "answer", "type_ready": True,
                    "result_status": "ready", "answer_available": True,
                    "explanation_available": True,
                    "current": {"source": "quiz", "selection_id": "selection-1",
                                "question_id": "q-1", "request_id": "r-1",
                                "explanation_mode": "normal",
                                "explanation_mode_revision": "a" * 32},
                }
            if path.endswith("explanation_mode_get"):
                return 200, {"mode": "normal", "revision": "a" * 32}
            if path.endswith("capture_window"):
                return 200, {"status": "accepted", "selection_id": "selection-2"}
            if path.endswith("/invalidate"):
                return 204, None
            return 202, {"accepted": True}
        self.controls = QuizControls(self.services, self.vault, request=request)
        self.binding = {"ta_service": "training_assistant_tablet_owner", "ic_secret": "ic-slot"}
        self.pair = {"question_id": "q-1", "request_id": "r-1"}

    def test_snapshot_only_publishes_content_free_single_use_refs(self):
        snapshot = self.controls.snapshot(self.binding, self.pair, "deck", lambda mode: True)
        self.assertEqual(set(snapshot["deck"]["keys"]), {"g1", "g3", "g5", "g6"})
        self.assertTrue(all(isinstance(value, str) for value in snapshot["deck"]["keys"].values()))
        self.assertNotIn("answer", snapshot)
        self.assertNotIn("explanation", snapshot)

    def test_one_tap_consumes_g5_ref_and_sends_exact_stage_preconditions(self):
        snapshot = self.controls.snapshot(self.binding, self.pair, "deck", lambda mode: True)
        result = self.controls.act(self.binding, {"action": "g5", "ref": snapshot["deck"]["keys"]["g5"]},
                                   lambda: self.pair)
        self.assertEqual(result, {"accepted": True})
        self.assertEqual(self.calls[-1][0:3], (8765, "/v1/typing/prepared/deck", "ic-token"))
        body = self.calls[-1][3]
        self.assertEqual(body["action"], "g5")
        self.assertEqual(body["revision"], 4)
        self.assertEqual(body["expected"]["source"], "quiz")
        self.assertEqual(body["expected"]["selection_id"], "selection-1")
        with self.assertRaisesRegex(QuizError, "displayed quiz controls changed"):
            self.controls.act(self.binding, {"action": "g5", "ref": snapshot["deck"]["keys"]["g5"]},
                              lambda: self.pair)

    def test_g6_dispatch_uses_stage_mode_without_a_ta_read(self):
        snapshot = self.controls.snapshot(self.binding, self.pair, "deck", lambda mode: True)
        self.calls.clear()
        result = self.controls.act(self.binding, {"action": "g6", "ref": snapshot["deck"]["keys"]["g6"]},
                                   lambda: self.pair)
        self.assertEqual(result, {"accepted": True})
        self.assertEqual(self.calls, [(8765, "/v1/typing/prepared/deck", "ic-token", {
            "action": "g6", "revision": 4,
            "expected": {**self.pair, "source": "quiz", "selection_id": "selection-1",
                         "explanation_mode_revision": "a" * 32},
        })])

    def test_consumed_generation_cannot_publish_a_stale_snapshot(self):
        snapshot = self.controls.snapshot(self.binding, self.pair, "deck", lambda mode: True)
        post = {"action": "g5", "ref": snapshot["deck"]["keys"]["g5"]}
        publish = self.controls._publish
        dispatched = False

        def race(keys, generation):
            nonlocal dispatched
            if not dispatched:
                dispatched = True
                self.controls.act(self.binding, post, lambda: self.pair)
            return publish(keys, generation)

        with mock.patch.object(self.controls, "_publish", side_effect=race):
            stale = self.controls.snapshot(self.binding, self.pair, "deck", lambda mode: True)
        self.assertEqual(stale["deck"]["keys"], dict.fromkeys(("g1", "g3", "g5", "g6")))

    def test_services_reserves_owner_credential_for_the_exact_tablet_record(self):
        record = self.services.records("training_assistant_tablet_owner")[0]
        record["fields"]["name"] = "training_assistant_tablet_owner"
        secret = mock.Mock(return_value="fixture")
        services = Services(SimpleNamespace(nodes=lambda kind: [record]), secret=secret)
        for owner, extras in (("agent:other", {}), ("owner", {}),
                              ("owner", {"credentialed_record": record})):
            with self.assertRaisesRegex(CapabilityError, "reserved"):
                services.setup("training_assistant_tablet_owner", owner, **extras)
        secret.assert_not_called()
        self.assertEqual(services.setup("training_assistant_tablet_owner", "owner", credentialed_record=record,
                                        tablet_owner=True)[2], "fixture")
        secret.assert_called_once_with("training_assistant_tablet_owner")

    def test_g1_is_one_call_and_invalidates_previous_ic_revision(self):
        snapshot = self.controls.snapshot(self.binding, self.pair, "deck", lambda mode: True)
        result = self.controls.act(self.binding, {"action": "g1", "ref": snapshot["deck"]["keys"]["g1"]},
                                   lambda: self.pair)
        self.assertEqual(result, {"accepted": True})
        paths = [call[1] for call in self.calls]
        self.assertEqual(paths[-3:], ["/v1/typing/prepared/deck",
                                      "/tools/capture_window",
                                      "/v1/typing/prepared/deck/invalidate"])


if __name__ == "__main__":
    unittest.main()
