# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
"""Ticket 2244: refresh a script-owned CAS database, without resetting saved rows.

Run with unittest discovery. These drive the real dev_store.main twice against a
temporary package and the existing fake process/HTTP boundary. No Fork, sockets,
app, compiler or subprocesses run. The initial package is the real CAS world.

The fake exposes existing app_image, revision and setting procedures, and owner
SQL reads of the tables declared in capsule-store/src/lib.rs. If implementation
adds the allowed store read, extend this transport adapter, not the assertions.
Only apply_change_set can mutate the sealed world. Its model checks revision
preconditions and atomic refusal; it does not replace the compiler's checks.

Expected red on the base: reused databases never refresh or print diff counts.
Ownership and revision-only/no-write guards retain existing green behaviour.
The old-store live check is report-only for the lead at sign-off.
"""
import copy
import io
import json
from pathlib import Path
import re
import sys
import unittest
from unittest import mock
import contextlib

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_dev_store as support
import cas

dev_store = support.dev_store
FRAME = "packages/cas/frame/"
NAV = "cas.navigation"


class RefreshHost(support.FakeHost):
    def __init__(self, root, cli, package):
        super().__init__(root, cli)
        self.package = package
        self.capsules, self.sources, self.text = {}, {}, {}
        self.documents, self.settings, self.states = [], [], []
        self.revision, self.changes = 17, []
        self.refusal = None

    def seed(self):
        for ordinal, (name, body) in enumerate(dev_store.world_documents(self.package)):
            doc = json.loads(body)
            self.documents.append(dict(ordinal=ordinal, name=name, template=body, active=True))
            capsules = [doc] if doc.get("schema") == "capsuleer/capsule@1" else doc.get("capsules", [])
            for capsule in capsules:
                self.capsules[capsule["id"]] = copy.deepcopy(capsule)
                self.sources[capsule["id"]] = ordinal
            if doc.get("schema") == "capsuleer/text@1":
                for key, value in doc["entries"].items():
                    self.text[doc["locale"], key] = dict(
                        id=json.dumps([doc["locale"], key], separators=(",", ":")),
                        document=ordinal, locale=doc["locale"], key=key, value=value)

    def snapshot(self):
        return copy.deepcopy((self.capsules, self.sources, self.text, self.settings, self.states, self.revision))

    # The owner tables exactly as fork/capsule-store/src/lib.rs declares them, in column order.
    OWNER_COLUMNS = {
        "world": ("singleton", "revision", "next_document", "ready", "catalogues", "documents",
                  "checkpoint_pending", "image_pending", "trials", "load_next", "load_total"),
        "document": ("ordinal", "name", "template", "active"),
        "capsule": ("id", "document", "slot", "standalone", "body"),
        "text_entry": ("id", "document", "locale", "key", "value"),
        "setting_value": ("id", "document", "capsule", "setting", "scope", "person", "locale", "revision", "body"),
    }
    # Only these columns are Option, and their stored values already have the host's wire shape.
    OPTIONAL = {("setting_value", "person"), ("setting_value", "locale")}

    def rows(self, table):
        if table == "document":
            return self.documents
        if table == "capsule":
            return [dict(id=key, document=self.sources[key], slot=0, standalone=True, body=json.dumps(body))
                    for key, body in self.capsules.items()]
        if table == "text_entry":
            return list(self.text.values())
        if table == "setting_value":
            return self.settings
        if table == "world":
            return [dict(singleton=0, revision=self.revision, next_document=len(self.documents), ready=True,
                         catalogues="[]", documents=len(self.documents), checkpoint_pending=False,
                         image_pending=False, trials=[], load_next=0, load_total=0)]
        raise AssertionError(f"Unexpected store table {table}")

    @staticmethod
    def sat_type(value):
        """The column type the live host prints for this value."""
        if isinstance(value, bool):
            return {"Bool": []}
        if isinstance(value, int):
            return {"U64": []}
        if isinstance(value, str):
            return {"String": []}
        return {"Array": "U64"}

    def element(self, table, column, rows):
        if (table, column) in self.OPTIONAL:
            inner = dict(name={"some": "some"}, algebraic_type={"String": []})
            none = dict(name={"some": "none"}, algebraic_type={"Product": {"elements": []}})
            return dict(name={"some": column}, algebraic_type={"Sum": {"variants": [inner, none]}})
        values = [row[column] for row in rows if row[column] is not None]
        return dict(name={"some": column}, algebraic_type=self.sat_type(values[0] if values else ""))

    def sql(self, query):
        # The real host answers in SATS-JSON: {"schema", "rows", "total_duration_micros", "stats"}, each column named
        # {"some": name} with its algebraic type, positional values and an Option as [0, value] or [1, []]. It also
        # refuses more than one statement per request (400), so the fake does too.
        statements = [statement for statement in query.strip().rstrip(";").split(";") if statement.strip()]
        if len(statements) != 1:
            return 400, "Multiple SQL statements are not supported", {}
        match = re.fullmatch(r'\s*SELECT\s+(.+?)\s+FROM\s+"?(\w+)"?\s*', statements[0], re.I)
        if not match:
            raise AssertionError(f"Unexpected SQL (only table reads are allowed): {statements[0]}")
        table = match[2]
        rows = self.rows(table)
        columns = self.OWNER_COLUMNS[table] if match[1] == "*" else tuple(
            c.strip().strip('"') for c in match[1].split(","))
        return 200, json.dumps([dict(schema=dict(elements=[self.element(table, c, rows) for c in columns]),
                                     rows=[[row[c] for c in columns] for row in rows],
                                     total_duration_micros=12,
                                     stats=dict(rows_inserted=0, rows_deleted=0, rows_updated=0))]), {}

    def image(self):
        image = json.loads((support.ROOT / "app/cas-image.json").read_text(encoding="utf-8"))
        image["capsules"] = {key: dict(image["capsules"].get(key, {}), declaration=body)
                             for key, body in self.capsules.items()}
        image["text"] = {}
        for (locale, key), row in self.text.items():
            image["text"].setdefault(locale, {})[key] = dict(text=row["value"])
        return json.dumps([0, [0, self.revision, json.dumps(image)]])

    def request(self, server, route, args=None, *, token=None):
        if route == "/v1/database/capsuleer-dev/sql":
            if token != support.TOKEN:
                raise AssertionError("Private tables require this server's isolated owner login")
            self.requests.append((server, route, args))
            return self.sql(args)
        call = route.rsplit("/call/", 1)[-1] if "/call/" in route else None
        if call in ("apply_change_set", "read_world_revision", "setting_values", "person_state"):
            if call == "apply_change_set" and token != support.TOKEN:
                raise AssertionError("Refresh writes must use the isolated owner login too")
            self.requests.append((server, route, args))
            if call == "read_world_revision":
                return 200, json.dumps([0, [0, self.revision, [0, self.revision]]]), {}
            if call == "setting_values":
                capsule, person = [value[1] if value[0] == 0 else None for value in args]
                rows = [row for row in self.settings if (not capsule or row["capsule"] == capsule)
                        and (row["scope"] != "personal" or row["person"] == [0, person])]
                return 200, json.dumps([list(row.values()) for row in rows]), {}
            if call == "person_state":
                profile, capsule = [value[1] if value[0] == 0 else None for value in args]
                rows = [row for row in self.states if row["profile"] == profile
                        and (not capsule or row["capsule"] == capsule)]
                return 200, json.dumps([list(row.values()) for row in rows]), {}
            change = json.loads(args[1])
            self.changes.append(copy.deepcopy(change))
            self.events.append("apply_change_set")
            reason = self.check_change(change) or self.refusal
            if reason:
                return 530, reason, {}
            if not change["check_only"]:
                for index, entry in enumerate(change["put"]):
                    body = entry["capsule"]
                    self.capsules[body["id"]] = copy.deepcopy(body)
                    if body["id"] not in self.sources:
                        ordinal = len(self.documents)
                        self.documents.append(dict(ordinal=ordinal, name=f"{args[0]}@{self.revision}.put[{index}].capsule",
                                                   template="null", active=True))
                        self.sources[body["id"]] = ordinal
                for entry in change["delete"]:
                    del self.capsules[entry["id"]]
                    del self.sources[entry["id"]]
                for locale, entries in change["text"].items():
                    for key, value in entries.items():
                        old = self.text.get((locale, key))
                        ordinal = old["document"] if old else len(self.documents)
                        if not old:
                            self.documents.append(dict(ordinal=ordinal, name=f"{args[0]}@{self.revision}.text.{locale}",
                                                       template="null", active=True))
                        self.text[locale, key] = dict(id=json.dumps([locale, key]), document=ordinal,
                                                     locale=locale, key=key, value=value)
                # Saved-row operations must never be smuggled into a refresh.
                for field in ("set", "reset", "state", "state_reset"):
                    if change.get(field):
                        raise AssertionError(f"Refresh altered saved rows through {field}")
                self.revision += 1
            return 200, "", {}
        if call == "app_image" and self.capsules:
            self.image_reply = self.image()
        result = super().request(server, route, args)
        if call == "load_world_batch" and result[0] == 200 and args[1]:
            self.seed()
        return result

    def check_change(self, change):
        if change.get("schema") != "capsuleer/change-set@1" or change.get("base_world_revision") != self.revision:
            raise AssertionError("Refresh must use the normal write path at the current world revision")
        for entry in change["put"]:
            body = entry["capsule"]
            old = self.capsules.get(body["id"])
            revision = old["revision"] if old else None
            if entry["replaces_revision"] != revision or body["revision"] != (revision or 0) + 1:
                return f"R_TEST_REVISION {body['id']} /revision: use revision {(revision or 0) + 1}"
        for entry in change["delete"]:
            if entry["revision"] != self.capsules[entry["id"]]["revision"]:
                raise AssertionError("Deletion must name the stored revision")


class CasRefreshTests(unittest.TestCase):
    # Reuse process isolation and CLI flags without inheriting/rerunning its tests.
    main = support.DevStoreTests.main
    fresh = support.DevStoreTests.fresh
    address = support.DevStoreTests.address
    assert_printed = support.DevStoreTests.assert_printed

    def setUp(self):
        support.DevStoreTests.setUp(self)
        self.package = self.tmp / "repo"
        for name, text in support.expected_documents():
            self.write(name, json.loads(text))
        build = self.package / "fork/capsule-store/build.rs"
        build.parent.mkdir(parents=True, exist_ok=True)
        build.write_bytes((support.STORE / "build.rs").read_bytes())
        self.host = RefreshHost(self.tmp, self.cli, self.package)
        patch = mock.patch.object(dev_store, "ROOT", self.package)
        patch.start()
        self.addCleanup(patch.stop)

    def write(self, name, value):
        path = self.package / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    def edit_navigation(self):
        path = FRAME + "navigation.json"
        body = json.loads((self.package / path).read_text(encoding="utf-8"))
        body["values"]["layout.thickness"] = 248
        body["revision"] += 1
        self.write(path, body)
        return body

    def loaded(self):
        self.assertEqual(self.main()[0], 0)
        self.assertIn(NAV, self.host.capsules)
        self.fresh()
        self.host.changes.clear()

    def restart(self):
        code, out, err = self.main()
        self.assertEqual(code, 0, out + err)
        self.assert_printed(out)
        self.assertEqual(self.host.published, [], "Refresh must not republish/reset the database")
        self.assertEqual(self.host.loads("capsuleer-dev"), [], "A sealed world uses apply_change_set")
        return out + err

    def saved_changes(self):
        return [c for c in self.host.changes if not c["check_only"]]

    def start_cas(self):
        # Keep cas.run and dev_store.main real, isolating only ports and app startup.
        args = cas.parse_args(["--data-dir", str(self.data), "--port", str(support.PORT),
                               "--standalone", str(self.standalone), "--cli", str(self.cli)])
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(cas, "preflight", return_value=(False, True)), \
                mock.patch.object(cas, "start_app") as app, \
                mock.patch.object(dev_store, "request", self.host.request), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            self.assertEqual(cas.run(args), 0)
            app.assert_called_once()
        self.assertIn(self.address(), out.getvalue())
        return out.getvalue() + err.getvalue()

    def assert_counts(self, output, kind, put, deleted, unchanged):
        # Public summary, without fixing punctuation or number-before/after-label style.
        lines = [line.lower() for line in output.splitlines() if kind in line.lower()]
        for label, count in (("put", put), ("deleted", deleted), ("unchanged", unchanged)):
            word = "delet(?:e|ed|ions)" if label == "deleted" else label
            pattern = rf"(?:\b{count}\s+{word}\b|\b{word}\s*[:=]?\s*{count}\b)"
            self.assertTrue(any(re.search(pattern, line) for line in lines),
                            f"Missing {kind} {label} count {count}: {output}")

    def test_2244_unchanged_world_does_no_writes_and_reports_all_counts(self):
        self.loaded()
        before = self.host.snapshot()
        count = sum(self.host.documents[self.host.sources[key]]["name"].startswith(FRAME)
                    for key in self.host.capsules)
        text_count = sum(self.host.documents[row["document"]]["name"].startswith(FRAME)
                         for row in self.host.text.values())
        output = self.restart()
        self.assertEqual(self.host.changes, [])
        self.assertEqual(self.host.snapshot(), before)
        self.assert_counts(output, "capsule", 0, 0, count)
        self.assert_counts(output, "text", 0, 0, text_count)

    def test_2244_owner_tables_are_read_one_statement_per_request(self):
        self.loaded()
        self.host.requests.clear()
        self.restart()
        queries = [args for _, route, args in self.host.requests if route.endswith("/sql")]
        self.assertEqual(queries, [f'SELECT * FROM "{table}"' for table in
                                   ("world", "document", "capsule", "text_entry", "setting_value")],
                         "Each owner table must be read in its own single-statement request")
        self.assertFalse(any(";" in query for query in queries), "The real host refuses joined SQL")

    def test_2244_multi_statement_owner_sql_is_refused_as_the_real_host_does(self):
        status, body, _ = self.host.sql('SELECT * FROM "world"; SELECT * FROM "document"')
        self.assertEqual(status, 400)
        self.assertIn("Multiple SQL statements are not supported", body)

    # Captured from the live Fork host (2026-11-02) in SELECT * FROM "setting_value": names are {"some": name},
    # rows are positional, an option value is [0, value] or [1, []], and a type is capitalised SATS-JSON.
    CAPTURED = dict(name={"some": "person"}, algebraic_type={"Sum": {"variants": [
        dict(name={"some": "some"}, algebraic_type={"String": []}),
        dict(name={"some": "none"}, algebraic_type={"Product": {"elements": []}})]}})

    def test_2244_owner_rows_decode_the_real_hosts_positional_sats_json(self):
        world = dict(schema=dict(elements=[dict(name={"some": "singleton"}, algebraic_type={"U8": []}),
                                           dict(name={"some": "revision"}, algebraic_type={"U64": []}),
                                           dict(name={"some": "ready"}, algebraic_type={"Bool": []})]),
                     rows=[[0, 1, True]], total_duration_micros=31, stats={})
        self.assertEqual(dev_store.owner_rows(world), [dict(singleton=0, revision=1, ready=True)])

    def test_2244_setting_value_person_and_locale_decode_from_the_captured_element(self):
        locale = copy.deepcopy(self.CAPTURED)
        locale["name"] = {"some": "locale"}
        result = dict(schema=dict(elements=[dict(name={"some": "capsule"}, algebraic_type={"String": []}),
                                            self.CAPTURED, locale,
                                            dict(name={"some": "scope"}, algebraic_type={"String": []})]),
                      rows=[[NAV, [1, []], [1, []], "shared"], [NAV, [0, "owner"], [1, []], "personal"]],
                      total_duration_micros=9, stats={})
        self.assertEqual(dev_store.owner_rows(result), [
            dict(capsule=NAV, person=None, locale=None, scope="shared"),
            dict(capsule=NAV, person="owner", locale=None, scope="personal")],
            "An Option column must decode to None or its value, never to [1, []] or [0, value]")

    def test_2244_owner_rows_refuse_a_reply_without_the_hosts_shape(self):
        # Plain string column names and an unknown type encoding are shapes the host never sends; misreading them
        # silently is what hid the live faults, so they are refused instead.
        with self.assertRaises(ValueError):
            dev_store.owner_rows(dict(schema=dict(elements=[dict(name="revision")]), rows=[[1]]))
        with self.assertRaises(ValueError):
            dev_store.owner_rows(dict(schema=dict(elements=[dict(name={"some": "revision"},
                                                                 algebraic_type={"U64": []})]), rows=[[1, 2]]))
        with self.assertRaises(ValueError):
            dev_store.owner_rows(dict(schema=dict(elements=[dict(name={"some": "person"}, algebraic_type=[4, []])]),
                                      rows=[[[1, []]]]))

    def test_2244_fake_owner_sql_answers_like_the_real_host(self):
        self.loaded()
        self.seed_saved_rows()
        status, body, _ = self.host.sql('SELECT * FROM "setting_value"')
        self.assertEqual(status, 200)
        result = json.loads(body)[0]
        self.assertEqual(set(result), {"schema", "rows", "total_duration_micros", "stats"})
        names = [element["name"] for element in result["schema"]["elements"]]
        self.assertEqual(names[:7], [{"some": column} for column in
                                     ("id", "document", "capsule", "setting", "scope", "person", "locale")])
        person = names.index({"some": "person"})
        self.assertEqual([row[person] for row in result["rows"]], [[1, []], [0, "owner"], [0, "ann"]],
                         "Option values must keep the host's [0, value] / [1, []] shape")
        self.assertIn(self.CAPTURED, result["schema"]["elements"],
                      "An Option column must carry the host's capitalised Sum type")

    def test_2244_changed_capsule_is_put_at_its_new_package_revision(self):
        self.loaded()
        expected = self.edit_navigation()
        output = self.restart()
        self.assertEqual(self.host.capsules[NAV], expected)
        self.assertEqual(len(self.saved_changes()), 1)
        self.assertEqual([e["capsule"]["id"] for e in self.saved_changes()[0]["put"]], [NAV])
        count = len(list((self.package / FRAME).glob("*.json"))) - 1
        self.assert_counts(output, "capsule", 1, 0, count - 1)
        self.fresh()
        self.host.changes.clear()
        self.restart()
        self.assertEqual(self.host.changes, [], "The revision bump must not cause another write every start")

    def test_2244_cas_start_reports_the_refresh_summary_to_the_operator(self):
        self.loaded()
        self.edit_navigation()
        output = self.start_cas()
        self.assertTrue(self.saved_changes(), "The one-command startup must also refresh the world")
        self.assert_counts(output, "capsule", 1, 0, len(list((self.package / FRAME).glob("*.json"))) - 2)

    def test_2244_old_store_gains_the_real_settings_field_as_a_new_capsule(self):
        name = FRAME + "pages.settings.navigation-thickness.json"
        field = json.loads((self.package / name).read_text(encoding="utf-8"))
        (self.package / name).unlink()
        self.loaded()
        self.assertNotIn(field["id"], self.host.capsules)
        self.write(name, field)
        self.restart()
        self.assertEqual(self.host.capsules.get(field["id"]), field)
        self.assertEqual(self.saved_changes()[0]["put"], [dict(capsule=field, replaces_revision=None)])

    def test_2244_removed_package_capsule_is_deleted_at_its_stored_revision(self):
        self.loaded()
        name = FRAME + "pages.settings.note-opacity.json"  # a leaf: no dependent capsule must also change
        capsule = json.loads((self.package / name).read_text(encoding="utf-8"))
        self.host.capsules[capsule["id"]]["revision"] = 7
        (self.package / name).unlink()
        self.restart()
        self.assertFalse(capsule["id"] in self.host.capsules, f"Removed field {capsule['id']} is still stored")
        self.assertEqual(self.saved_changes()[0]["delete"], [dict(id=capsule["id"], revision=7)])

    def test_2244_changed_unicode_text_only_writes_the_changed_entry(self):
        self.loaded()
        name = FRAME + "text.en-GB.json"
        text = json.loads((self.package / name).read_text(encoding="utf-8"))
        text["entries"]["cas.navigation.title"] = "Navigation — café ☕"
        self.write(name, text)
        before = copy.deepcopy(self.host.capsules)
        self.restart()
        self.assertEqual(self.host.text["en-GB", "cas.navigation.title"]["value"], "Navigation — café ☕")
        self.assertEqual(self.host.capsules, before)
        self.assertEqual(self.saved_changes()[0]["text"], {"en-GB": {"cas.navigation.title": "Navigation — café ☕"}})
        self.assertEqual(self.saved_changes()[0]["put"], [])

    def test_2244_new_locale_text_is_added_without_touching_other_packages_text(self):
        self.loaded()
        ordinal = len(self.host.documents)
        self.host.documents.append(dict(ordinal=ordinal, name="user/text.en-GB.json", template="{}", active=True))
        address = ("en-GB", "cas.user_note.title")
        self.host.text[address] = dict(id=json.dumps(address), document=ordinal, locale=address[0],
                                       key=address[1], value="My saved text")
        before = copy.deepcopy(self.host.text)
        self.write(FRAME + "text.fr-FR.json", dict(schema="capsuleer/text@1", locale="fr-FR",
                                                  entries={"cas.navigation.title": "Parcourir"}))
        self.restart()
        self.assertEqual(self.host.text.get(("fr-FR", "cas.navigation.title"), {}).get("value"), "Parcourir")
        self.assertEqual({key: self.host.text.get(key) for key in before}, before)
        self.assertEqual(self.saved_changes()[0]["text"], {"fr-FR": {"cas.navigation.title": "Parcourir"}})

    def seed_saved_rows(self):
        for scope, person, value in (("shared", None, 240), ("personal", "owner", 260),
                                     ("personal", "ann", 280)):
            body = dict(schema="capsuleer/setting-value@1", capsule=NAV, setting="layout.thickness",
                        scope=scope, revision=3, value=value, changed_ms=1793577600000, changed_by="test")
            if person:
                body["person"] = person
            self.host.settings.append(dict(id=json.dumps([NAV, "layout.thickness", scope, person]), document=0,
                                           capsule=NAV, setting="layout.thickness", scope=scope,
                                           person=[0, person] if person else [1, []], locale=[1, []],
                                           revision=3, body=json.dumps(body)))
        for profile in ("owner", "ann"):
            self.host.states.append(dict(id=json.dumps([NAV, "folded", profile]), profile=profile,
                                         capsule=NAV, field="folded", revision=4, value="true"))

    def test_2244_refresh_preserves_shared_personal_values_and_every_profiles_state(self):
        self.loaded()
        self.seed_saved_rows()
        saved = copy.deepcopy((self.host.settings, self.host.states))
        self.edit_navigation()
        self.restart()
        self.assertTrue(self.saved_changes(), "Preservation alone does not prove a refresh happened")
        self.assertEqual((self.host.settings, self.host.states), saved)
        self.assertEqual(self.host.capsules[NAV]["values"]["layout.thickness"], 248)

    def test_2244_orphan_values_are_reported_by_capsule_setting_and_scope_never_reset(self):
        for removed in ("capsule", "setting"):
            with self.subTest(removed=removed):
                if not self.host.capsules:
                    self.loaded()
                    self.seed_saved_rows()
                if removed == "capsule":
                    (self.package / (FRAME + "navigation.json")).unlink()
                else:
                    body = copy.deepcopy(self.host.capsules[NAV])
                    body["type"] = dict(id="panel", version=1)  # no bar thickness setting
                    self.write(FRAME + "navigation.json", body)
                self.host.refusal = "R_TEST_REFRESH: package change would orphan a stored value"
                before = self.host.snapshot()
                self.host.changes.clear()
                output = self.restart()
                self.assertTrue(self.host.changes, "The store must decide whether the change is allowed")
                self.assertEqual(self.host.snapshot(), before)
                for row in self.host.settings:
                    self.assertTrue(any(all(value in line for value in (NAV, row["setting"], row["scope"]))
                                        for line in output.splitlines()), output)

    def test_2244_refused_mixed_refresh_is_atomic_reports_reason_and_still_starts_cas(self):
        self.loaded()
        self.seed_saved_rows()
        self.edit_navigation()
        (self.package / (FRAME + "pages.settings.note-opacity.json")).unlink()
        name = FRAME + "text.en-GB.json"
        text = json.loads((self.package / name).read_text(encoding="utf-8"))
        text["entries"]["cas.navigation.title"] = "Changed together"
        self.write(name, text)
        self.host.refusal = "R_TEST_REFRESH cas.navigation /values: retain the required dependency"
        before = self.host.snapshot()
        output = self.start_cas()
        self.assertTrue(self.host.changes, "CAS must attempt the refresh before opening the app")
        self.assertEqual(self.host.snapshot(), before)
        self.assertIn(self.host.refusal, output, "The operator must see the store's reason, not just a log path")
        self.fresh()
        self.host.changes.clear()
        self.host.refusal = None
        self.restart()
        self.assertTrue(self.saved_changes(), "A refusal must not mark the package refresh as installed")

    def test_2244_higher_stored_revision_is_bumped_or_refused_with_the_store_reason(self):
        self.loaded()
        self.host.capsules[NAV]["revision"] = 12
        self.edit_navigation()
        before = self.host.snapshot()
        output = self.restart()
        self.assertTrue(self.host.changes, "A low package revision cannot silently skip the change")
        if self.host.capsules[NAV]["revision"] == 13:
            self.assertIn(NAV, output)
            self.assertRegex(output.lower(), r"revision[^\n]*13")
        else:
            self.assertEqual(self.host.snapshot(), before)
            self.assertIn(f"R_TEST_REVISION {NAV} /revision: use revision 13", output)

    def test_2244_revision_only_or_json_formatting_difference_does_not_write(self):
        self.loaded()
        self.host.capsules[NAV]["revision"] = 12
        path = self.package / (FRAME + "navigation.json")
        # CRLF, key order and indentation do not change a capsule.
        body = json.loads(path.read_text(encoding="utf-8"))
        path.write_bytes(json.dumps(body, sort_keys=True, indent=4).replace("\n", "\r\n").encode("utf-8"))
        before = self.host.snapshot()
        self.restart()
        self.assertEqual(self.host.changes, [])
        self.assertEqual(self.host.snapshot(), before)

    def test_2244_non_package_capsules_even_with_cas_ids_and_matching_owner_are_untouched(self):
        self.loaded()
        for name in ("user/work.json", "packages/cas/frame-backup/old.json"):
            body = copy.deepcopy(self.host.capsules[NAV])
            body["id"] = "cas.user_note" if name.startswith("user") else "cas.backup_note"
            ordinal = len(self.host.documents)
            self.host.documents.append(dict(ordinal=ordinal, name=name, template="null", active=True))
            self.host.sources[body["id"]] = ordinal
            self.host.capsules[body["id"]] = body
        outside = {key: copy.deepcopy(body) for key, body in self.host.capsules.items()
                   if not self.host.documents[self.host.sources[key]]["name"].startswith(FRAME)}
        self.edit_navigation()
        self.restart()
        self.assertTrue(self.saved_changes())
        self.assertEqual({key: self.host.capsules.get(key) for key in outside}, outside)
        for change in self.host.changes:
            self.assertTrue(outside.keys().isdisjoint(e["capsule"]["id"] for e in change["put"]))
            self.assertTrue(outside.keys().isdisjoint(e["id"] for e in change["delete"]))

    def test_2244_compares_actual_store_even_when_package_files_have_not_changed(self):
        self.loaded()
        self.host.capsules[NAV]["values"]["layout.thickness"] = 199
        self.host.capsules[NAV]["revision"] = 4
        self.restart()
        self.assertEqual(self.host.capsules[NAV]["values"]["layout.thickness"], 224)
        self.assertTrue(self.saved_changes())

    def test_2244_foreign_database_is_refused_before_any_refresh_read_or_write(self):
        self.host.up = True
        self.host.databases["capsuleer-dev"] = dict(loaded=True, batches=[], calls=[])
        code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertIn("wasn't created by this script", out + err)
        self.assertNotIn(support.APP, out + err)
        self.assertEqual(self.host.changes, [])
        self.assertFalse(any("/call/" in route or route.endswith("/sql") for _, route, _ in self.host.requests))

    def test_added_capsule_remains_owned_on_noop_then_removal(self):
        name = FRAME + "pages.settings.navigation-thickness.json"
        body = json.loads((self.package / name).read_text(encoding="utf-8"))
        (self.package / name).unlink()
        self.loaded()
        self.write(name, body)
        self.restart()
        self.assertEqual(self.host.capsules.get(body["id"]), body)
        self.fresh()
        self.host.changes.clear()
        self.restart()
        self.assertEqual(self.host.changes, [])
        (self.package / name).unlink()
        self.restart()
        self.assertNotIn(body["id"], self.host.capsules)

    def test_text_refresh_is_noop_on_next_start_including_new_locale(self):
        self.loaded()
        self.write(FRAME + "text.fr-FR.json", dict(schema="capsuleer/text@1", locale="fr-FR",
                                                  entries={"cas.navigation.title": "Parcourir"}))
        self.restart()
        self.assertEqual(self.host.text["fr-FR", "cas.navigation.title"]["value"], "Parcourir")
        self.fresh()
        self.host.changes.clear()
        self.restart()
        self.assertEqual(self.host.changes, [])

    def test_package_id_collision_with_another_source_refuses_entire_refresh(self):
        self.loaded()
        self.edit_navigation()
        source = self.host.sources[NAV]
        self.host.documents[source]["name"] = "user/navigation.json"
        before = self.host.snapshot()
        output = self.restart()
        self.assertEqual(self.host.changes, [])
        self.assertEqual(self.host.snapshot(), before)
        self.assertIn("another source", output)

    def test_package_text_collision_with_another_source_refuses_entire_refresh(self):
        self.loaded()
        self.edit_navigation()
        address = "en-GB", "cas.navigation.title"
        ordinal = len(self.host.documents)
        self.host.documents.append(dict(ordinal=ordinal, name="user/text.json", template="null", active=True))
        self.host.text[address]["document"] = ordinal
        before = self.host.snapshot()
        output = self.restart()
        self.assertEqual(self.host.changes, [])
        self.assertEqual(self.host.snapshot(), before)
        self.assertIn("another source", output)

    def test_unreadable_package_refuses_without_deleting_anything(self):
        self.loaded()
        before = self.host.snapshot()
        (self.package / (FRAME + "navigation.json")).write_text("{invalid JSON", encoding="utf-8")
        output = self.restart()
        self.assertEqual(self.host.snapshot(), before)
        self.assertEqual(self.host.changes, [])
        self.assertIn("no store writes attempted", output)

    def test_boolean_numeric_difference_reaches_the_store_check(self):
        self.loaded()
        self.host.capsules[NAV]["values"]["layout.thickness"] = 1
        body = copy.deepcopy(self.host.capsules[NAV])
        body["values"]["layout.thickness"] = True
        self.write(FRAME + "navigation.json", body)
        self.host.refusal = "R_TEST_VALUE: thickness must be numeric"
        before = self.host.snapshot()
        self.assertIn(self.host.refusal, self.restart())
        self.assertTrue(self.host.changes)
        self.assertEqual(self.host.snapshot(), before)

    def test_start_waits_for_the_accepted_refresh_image_revision(self):
        self.loaded()
        self.edit_navigation()
        original = self.host.request
        old_image = self.host.image()
        replies = []

        def delayed(server, route, args=None, **kwargs):
            if route.endswith("/call/app_image"):
                replies.append(route)
                if len(replies) == 1:
                    return 200, old_image, {}
            return original(server, route, args, **kwargs)

        self.host.request = delayed
        self.restart()
        self.assertEqual(len(replies), 2, "Do not start the app with the image from before refresh")


class RefreshTransportTests(unittest.TestCase):
    def test_owner_sql_posts_raw_utf8_with_authorization_not_a_json_string(self):
        response = mock.MagicMock(status=200)
        response.__enter__.return_value = response
        response.read.return_value = b"[]"
        query = 'SELECT * FROM "capsule"'
        with mock.patch.object(dev_store, "urlopen", return_value=response) as send:
            result = dev_store.request(support.SERVER, "/v1/database/capsuleer-dev/sql", query, token=support.TOKEN)
        request = send.call_args.args[0]
        self.assertEqual(request.data, query.encode("utf-8"))
        self.assertEqual(request.get_header("Authorization"), "Bearer " + support.TOKEN)
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(result, (200, "[]", {}))

    def test_owner_write_preserves_the_normal_argument_encoding_and_store_reason(self):
        reason = b"R_TEST_STALE: base world revision changed"
        refused = dev_store.HTTPError(support.SERVER, 530, "refused", {}, io.BytesIO(reason))
        args = [dev_store.REFRESH_NAME, json.dumps({"text": {"en-GB": {"title": "caf\u00e9"}}})]
        with mock.patch.object(dev_store, "urlopen", side_effect=refused) as send:
            result = dev_store.request(support.SERVER, "/v1/database/capsuleer-dev/call/apply_change_set",
                                       args, token=support.TOKEN)
        self.assertEqual(json.loads(send.call_args.args[0].data), args)
        self.assertEqual(result, (530, reason.decode(), {}))


if __name__ == "__main__":
    unittest.main()
