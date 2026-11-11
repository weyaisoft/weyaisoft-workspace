# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
# trace: BRN-0008 BRN-0009 BRN-0020 BRN-0022 BRN-0028 BRN-0033 BRN-0034 REQ-0045 TST-0030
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
import subprocess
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
LIGHT = "capsuleer-schemas/themes/light.json"
MAP_TREE = "cas.pages.map.tree"


class RefreshHost(support.FakeHost):
    def __init__(self, root, cli, package):
        super().__init__(root, cli)
        self.package = package
        self.capsules, self.sources, self.text = {}, {}, {}
        self.documents, self.settings, self.states = [], [], []
        self.revision, self.changes = 17, []
        self.refusal = None
        self.module_old = False  # ticket 2697: a module published before catalogues and themes refuses both fields
        self.emitted = None  # the world revision of the last image the store emitted
        self.core_refusal = None  # a reason adopt_shipped_core refuses with

    def fork_cli(self, argv):
        super().fork_cli(argv)
        if "publish" in argv:
            self.module_old = False

    def held(self, tag):
        """The active document of this schema, as (row, parsed template)."""
        for row in self.documents:
            if row["active"] and row["template"] != "null":
                doc = json.loads(row["template"])
                if isinstance(doc, dict) and doc.get("schema") == tag:
                    return row, doc
        return None, None

    def held_migration(self, version):
        docs = [json.loads(row["template"]) for row in self.documents if row["active"]]
        return any(isinstance(doc, dict) and doc.get("schema") == "capsuleer/migration@1"
                   and doc.get("layer") == "setting-catalogue" and doc.get("from_version") == version for doc in docs)

    def check_catalogues(self, change):
        for entry in change.get("catalogues", []):
            _, catalogue = self.held("capsuleer/setting-catalogue@1")
            if entry["replaces_version"] != catalogue["version"] or entry["version"] != catalogue["version"] + 1:
                return f"R_CATALOGUE_REPLACES_VERSION: held version {catalogue['version']}"
            held = self.held_migration(catalogue["version"])
            if held == ("migration" in entry):
                return "R_CATALOGUE_MIGRATION_HELD" if held else "R_CATALOGUE_MIGRATION_MISSING"
            ids = {setting["id"] for setting in catalogue["settings"]}
            if any(setting["id"] in ids or setting["since"] != entry["version"] for setting in entry["add"]):
                return "R_CATALOGUE_ADD_EXISTS or R_CATALOGUE_ADD_SINCE"
            old = {setting["id"]: setting for setting in catalogue["settings"]}
            if any(setting["since"] != old[setting["id"]]["since"] for setting in entry["revise"]):
                return "R_CATALOGUE_REVISE_SINCE"

    def themes(self):
        """The held themes by id, later documents replacing earlier ones, as (row, parsed template)."""
        held = {}
        for row in self.documents:
            if row["active"] and row["template"] != "null":
                doc = json.loads(row["template"])
                if isinstance(doc, dict) and doc.get("schema") == "capsuleer/theme@1":
                    held[doc["id"]] = row, doc
        return held

    def check_module(self, change):
        if self.module_old:
            return "; ".join(f"S_UNKNOWN change-set: unknown field {field}" for field in ("catalogues", "themes")
                             if field in change) or None

    def check_themes(self, change):
        for theme in change.get("themes", []):
            _, old = self.themes().get(theme["id"], (None, None))
            if old is not None and theme["version"] <= old["version"]:
                return f"R_THEME_VERSION: theme {theme['id']} has version {theme['version']}, held {old['version']}"

    def save_themes(self, name, change):
        """As the store writes them: a held theme's row in place, a new one as a row of its own."""
        for index, theme in enumerate(change.get("themes", [])):
            row, _ = self.themes().get(theme["id"], (None, None))
            if row is not None:
                row["template"] = json.dumps(theme)
            else:
                self.documents.append(dict(ordinal=len(self.documents), template=json.dumps(theme), active=True,
                                           name=f"{name}@{self.revision}.themes[{index}].theme"))

    def save_catalogues(self, name, change):
        """As 2649's store writes them: the catalogue's and ledger's rows, and a carried migration's own row."""
        for index, entry in enumerate(change.get("catalogues", [])):
            row, catalogue = self.held("capsuleer/setting-catalogue@1")
            catalogue["version"] = entry["version"]
            revised = {setting["id"]: setting for setting in entry["revise"]}
            catalogue["settings"] = [revised.get(s["id"], s) for s in catalogue["settings"]] + entry["add"]
            row["template"] = json.dumps(catalogue)
            row, ledger = self.held("capsuleer/setting-ledger@1")
            ledger["settings"] += [setting["id"] for setting in entry["add"]]
            row["template"] = json.dumps(ledger)
            if "migration" in entry:
                self.documents.append(dict(ordinal=len(self.documents), template=json.dumps(entry["migration"]), active=True,
                                           name=f"{name}@{self.revision}.catalogues[{index}].migration"))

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
        # Ticket 2697: the store's emit refuses a world whose appearance.theme offers a theme it doesn't hold (E_EMIT_THEME).
        # Since goal 1 it may refer to any held theme (a ref to theme), so only a choice list's values and the default count.
        _, catalogue = self.held("capsuleer/setting-catalogue@1")
        choice = next((s for s in catalogue["settings"] if s["id"] == "appearance.theme"), None)
        themes = {key: doc for key, (_, doc) in self.themes().items()}
        if choice is not None:
            for key in choice["value_type"].get("values", []) + [choice["default"]]:
                if key not in themes:
                    raise AssertionError(f"E_EMIT_THEME: appearance.theme offers the theme {key}, which isn't shipped")
        image = json.loads((support.ROOT / "app/cas-image.json").read_text(encoding="utf-8"))
        image["themes"] = themes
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
        if call == "adopt_shipped_core":
            if token != support.TOKEN:
                raise AssertionError("Refresh writes must use the isolated owner login too")
            self.requests.append((server, route, args))
            self.events.append("adopt_shipped_core")
            return self.adopt_core()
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
            reason = (self.check_module(change) or self.check_themes(change) or self.check_catalogues(change)                       or self.check_change(change) or self.refusal)
            if reason:
                return 530, reason, {}
            if not change["check_only"]:
                self.save_themes(args[0], change)
                self.save_catalogues(args[0], change)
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
            # A refused emit keeps the store's last image; one at an older revision than the world's never comes.
            try:
                self.image_reply, self.emitted = self.image(), self.revision
            except AssertionError:
                if self.emitted != self.revision:
                    raise
        result = super().request(server, route, args)
        if call == "load_world_batch" and result[0] == 200 and args[1]:
            self.seed()
        return result

    def shipped_core(self):
        return json.loads((self.package / "capsuleer-schemas/catalogue/core.json").read_text(encoding="utf-8"))

    def adopt_core(self):
        """As the store adopts the core and themes its module ships: one revision, or nothing when the world holds the
        shipped core and every held theme with a shipped id is the shipped one. A held theme with a shipped id but other
        content is replaced in its row, whatever its version (shipped_theme_repair)."""
        if self.module_old:
            return 530, "no such reducer: adopt_shipped_core", {}
        if self.core_refusal:
            return 530, self.core_refusal, {}
        row, core = self.held("capsuleer/core@1")
        shipped = self.shipped_core()
        changed = core["version"] != shipped["version"]
        if changed:
            row["template"] = json.dumps(shipped)
        for path in sorted((self.package / "capsuleer-schemas/themes").glob("*.json")):
            theme = json.loads(path.read_text(encoding="utf-8"))
            held_row, held = self.themes().get(theme["id"], (None, None))
            if held is not None and json.dumps(held, sort_keys=True) != json.dumps(theme, sort_keys=True):
                held_row["template"] = json.dumps(theme)
                changed = True
        if changed:
            self.revision += 1
        return 200, "", {}

    def check_change(self, change):
        if change.get("schema") != "capsuleer/change-set@1" or change.get("base_world_revision") != self.revision:
            raise AssertionError("Refresh must use the normal write path at the current world revision")
        # A capsule of a core type the world's core lacks is refused, as the store's checker refuses it.
        _, core = self.held("capsuleer/core@1")
        missing = {t["id"] for t in self.shipped_core()["types"]} - {t["id"] for t in core["types"]}
        for entry in change["put"]:
            if entry["capsule"]["type"]["id"] in missing:
                return f"R_UNKNOWN_NAME {entry['capsule']['id']}: unknown type {entry['capsule']['type']['id']}"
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
        # The setting catalogue as released at each version before the shipped one (dev_store.catalogue_release).
        for release in sorted((support.ROOT / "capsuleer-schemas/catalogue/releases").glob("*.json")):
            self.write(release.relative_to(support.ROOT).as_posix(), json.loads(release.read_text(encoding="utf-8")))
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
        # Keep cas.run and dev_store.main real, isolating only ports, the runtime build (test_cas.py covers it, and the
        # script tests run before any Rust toolchain on GitHub) and app startup. Ticket 2759: every refresh builds the
        # store module to compare it with the published one, through the same fake build and CLI.
        args = cas.parse_args(["--data-dir", str(self.data), "--port", str(support.PORT),
                               "--standalone", str(self.standalone), "--cli", str(self.cli)])
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(cas, "preflight", return_value=(False, True)), \
                mock.patch.object(cas, "build_runtime") as runtime, \
                mock.patch.object(cas, "start_app") as app, \
                mock.patch.object(dev_store, "request", self.host.request), \
                mock.patch.object(dev_store, "WASM", self.wasm), mock.patch.object(subprocess, "run", self.host.run), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            self.assertEqual(cas.run(args), 0)
            runtime.assert_called_once_with(self.data)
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


class CatalogueStepTests(unittest.TestCase):
    """Ticket 2697: a store built before the shipped setting catalogue's version, by a module that predates catalogues,
    is republished without its data cleared and stepped through one change set with `catalogues` before CAS's own."""
    main = support.DevStoreTests.main
    fresh = support.DevStoreTests.fresh
    setUp = CasRefreshTests.setUp
    write = CasRefreshTests.write
    loaded = CasRefreshTests.loaded
    seed_saved_rows = CasRefreshTests.seed_saved_rows
    edit_navigation = CasRefreshTests.edit_navigation
    start_cas = CasRefreshTests.start_cas
    address = support.DevStoreTests.address

    def shipped(self):
        return json.loads((self.package / "capsuleer-schemas/catalogue/settings.json").read_text(encoding="utf-8"))

    def release(self, version):
        return json.loads((self.package / f"capsuleer-schemas/catalogue/releases/settings-{version}.json")
                          .read_text(encoding="utf-8"))

    def only_dark(self):
        """The store holds the dark theme alone: any other the loaded package holds (light, an example theme) came later."""
        for row, theme in list(self.host.themes().values()):
            if theme["id"] != "dark":
                row["active"] = False

    def old_store(self, *, migration=True):
        """owner's store: the catalogue at version 1 (release 2 without the settings since 2), their ids and text, and no
        ledger record, and only the dark theme (light came with ticket 2679); the module predates catalogues and themes.
        With `migration` it holds the corpus's old 1->2 migration, as stores built before ticket 2697 do; without, it
        holds none and the shipped one must be carried. It holds no migration to 3, 4, 5, 6, 7, 8, 9 or 10, so the steps from
        2, 3, 4, 5, 6, 7, 8 and 9 carry the shipped ones."""
        self.loaded()
        host = self.host
        added = [s for s in self.release(2)["settings"] if s["since"] == 2]
        self.assertTrue({"layout.locked", "layout.collapse_order", "appearance.theme"} <= {s["id"] for s in added})
        row, catalogue = host.held("capsuleer/setting-catalogue@1")
        catalogue["version"] = 1
        catalogue["settings"] = [s for s in self.release(2)["settings"] if s not in added]
        row["template"] = json.dumps(catalogue)
        row, ledger = host.held("capsuleer/setting-ledger@1")
        ledger["settings"] = [i for i in ledger["settings"] if i not in {s["id"] for s in added}]
        del ledger["versions"]
        row["template"] = json.dumps(ledger)
        for row in host.documents:
            if row["name"] in ("capsuleer-schemas/catalogue/setting-migration-2.json",
                               "capsuleer-schemas/catalogue/setting-migration-3.json",
                               "capsuleer-schemas/catalogue/setting-migration-4.json",
                               "capsuleer-schemas/catalogue/setting-migration-5.json",
                               "capsuleer-schemas/catalogue/setting-migration-6.json",
                               "capsuleer-schemas/catalogue/setting-migration-7.json",
                               "capsuleer-schemas/catalogue/setting-migration-8.json",
                               "capsuleer-schemas/catalogue/setting-migration-9.json",
                               "capsuleer-schemas/catalogue/setting-migration-10.json", LIGHT):
                row["active"] = False
        self.only_dark()
        if migration:
            host.documents.append(dict(ordinal=len(host.documents), name="capsuleer-schemas/examples/valid/migration-catalogue-2.json",
                                       active=True, template=json.dumps(dict(
                                           schema="capsuleer/migration@1", layer="setting-catalogue", from_version=1, to_version=2,
                                           steps=[dict(op="map_value", setting="appearance.shape", map=[dict(**{"from": "pill", "to": "rounded"})])]))))
        for setting in added:
            for key in (setting["label_key"], setting.get("help_key")):
                host.text.pop(("en-GB", key), None)
        host.module_old = True
        self.seed_saved_rows()
        return added

    def documents(self):
        return copy.deepcopy([dict(row) for row in self.host.documents])

    def state(self):
        return copy.deepcopy((self.host.documents, self.host.text, self.host.capsules, self.host.settings,
                              self.host.states, self.host.revision))

    def publishes(self):
        return [argv for kind, argv, _ in self.host.children if kind == "run" and "publish" in argv]

    def run_refresh(self):
        code, out, err = self.main()
        self.assertEqual(code, 0, out + err)
        return out + err

    def test_2697_old_store_is_republished_without_clearing_then_stepped_once_keeping_saved_values(self):
        added = self.old_store()
        saved = copy.deepcopy((self.host.settings, self.host.states))
        output = self.run_refresh()
        (publish,) = self.publishes()
        self.assertFalse(any(a == "-c" or a.startswith(("--delete-data", "--clear-database", "--yes=all")) for a in publish),
                         publish)
        self.assertEqual([(name, clear) for name, clear, _ in self.host.published], [("capsuleer-dev", False)])
        # Goal 2: one refresh takes the store at 1 through releases 2 to 9 to the shipped 10, one checked set per version.
        step, middle, fourth, fifth, sixth, seventh, eighth, ninth, last = self.host.changes
        (entry,) = step["catalogues"]
        self.assertEqual((entry["replaces_version"], entry["version"]), (1, 2))
        self.assertEqual([s["id"] for s in entry["add"]], [s["id"] for s in added])
        self.assertEqual(entry["revise"], [])
        self.assertNotIn("migration", entry, "the store's held 1->2 migration applies; none is carried")
        self.assertEqual((step["put"], step["delete"], step.get("set"), step.get("reset")), ([], [], None, None))
        (entry,) = middle["catalogues"]
        menu = next(s for s in self.release(3)["settings"] if s["id"] == "content.menu.items")
        self.assertEqual((entry["replaces_version"], entry["version"], entry["add"], entry["revise"]), (2, 3, [], [menu]))
        self.assertEqual(entry["migration"], json.loads(
            (self.package / "capsuleer-schemas/catalogue/setting-migration-3.json").read_text(encoding="utf-8")))
        self.assertEqual((middle["base_world_revision"], middle["put"], middle["delete"], middle["text"]), (18, [], [], {}))
        # Goal 1: the step to 4 revises appearance.theme to a reference to a held theme, under the shipped migration.
        (entry,) = fourth["catalogues"]
        theme = next(s for s in self.release(4)["settings"] if s["id"] == "appearance.theme")
        self.assertEqual(theme["value_type"], {"kind": "ref", "to": "theme"})
        self.assertEqual((entry["replaces_version"], entry["version"], entry["add"], entry["revise"]), (3, 4, [], [theme]))
        self.assertEqual(entry["migration"], json.loads(
            (self.package / "capsuleer-schemas/catalogue/setting-migration-4.json").read_text(encoding="utf-8")))
        self.assertEqual((fourth["base_world_revision"], fourth["put"], fourth["delete"], fourth["text"]), (19, [], [], {}))
        # Goal 12: the step to 5 adds the drag and layout-switch machine settings, under the shipped migration.
        (entry,) = fifth["catalogues"]
        machines = [s for s in self.shipped()["settings"] if s["since"] == 5]
        self.assertEqual([s["id"] for s in machines], ["behaviour.drag_machine", "behaviour.layout_machine"])
        self.assertEqual((entry["replaces_version"], entry["version"], entry["add"], entry["revise"]), (4, 5, machines, []))
        self.assertEqual(entry["migration"], json.loads(
            (self.package / "capsuleer-schemas/catalogue/setting-migration-5.json").read_text(encoding="utf-8")))
        self.assertEqual((fifth["base_world_revision"], fifth["put"], fifth["delete"]), (20, [], []))
        # Goal 14: the step to 6 adds behaviour.spatial, under the shipped migration.
        (entry,) = sixth["catalogues"]
        spatial = [s for s in self.shipped()["settings"] if s["since"] == 6]
        self.assertEqual([s["id"] for s in spatial], ["behaviour.spatial"])
        self.assertEqual((entry["replaces_version"], entry["version"], entry["add"], entry["revise"]), (5, 6, spatial, []))
        self.assertEqual(entry["migration"], json.loads(
            (self.package / "capsuleer-schemas/catalogue/setting-migration-6.json").read_text(encoding="utf-8")))
        self.assertEqual((sixth["base_world_revision"], sixth["put"], sixth["delete"]), (21, [], []))
        # Goal 15: the step to 7 adds the five signal switches, under the shipped migration.
        (entry,) = seventh["catalogues"]
        signals = [s for s in self.shipped()["settings"] if s["since"] == 7]
        self.assertEqual([s["id"] for s in signals], ["behaviour.signal_changed", "behaviour.signal_moved",
                                                     "behaviour.signal_visible", "behaviour.signal_focused",
                                                     "behaviour.signal_status"])
        self.assertEqual((entry["replaces_version"], entry["version"], entry["add"], entry["revise"]), (6, 7, signals, []))
        self.assertEqual(entry["migration"], json.loads(
            (self.package / "capsuleer-schemas/catalogue/setting-migration-7.json").read_text(encoding="utf-8")))
        self.assertEqual((seventh["base_world_revision"], seventh["put"], seventh["delete"]), (22, [], []))
        # Goal 22: the step to 8 adds Follow device and the theme rules, under the shipped migration.
        (entry,) = eighth["catalogues"]
        follow = [s for s in self.shipped()["settings"] if s["since"] == 8]
        self.assertEqual([s["id"] for s in follow], ["appearance.theme_follow_device", "appearance.theme_rules"])
        self.assertEqual((entry["replaces_version"], entry["version"], entry["add"], entry["revise"]), (7, 8, follow, []))
        self.assertEqual(entry["migration"], json.loads(
            (self.package / "capsuleer-schemas/catalogue/setting-migration-8.json").read_text(encoding="utf-8")))
        self.assertEqual((eighth["base_world_revision"], eighth["put"], eighth["delete"]), (23, [], []))
        # Goal 24: the step to 9 adds the live-state history settings, under the shipped migration.
        (entry,) = ninth["catalogues"]
        history = [s for s in self.shipped()["settings"] if s["since"] == 9]
        self.assertEqual([s["id"] for s in history], ["state.history", "state.history_keep", "state.history_count",
                                                     "state.history_span_ms"])
        self.assertEqual((entry["replaces_version"], entry["version"], entry["add"], entry["revise"]), (8, 9, history, []))
        self.assertEqual(entry["migration"], json.loads(
            (self.package / "capsuleer-schemas/catalogue/setting-migration-9.json").read_text(encoding="utf-8")))
        self.assertEqual((ninth["base_world_revision"], ninth["put"], ninth["delete"]), (24, [], []))
        # Goal 27: the step to 10 adds and revises no setting; its migration gives an edited menu the Layouts item.
        (entry,) = last["catalogues"]
        self.assertEqual((entry["replaces_version"], entry["version"], entry["add"], entry["revise"]), (9, 10, [], []))
        self.assertEqual(entry["migration"], json.loads(
            (self.package / "capsuleer-schemas/catalogue/setting-migration-10.json").read_text(encoding="utf-8")))
        self.assertEqual((last["base_world_revision"], last["put"], last["delete"]), (25, [], []))
        _, catalogue = self.host.held("capsuleer/setting-catalogue@1")
        self.assertEqual(catalogue["version"], 10)
        self.assertEqual({s["id"] for s in catalogue["settings"]}, {s["id"] for s in self.shipped()["settings"]})
        self.assertIn(menu, catalogue["settings"])
        self.assertIn(theme, catalogue["settings"])
        # The layout-lock field's words come with the step: the catalogue text for every added setting.
        locked = next(s for s in added if s["id"] == "layout.locked")
        text = json.loads((self.package / "capsuleer-schemas/catalogue/text.en-GB.json").read_text(encoding="utf-8"))["entries"]
        for setting in added:
            for key in (setting["label_key"], setting.get("help_key")):
                self.assertEqual(self.host.text[("en-GB", key)]["value"], text[key])
                self.assertEqual(self.host.documents[self.host.text[("en-GB", key)]["document"]]["name"],
                                 f"{dev_store.CATALOGUE_NAME}@17.text.en-GB")
        image = json.loads(json.loads(self.host.image())[1][2])
        self.assertEqual(image["text"]["en-GB"][locked["label_key"]]["text"], text[locked["label_key"]])
        self.assertEqual((self.host.settings, self.host.states), saved, "saved values and person state are kept")
        self.assertIn("CAS refresh stepped the setting catalogue; setting catalogue 1 to 2", output)
        self.assertIn("CAS refresh stepped the setting catalogue; setting catalogue 2 to 3: added 0, revised 1, migration carried",
                      output)
        self.assertIn("CAS refresh stepped the setting catalogue; setting catalogue 3 to 4: added 0, revised 1, migration carried",
                      output)
        self.assertIn("CAS refresh stepped the setting catalogue; setting catalogue 4 to 5: added 2, revised 0, migration carried",
                      output)
        self.assertIn("CAS refresh stepped the setting catalogue; setting catalogue 5 to 6: added 1, revised 0, migration carried",
                      output)
        self.assertIn("CAS refresh stepped the setting catalogue; setting catalogue 6 to 7: added 5, revised 0, migration carried",
                      output)
        self.assertIn("CAS refresh stepped the setting catalogue; setting catalogue 7 to 8: added 2, revised 0, migration carried",
                      output)
        self.assertIn("CAS refresh stepped the setting catalogue; setting catalogue 8 to 9: added 4, revised 0, migration carried",
                      output)
        self.assertIn("CAS refresh stepped the setting catalogue; setting catalogue 9 to 10: added 0, revised 0, migration carried",
                      output)
        self.assertIn("CAS refresh stepped the setting catalogue from 1 to 10, one released version at a time.", output)
        # A second refresh: the store holds the shipped version, so nothing is published or written.
        self.fresh()
        self.host.changes.clear()
        before = self.state()
        self.run_refresh()
        self.assertEqual((self.host.changes, self.publishes()), ([], []))
        self.assertEqual(self.state(), before)

    def test_2697_store_without_the_step_migration_carries_the_shipped_one(self):
        self.old_store(migration=False)
        self.run_refresh()
        step = self.host.changes[0]
        shipped = json.loads((self.package / "capsuleer-schemas/catalogue/setting-migration-2.json").read_text(encoding="utf-8"))
        self.assertEqual(step["catalogues"][0]["migration"], shipped)
        self.assertTrue(self.host.held_migration(1))

    def test_goal_2_store_at_2_steps_to_3_giving_the_default_menu_its_layouts_item(self):
        # A store stepped by ticket 2697 holds version 2 and its migration, but not the step to 3 (goal 2), nor goal 1's
        # step to 4, goal 12's step to 5, goal 14's step to 6, goal 15's step to 7, goal 22's step to 8, goal 24's step
        # to 9 and goal 27's step to 10, which follow it.
        self.loaded()
        shipped = self.shipped()
        self.assertEqual(shipped["version"], 10)
        menu = next(s for s in self.release(3)["settings"] if s["id"] == "content.menu.items")
        old_menu = copy.deepcopy(menu)
        old_menu["default"]["items"].remove({"kind": "layouts"})
        row, catalogue = self.host.held("capsuleer/setting-catalogue@1")
        catalogue["version"] = 2
        catalogue["settings"] = [old_menu if s["id"] == menu["id"] else s for s in catalogue["settings"]]
        row["template"] = json.dumps(catalogue)
        theme = next(s for s in shipped["settings"] if s["id"] == "appearance.theme")
        old_theme = next(s for s in self.release(3)["settings"] if s["id"] == "appearance.theme")
        machines = [s for s in shipped["settings"] if s["since"] == 5]
        spatial = [s for s in shipped["settings"] if s["since"] == 6]
        signals = [s for s in shipped["settings"] if s["since"] == 7]
        follow = [s for s in shipped["settings"] if s["since"] == 8]
        history = [s for s in shipped["settings"] if s["since"] == 9]
        catalogue["settings"] = [old_theme if s["id"] == theme["id"] else s for s in catalogue["settings"]
                                 if s not in machines + spatial + signals + follow + history]
        row["template"] = json.dumps(catalogue)
        for row in self.host.documents:
            if row["name"] in ("capsuleer-schemas/catalogue/setting-migration-3.json",
                               "capsuleer-schemas/catalogue/setting-migration-4.json",
                               "capsuleer-schemas/catalogue/setting-migration-5.json",
                               "capsuleer-schemas/catalogue/setting-migration-6.json",
                               "capsuleer-schemas/catalogue/setting-migration-7.json",
                               "capsuleer-schemas/catalogue/setting-migration-8.json",
                               "capsuleer-schemas/catalogue/setting-migration-9.json",
                               "capsuleer-schemas/catalogue/setting-migration-10.json"):
                row["active"] = False
        self.seed_saved_rows()
        saved = copy.deepcopy((self.host.settings, self.host.states))
        output = self.run_refresh()
        step, fourth, fifth, sixth, seventh, eighth, ninth, last = self.host.changes
        self.assertEqual([(e["replaces_version"], e["version"], e["revise"]) for e in fourth["catalogues"]], [(3, 4, [theme])])
        self.assertEqual([(e["replaces_version"], e["version"], e["add"]) for e in fifth["catalogues"]], [(4, 5, machines)])
        self.assertEqual([(e["replaces_version"], e["version"], e["add"]) for e in sixth["catalogues"]], [(5, 6, spatial)])
        self.assertEqual([(e["replaces_version"], e["version"], e["add"]) for e in seventh["catalogues"]], [(6, 7, signals)])
        self.assertEqual([(e["replaces_version"], e["version"], e["add"]) for e in eighth["catalogues"]], [(7, 8, follow)])
        self.assertEqual([(e["replaces_version"], e["version"], e["add"]) for e in ninth["catalogues"]], [(8, 9, history)])
        self.assertEqual([(e["replaces_version"], e["version"], e["add"]) for e in last["catalogues"]], [(9, 10, [])])
        (entry,) = step["catalogues"]
        self.assertEqual((entry["replaces_version"], entry["version"], entry["add"]), (2, 3, []))
        self.assertEqual(entry["revise"], [menu])
        carried = json.loads((self.package / "capsuleer-schemas/catalogue/setting-migration-3.json").read_text(encoding="utf-8"))
        self.assertEqual(entry["migration"], carried)
        self.assertEqual(carried["steps"], [dict(op="map_value", setting=menu["id"],
                                                 map=[{"from": old_menu["default"], "to": menu["default"]}])])
        _, catalogue = self.host.held("capsuleer/setting-catalogue@1")
        self.assertEqual(catalogue["version"], 10)
        self.assertIn(menu, catalogue["settings"])
        self.assertEqual((self.host.settings, self.host.states), saved, "saved values and person state are kept")
        self.assertIn("CAS refresh stepped the setting catalogue; setting catalogue 2 to 3: added 0, revised 1, migration carried",
                      output)

    def test_2697_step_comes_before_the_cas_package_set_at_the_next_revision(self):
        self.old_store()
        self.edit_navigation()
        # The one-command start republishes through the same fake build and CLI.
        output = self.start_cas()
        self.assertEqual(len(self.publishes()), 1)
        self.assertEqual([("catalogues" in c, c["base_world_revision"]) for c in self.host.changes],
                         [(True, 17), (True, 18), (True, 19), (True, 20), (True, 21), (True, 22), (True, 23), (True, 24), (True, 25),
                          (False, 26)])
        self.assertEqual(self.host.capsules[NAV]["values"]["layout.thickness"], 248)
        self.assertIn("CAS refresh stepped the setting catalogue", output)

    def test_2697_refused_step_writes_nothing_and_reports_the_store_reason(self):
        self.old_store()
        self.edit_navigation()
        self.host.refusal = "R_TEST_CATALOGUE appearance.opacity: 90 is outside 0..50"
        before = self.state()
        output = self.run_refresh()
        self.assertEqual(len(self.host.changes), 1, "the next step and the CAS set wait for the refused step")
        self.assertIn("catalogues", self.host.changes[0])
        self.assertEqual(self.state(), before)
        self.assertIn(self.host.refusal, output)
        self.assertIn("catalogue step refused (HTTP 530); the store stays at setting catalogue 1; proposed setting catalogue 1 to 2",
                      output)

    def old_core(self, *, version=1):
        """A world loaded before the Map page: its core at `version` without the app_map renderer and type."""
        row, core = self.host.held("capsuleer/core@1")
        core["version"] = version
        for field in ("renderers", "types"):
            core[field] = [entry for entry in core[field] if entry["id"] != "app_map"]
        row["template"] = json.dumps(core)

    def test_core_old_core_is_adopted_once_before_the_cas_set_keeping_saved_values(self):
        self.loaded()
        self.old_core()
        self.seed_saved_rows()
        self.host.capsules.pop(MAP_TREE)
        self.host.sources.pop(MAP_TREE)
        saved = copy.deepcopy((self.host.settings, self.host.states))
        output = self.run_refresh()
        self.assertEqual(len(self.publishes()), 1, "one republish, without clearing")
        self.assertEqual([e for e in self.host.events if e in ("adopt_shipped_core", "apply_change_set")],
                         ["adopt_shipped_core", "apply_change_set"])
        _, core = self.host.held("capsuleer/core@1")
        self.assertEqual(core["version"], self.host.shipped_core()["version"])
        (cas,) = self.host.changes
        self.assertEqual(cas["base_world_revision"], 18, "the CAS set follows the adoption's revision")
        self.assertIn(MAP_TREE, [entry["capsule"]["id"] for entry in cas["put"]])
        self.assertIn(MAP_TREE, self.host.capsules)
        self.assertEqual((self.host.settings, self.host.states), saved, "saved values and person state are kept")
        self.assertIn("CAS refresh adopted the shipped core catalogue; version 1 to", output)
        # A second refresh: the world holds the shipped core, so nothing is published or written.
        self.fresh()
        self.host.changes.clear()
        self.host.events.clear()
        before = self.state()
        self.run_refresh()
        self.assertEqual((self.host.changes, self.publishes(), self.host.events.count("adopt_shipped_core")), ([], [], 0))
        self.assertEqual(self.state(), before)

    def test_core_and_catalogue_steps_share_one_republish(self):
        self.old_store()
        self.old_core()
        self.run_refresh()
        self.assertEqual(len(self.publishes()), 1)
        self.assertEqual([e for e in self.host.events if e in ("adopt_shipped_core", "apply_change_set")][:2],
                         ["adopt_shipped_core", "apply_change_set"])
        self.assertIn("catalogues", self.host.changes[0])

    def test_core_refused_adoption_writes_nothing_more_and_reports_the_store_reason(self):
        self.loaded()
        self.old_core()
        self.host.core_refusal = "E_TEST_CORE: a stored capsule doesn't fit the shipped core"
        before = self.state()
        output = self.run_refresh()
        self.assertEqual(self.host.changes, [], "no change set follows a refused adoption")
        self.assertEqual(self.state(), before)
        self.assertIn(self.host.core_refusal, output)
        self.assertIn("couldn't adopt the shipped core", output)

    def test_core_newer_than_the_checkout_is_refused_before_any_write(self):
        self.loaded()
        self.old_core(version=self.host.shipped_core()["version"] + 1)
        before = self.state()
        output = self.run_refresh()
        self.assertEqual((self.host.changes, self.publishes()), ([], []))
        self.assertEqual(self.state(), before)
        self.assertIn("newer than the shipped", output)

    def test_2697_refused_publish_writes_nothing(self):
        self.old_store()
        self.host.prompt_at = "publish"
        self.host.prompt_message = "Error: the module's tables don't fit the database's; publish with --delete-data\n"
        before = self.state()
        output = self.run_refresh()
        self.assertEqual(self.host.changes, [], "no change set is sent when the module couldn't be republished")
        self.assertEqual(self.state(), before)
        self.assertTrue(self.host.module_old)
        self.assertIn("could not republish the store module without clearing it", output)
        self.assertIn("tables don't fit", output)

    def test_2697_old_module_refuses_catalogues_so_the_step_needs_the_republish(self):
        # Without the republish the step reaches a module that predates catalogues, which refuses the field.
        self.old_store()
        with mock.patch.object(dev_store, "republish"):
            output = self.run_refresh()
        self.assertIn("unknown field catalogues", output)
        _, catalogue = self.host.held("capsuleer/setting-catalogue@1")
        self.assertEqual(catalogue["version"], 1)

    def test_2697_held_setting_keeps_its_since_and_a_changed_definition_is_revised(self):
        added = self.old_store()
        row, catalogue = self.host.held("capsuleer/setting-catalogue@1")
        # A store built between the settings' arrival and the version step holds one at since 1, with an older default.
        theme = dict(next(s for s in added if s["id"] == "appearance.theme"), since=1, default="light")
        catalogue["settings"].append(theme)
        row["template"] = json.dumps(catalogue)
        self.run_refresh()
        (entry,) = self.host.changes[0]["catalogues"]
        self.assertNotIn("appearance.theme", [s["id"] for s in entry["add"]])
        self.assertEqual(entry["revise"], [dict(theme, default=next(s for s in added if s["id"] == "appearance.theme")["default"])])

    def test_2697_a_newer_catalogue_version_is_refused_before_any_write(self):
        self.old_store()
        row, catalogue = self.host.held("capsuleer/setting-catalogue@1")
        catalogue["version"] = 11
        row["template"] = json.dumps(catalogue)
        before = self.state()
        output = self.run_refresh()
        self.assertEqual((self.host.changes, self.publishes()), ([], []))
        self.assertEqual(self.state(), before)
        self.assertIn("newer than the shipped 10", output)

    def test_goal_2_store_at_1_steps_to_the_shipped_version_where_it_used_to_be_refused_one_version_at_a_time(self):
        # Ticket 2697 refused a store more than one version behind; each released version is now a step of its own.
        self.old_store()
        output = self.run_refresh()
        self.assertNotIn("one version at a time, but", output)
        self.assertEqual([(c["catalogues"][0]["replaces_version"], c["catalogues"][0]["version"]) for c in self.host.changes
                          if "catalogues" in c], [(1, 2), (2, 3), (3, 4), (4, 5), (5, 6), (6, 7), (7, 8), (8, 9), (9, 10)])
        self.assertEqual(self.host.held("capsuleer/setting-catalogue@1")[1]["version"], 10)

    def test_goal_2_a_broken_release_is_refused_naming_it_before_any_write(self):
        self.old_store()
        broken = self.release(2)
        broken["settings"][0]["default"] = 20000
        self.write("capsuleer-schemas/catalogue/releases/settings-2.json", broken)
        before = self.state()
        output = self.run_refresh()
        self.assertEqual((self.host.changes, self.publishes()), ([], []))
        self.assertEqual(self.state(), before)
        self.assertIn("setting catalogue release 2 (capsuleer-schemas/catalogue/releases/settings-2.json) isn't the content "
                      "the ledger records for version 2; no store writes attempted", output)

    def test_goal_2_a_missing_release_is_refused_naming_it_before_any_write(self):
        self.old_store()
        (self.package / "capsuleer-schemas/catalogue/releases/settings-2.json").unlink()
        before = self.state()
        output = self.run_refresh()
        self.assertEqual((self.host.changes, self.publishes()), ([], []))
        self.assertEqual(self.state(), before)
        self.assertIn("could not read setting catalogue release 2 (capsuleer-schemas/catalogue/releases/settings-2.json)",
                      output)

    def shipped_theme(self, key):
        return json.loads((self.package / f"capsuleer-schemas/themes/{key}.json").read_text(encoding="utf-8"))

    def test_2697_old_store_without_light_ends_with_both_themes_the_shipped_catalogue_and_an_emitted_image(self):
        # The sign-off's store copy: catalogue 1 and only the dark theme, so a stepped catalogue offering light didn't emit.
        self.old_store()
        self.assertEqual(set(self.host.themes()), {"dark"})
        saved = copy.deepcopy((self.host.settings, self.host.states))
        output = self.run_refresh()
        self.assertEqual(len(self.publishes()), 1)
        step, *later = self.host.changes
        self.assertEqual(step["themes"], [self.shipped_theme("light")], "the theme comes in the first catalogue step's set")
        self.assertEqual(step["catalogues"][0]["version"], 2)
        self.assertEqual([("themes" in change, change["catalogues"][0]["version"]) for change in later],
                         [(False, 3), (False, 4), (False, 5), (False, 6), (False, 7), (False, 8), (False, 9), (False, 10)])
        self.assertEqual(self.host.documents[self.host.themes()["light"][0]["ordinal"]]["name"],
                         f"{dev_store.CATALOGUE_NAME}@17.themes[0].theme")
        _, catalogue = self.host.held("capsuleer/setting-catalogue@1")
        self.assertEqual(catalogue["version"], 10)
        image = json.loads(json.loads(self.host.image())[1][2])
        self.assertEqual(image["themes"], {key: self.shipped_theme(key) for key in ("dark", "light")})
        self.assertEqual((self.host.settings, self.host.states), saved, "saved values and person state are kept")
        self.assertIn("themes: added 1, replaced 0", output)
        # A second refresh: the store holds both themes and the shipped catalogue, so nothing is published or written.
        self.fresh()
        self.host.changes.clear()
        before = self.state()
        self.run_refresh()
        self.assertEqual((self.host.changes, self.publishes()), ([], []))
        self.assertEqual(self.state(), before)

    def test_2697_store_at_the_shipped_catalogue_without_light_gets_a_theme_set_of_its_own(self):
        # A store stepped before themes came with the step: only dark. Since goal 1 appearance.theme refers to a held theme,
        # so its image carries dark alone until light arrives.
        self.loaded()
        self.only_dark()
        self.host.module_old = True
        self.assertEqual(set(json.loads(json.loads(self.host.image())[1][2])["themes"]), {"dark"})
        output = self.run_refresh()
        self.assertEqual(len(self.publishes()), 1, "the module may predate themes")
        (step,) = self.host.changes
        self.assertNotIn("catalogues", step)
        self.assertEqual((step["themes"], step["put"], step["delete"], step["text"]), ([self.shipped_theme("light")], [], [], {}))
        self.assertEqual(set(self.host.themes()), {"dark", "light"})
        self.assertIn("CAS refresh brought in the shipped themes; themes: added 1, replaced 0", output)
        self.fresh()
        self.host.changes.clear()
        before = self.state()
        self.run_refresh()
        self.assertEqual((self.host.changes, self.publishes()), ([], []))
        self.assertEqual(self.state(), before)

    def test_2697_an_older_held_theme_is_replaced_in_place(self):
        # shipped_theme_repair: this test also kept a held light at version 5; a held theme at a shipped id but other
        # content is now brought back whatever its version, which the tests below check.
        self.loaded()
        dark = dict(self.shipped_theme("dark"), version=self.shipped_theme("dark")["version"] + 1)
        self.write("capsuleer-schemas/themes/dark.json", dark)
        ordinal = self.host.themes()["dark"][0]["ordinal"]
        output = self.run_refresh()
        (step,) = self.host.changes
        self.assertEqual(step["themes"], [dark], "the exact shipped light isn't sent")
        self.assertEqual(self.host.themes()["dark"], (self.host.documents[ordinal], dark), "the held row is replaced in place")
        self.assertNotIn("adopt_shipped_core", self.host.events, "a change set raises an older theme's version")
        self.assertIn("CAS refresh brought in the shipped themes; themes: added 0, replaced 1", output)

    def take_theme(self, key, **changes):
        """A person's theme saved under the shipped id `key`, before a release shipped it or before store_trust."""
        row, theme = self.host.themes()[key]
        row["template"] = json.dumps(dict(theme, **changes))
        return row["ordinal"]

    def test_shipped_theme_repair_a_persons_light_at_999_is_brought_back_by_adoption(self):
        # Expected red before the fix: the person's light stayed, since the refresh only replaced an older held theme.
        self.loaded()
        ordinal = self.take_theme("light", version=999)
        self.seed_saved_rows()
        saved = copy.deepcopy((self.host.settings, self.host.states))
        output = self.run_refresh()
        self.assertEqual(len(self.publishes()), 1, "adoption needs the module this checkout builds")
        self.assertEqual([e for e in self.host.events if e in ("adopt_shipped_core", "apply_change_set")],
                         ["adopt_shipped_core"], "no change set can lower the version, so adoption brings it back")
        self.assertEqual(self.host.changes, [])
        self.assertEqual(self.host.themes()["light"], (self.host.documents[ordinal], self.shipped_theme("light")),
                         "the shipped light is back in the held row")
        self.assertEqual((self.host.settings, self.host.states), saved, "saved values and person state are kept")
        self.assertIn("CAS refresh brought back the shipped themes; themes: added 0, replaced 1.", output)
        # A second refresh: every held theme is the shipped one, so nothing is published or written.
        self.fresh()
        self.host.events.clear()
        before = self.state()
        self.run_refresh()
        self.assertEqual((self.host.changes, self.publishes(), self.host.events.count("adopt_shipped_core")), ([], [], 0))
        self.assertEqual(self.state(), before)

    def test_shipped_theme_repair_a_theme_saved_at_a_whole_number_float_version_is_brought_back(self):
        # The compiler takes 3.0 and 1e3 as whole numbers, so a person could save the light under a spelling like that.
        # Expected red before the fix: the refresh refused to read the held themes and stopped, writing nothing.
        for version in (3.0, 1e3, "3", None):
            with self.subTest(version=version):
                self.fresh()
                self.loaded()
                self.take_theme("light", version=version)
                output = self.run_refresh()
                self.assertEqual([e for e in self.host.events if e in ("adopt_shipped_core", "apply_change_set")],
                                 ["adopt_shipped_core"], "adoption, not a change set, brings back a theme of any version")
                self.assertEqual(self.host.themes()["light"][1], self.shipped_theme("light"))
                self.assertIn("CAS refresh brought back the shipped themes; themes: added 0, replaced 1.", output)

    def test_shipped_theme_repair_a_dark_replaced_before_store_trust_is_repaired(self):
        # Expected red before the fix: the person's dark stayed.
        self.loaded()
        dark = self.shipped_theme("dark")
        self.take_theme("dark", version=dark["version"] + 1, tokens=dict(dark["tokens"], accent=dict(kind="colour", value="#5b9bff")))
        output = self.run_refresh()
        self.assertEqual(self.host.events.count("adopt_shipped_core"), 1)
        self.assertEqual(self.host.themes()["dark"][1], dark)
        self.assertIn("CAS refresh brought back the shipped themes; themes: added 0, replaced 1.", output)

    def test_shipped_theme_repair_a_newer_core_brings_back_a_taken_theme_in_the_same_adoption(self):
        # Expected red before the fix: the light at 999 stayed after the core adoption.
        self.loaded()
        self.old_core()
        self.take_theme("light", version=999)
        output = self.run_refresh()
        self.assertEqual(self.host.events.count("adopt_shipped_core"), 1)
        self.assertEqual(self.host.themes()["light"][1], self.shipped_theme("light"))
        self.assertIn("CAS refresh adopted the shipped core catalogue; version 1 to "
                      f"{self.host.shipped_core()['version']}; themes: added 0, replaced 1.", output)

    def test_shipped_theme_repair_keeps_exact_shipped_and_tried_themes(self):
        # Expected red before the fix: the taken light stayed.
        self.loaded()
        sea = dict(self.shipped_theme("light"), id="sea", label_key="theme.sea")
        self.host.documents.append(dict(ordinal=len(self.host.documents), template=json.dumps(sea), active=True,
                                        name="themes.sea@17.themes[0].theme"))
        self.take_theme("light", version=999)
        dark, tried = copy.deepcopy(self.host.themes()["dark"]), copy.deepcopy(self.host.themes()["sea"])
        self.run_refresh()
        self.assertEqual(self.host.themes()["light"][1], self.shipped_theme("light"))
        self.assertEqual((self.host.themes()["dark"], self.host.themes()["sea"]), (dark, tried),
                         "the exact shipped dark and the tried theme keep their rows as they were")

    def test_shipped_theme_repair_refused_adoption_writes_nothing_and_reports_the_store_reason(self):
        self.loaded()
        self.take_theme("light", version=999)
        self.host.core_refusal = "T_CONTRAST: theme sea frame pair loss on surface_2: 4.33:1"
        before = self.state()
        output = self.run_refresh()
        self.assertEqual(self.host.changes, [])
        self.assertEqual(self.state(), before)
        self.assertIn("CAS refresh couldn't bring back the shipped themes (themes: added 0, replaced 1) (HTTP 530); "
                      f"store reason: {self.host.core_refusal}", output)

    def refused_theme(self, kind):
        self.edit_navigation()
        self.host.refusal = "T_CONTRAST: theme light capsule cas.navigation part panel state base: 1.20:1"
        before = self.state()
        output = self.run_refresh()
        self.assertEqual(len(self.host.changes), 1, "the CAS set waits for the theme")
        self.assertIn("themes", self.host.changes[0])
        self.assertEqual(self.state(), before)
        self.assertIn(self.host.refusal, output)
        self.assertIn(f"{kind} refused", output)

    def test_2697_refused_theme_in_the_catalogue_step_writes_nothing_and_reports_the_store_reason(self):
        self.old_store()
        self.refused_theme("catalogue step")

    def test_2697_refused_theme_set_writes_nothing_and_reports_the_store_reason(self):
        self.loaded()
        next(row for row in self.host.documents if row["name"] == LIGHT)["active"] = False
        self.refused_theme("theme step")

    def test_2697_unreadable_shipped_theme_refuses_before_any_write(self):
        self.old_store()
        (self.package / "capsuleer-schemas/themes/light.json").write_text("{", encoding="utf-8")
        before = self.state()
        output = self.run_refresh()
        self.assertEqual((self.host.changes, self.publishes()), ([], []))
        self.assertEqual(self.state(), before)
        self.assertIn("could not read the shipped themes", output)


class ModuleRepublishTests(unittest.TestCase):
    """Ticket 2759 (decision c): a refresh republishes the store module, without clearing, whenever the module it builds
    differs from the one it last published to that database, by the sha256 recorded in the data folder's state, so a
    store at the shipped versions still gains a new module's tables and procedures."""
    main = support.DevStoreTests.main
    fresh = support.DevStoreTests.fresh
    setUp = CasRefreshTests.setUp
    write = CasRefreshTests.write
    loaded = CasRefreshTests.loaded
    seed_saved_rows = CasRefreshTests.seed_saved_rows
    state = CatalogueStepTests.state
    publishes = CatalogueStepTests.publishes
    run_refresh = CatalogueStepTests.run_refresh

    def recorded(self):
        return json.loads((self.data / "dev-store.json").read_text(encoding="utf-8"))["databases"]["capsuleer-dev"].get("module")

    def built(self, module):
        """The module the next build leaves: the fake cargo writes nothing, so the file is the build's output."""
        self.wasm.write_bytes(module)
        return dev_store.hashlib.sha256(module).hexdigest()

    def test_the_first_publish_records_the_module_and_an_unchanged_one_is_not_republished(self):
        self.loaded()
        self.assertEqual(self.recorded(), dev_store.hashlib.sha256(self.wasm.read_bytes()).hexdigest())
        before = self.state()
        output = self.run_refresh()
        self.assertEqual((self.publishes(), self.host.changes), ([], []))
        self.assertEqual(self.state(), before)
        self.assertNotIn("republished", output)

    def test_a_changed_module_is_republished_without_clearing_keeping_every_row(self):
        self.loaded()
        self.seed_saved_rows()
        module = self.built(b"\0asm a module with the change set log")
        before = self.state()
        output = self.run_refresh()
        (publish,) = self.publishes()
        self.assertFalse(any(a == "-c" or a.startswith(("--delete-data", "--clear-database", "--yes=all")) for a in publish),
                         publish)
        self.assertEqual([(name, clear) for name, clear, _ in self.host.published], [("capsuleer-dev", False)])
        self.assertEqual(self.host.changes, [], "the shipped versions and CAS are current, so nothing else is written")
        self.assertEqual(self.state(), before, "every row is kept")
        self.assertEqual(self.recorded(), module)
        self.assertIn("republished the store module without clearing", output)
        # Published once: the next refresh with the same module leaves it.
        self.fresh()
        self.run_refresh()
        self.assertEqual(self.publishes(), [])

    def test_a_database_with_no_recorded_module_is_republished_once(self):
        # A store published before ticket 2759, such as owner's, has no record of its module.
        self.loaded()
        state = json.loads((self.data / "dev-store.json").read_text(encoding="utf-8"))
        del state["databases"]["capsuleer-dev"]["module"]
        (self.data / "dev-store.json").write_text(json.dumps(state), encoding="utf-8")
        self.run_refresh()
        self.assertEqual([(name, clear) for name, clear, _ in self.host.published], [("capsuleer-dev", False)])
        self.assertEqual(self.recorded(), dev_store.hashlib.sha256(self.wasm.read_bytes()).hexdigest())
        self.fresh()
        self.run_refresh()
        self.assertEqual(self.publishes(), [])

    def test_a_refused_republish_writes_nothing_and_reports_the_hosts_reason(self):
        self.loaded()
        recorded = self.recorded()
        self.built(b"\0asm a module whose tables don't fit")
        self.host.prompt_at = "publish"
        self.host.prompt_message = "Error: the module's tables don't fit the database's; publish with --delete-data\n"
        before = self.state()
        output = self.run_refresh()
        self.assertEqual(self.host.changes, [], "no change set is sent when the module couldn't be republished")
        self.assertEqual(self.state(), before)
        self.assertEqual(self.recorded(), recorded, "the refused module isn't recorded as published")
        self.assertIn("could not republish the store module without clearing it", output)
        self.assertIn("tables don't fit", output)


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
