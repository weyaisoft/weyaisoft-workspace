#!/usr/bin/env python3
# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 ARC-0014 IMP-0010
# trace: BRN-0008 BRN-0009 BRN-0020 BRN-0022 BRN-0028 BRN-0033 BRN-0034 REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
"""Start a local Fork capsule store loaded with CAS, and print the app address that uses it (ticket 1678).

Usage (from the repository root, with the validation venv's Python):

    python -B scripts/dev_store.py [--port 3299] [--db capsuleer-dev] [--profile owner] [--reset]
    python -B scripts/dev_store.py --stop

In order, it:
1. starts the Fork standalone on 127.0.0.1:<port> with its data in <data-dir>/fork and its token-signing key pair
   in <data-dir>/keys (the standalone creates the pair the first time), hidden, unless something already answers on
   that port (a standalone it starts is recorded by PID and creation time in <data-dir>/dev-store.json);
2. builds fork/capsule-store for wasm32 (release, offline) and publishes it with the Fork CLI, using a CLI config
   it creates in <data-dir> for that server (it logs in with a token the standalone issues), never the operator's;
3. loads the store's embedded baseline (the files fork/capsule-store/build.rs embeds, in its order) and every JSON
   file in packages/cas/frame/, sorted, through load_world_batch, planned by run-fork.py's ordered_load_requests;
4. waits for the scheduled image emit, checks app_image returns an image, and prints the app address.

A database it published and loaded is refreshed on the next run through one checked change set containing only
CAS package differences. Before that, when the checkout ships a newer setting catalogue than the store holds, it
republishes the store module over the database without clearing it and steps the catalogue through one checked change
set per released version, in order, each with `catalogues` holding that version's released catalogue
(capsuleer-schemas/catalogue/releases/, checked against the ledger) and the catalogue text it needs (ticket 2697). A
refused step stops there; the store keeps the version it reached. Every shipped theme the store's world lacks or
holds at an older version comes in the first set's `themes`, or in a set of its own when the catalogue needs no step, also
after the republish. First of all, when the checkout ships a newer core catalogue than the store's world holds, the
republished module adopts it (adopt_shipped_core: the core changes only with a release, never by change set). Adoption
also brings back each shipped theme the world holds with other content, whatever its version, and the refresh calls it
for that alone when such a theme is held at the shipped version or newer, or at a version that isn't a plain whole
number, which no change set can replace. The
module is also republished, without clearing, whenever the one this checkout builds differs from the one last published
to that database (ticket 2759): each publish records the module's sha256 in <data-dir>/dev-store.json, and a database
with no record is republished once. A refused republish stops the refresh with the host's reason and writes nothing.
Saved values and person state are never reset.
`--reset` publishes over its own database
with its data cleared and loads it again; a new `--db` name
starts a new one. It refuses to publish over, or reset, a database it didn't create (one it has no record of, or
whose identity differs from the one it recorded). `--stop` checks the recorded PID and creation time, independent
of the port. A missing or mismatched process is forgotten without a signal. On Windows the identity check and
termination use the same process handle, so a reused PID cannot select a different process for termination.
A matching process that can't be stopped keeps its record, and --stop exits with an error.

Every child process starts hidden. The standalone's, cargo's and the CLI's output goes to logs in <data-dir>
(temp/dev-store/ by default), and the CLI config holding the login token and the standalone's key pair stay there;
nothing prints a token or a key. CLI calls have no stdin; a failure also reports that call's diagnostic output.
The live run needs the Fork host and is the lead's; scripts/tests/test_dev_store.py checks it against a fake host.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time
import tomllib
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
STORE = ROOT / "fork" / "capsule-store"
DATA_DIR = ROOT / "temp" / "dev-store"
FORK_BIN = Path("E:/Fork/releases/v2.7.0-stopfast-build97-r1-production/bin")
STANDALONE = FORK_BIN / "spacetimedb-standalone.exe"
CLI = FORK_BIN / "spacetimedb-cli.exe"
WASM = STORE / "target" / "wasm32-unknown-unknown" / "release" / "capsule_store.wasm"
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)  # never open a console window on Windows
APP = "http://127.0.0.1:5173/"
DATABASE = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")
PROFILE = re.compile(r"[a-z][a-z0-9_-]{0,63}")  # a Token, as change-set state[].profile requires
# How long to wait for a standalone to answer, and for the scheduled emit after the load.
START_SECONDS, IMAGE_SECONDS = 60, 600

_spec = importlib.util.spec_from_file_location("s4_fork", STORE / "run-fork.py")
run_fork = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(run_fork)
# The one HTTP call: run-fork.py's (status, body, headers); it raises URLError when nothing answers.
def request(server, route, args=None, *, token=None):
    if token is None:
        return run_fork.request(server, route, args)
    # SQL reads private tables as the database owner. The CLI's isolated login belongs to this server.
    payload = args.encode("utf-8") if route.endswith("/sql") else run_fork.request_body(args)
    req = Request(server + route, data=payload, headers={"Content-Type": "application/json",
                                                       "Authorization": f"Bearer {token}"})
    try:
        response = urlopen(req, timeout=180)
    except HTTPError as error:
        response = error
    with response:
        return response.status, response.read().decode("utf-8"), {}


FRAME = "packages/cas/frame/"
REFRESH_NAME = FRAME + "refresh"
CATALOGUE = "capsuleer-schemas/catalogue/"
CATALOGUE_NAME = CATALOGUE + "refresh"
THEMES = "capsuleer-schemas/themes/"


def package_source(name):
    """Original direct frame files, or sources created by our own normal change sets."""
    return bool(re.fullmatch(r"packages/cas/frame/[^/]+\.json", name)
                or re.fullmatch(r"packages/cas/frame/refresh@[0-9]+\.(?:put\[[0-9]+\]\.capsule|text\.[^/]+)", name))


def catalogue_source(name):
    """The shipped catalogue's text files, or text our own catalogue steps added."""
    return bool(re.fullmatch(r"capsuleer-schemas/catalogue/text\.[^/]+\.json", name)
                or re.fullmatch(r"capsuleer-schemas/catalogue/refresh@[0-9]+\.text\.[^/]+", name))


def owner_name(name):
    """A column name from the host's SATS-JSON schema: an Option name is {"some": "world"}."""
    if isinstance(name, dict) and set(name) == {"some"} and isinstance(name["some"], str):
        return name["some"]
    raise ValueError("column name")


def owner_variant_name(name):
    """A sum variant's name, or None when the host didn't name it."""
    try:
        return owner_name(name)
    except ValueError:
        return None


def owner_option(algebraic_type):
    """Whether the host's SATS-JSON column type is Option: {"Sum": {"variants": [some, none]}}."""
    if not isinstance(algebraic_type, dict) or len(algebraic_type) != 1:
        raise ValueError("column type")
    (kind, body), = algebraic_type.items()
    if kind != "Sum":
        return False
    if not isinstance(body, dict) or not isinstance(body.get("variants"), list):
        raise ValueError("column type")
    names = [owner_variant_name(variant.get("name")) for variant in body["variants"] if isinstance(variant, dict)]
    return names == ["some", "none"]


def owner_option_value(value):
    """Some(v) is [0, v] and None is [1, []] in the host's positional SATS-JSON."""
    if isinstance(value, list) and len(value) == 2 and type(value[0]) is int:
        tag, payload = value
        if tag == 0:
            return payload
        if tag == 1 and payload == []:
            return None
    raise ValueError("option value")


def owner_rows(result):
    """Decode one /sql result's positional SATS-JSON rows into dicts, by its schema's names and Option types."""
    columns = [(owner_name(element["name"]), owner_option(element["algebraic_type"]))
               for element in result["schema"]["elements"]]
    if not columns:
        raise ValueError("missing columns")
    rows = []
    for row in result["rows"]:
        if not isinstance(row, list) or len(row) != len(columns):
            raise ValueError("row width")
        rows.append({name: owner_option_value(value) if optional else value
                     for (name, optional), value in zip(columns, row, strict=True)})
    return rows


def refresh_cas(args, data, server):
    """Step the setting catalogue through each released version when the checkout ships a newer one, and bring in the shipped themes the store lacks or
    holds older or with other content, then diff actual owner tables against CAS's package; apply_change_set decides each
    set atomically.
    Never write saved rows."""
    config = data / f"cli-{args.port}.toml"
    try:
        token = tomllib.loads(config.read_text(encoding="utf-8"))["spacetimedb_token"]
        if not isinstance(token, str) or not token or "\n" in token or "\r" in token:
            raise ValueError("invalid owner login")
    except (OSError, ValueError, KeyError):
        raise Refused(f"CAS refresh needs the owner login in {config}; no store writes attempted") from None
    route = f"/v1/database/{quote(args.db, safe='')}"
    rows = owner_tables(server, route, token)
    # Every plan is made before any write, so a core, package, catalogue or theme this can't read writes nothing.
    core = core_step(rows)
    revision, change, summary, notes = package_change(rows)
    step = catalogue_step(rows, revision)
    themes, brought = theme_step(rows)
    taken, replaced, restored = theme_repair(rows)
    stepped = None
    # A core, catalogue or theme step needs the module this checkout builds; without one, it replaces the published module
    # only when they differ (ticket 2759), so a store at the shipped versions still gains what a new module adds.
    published = republish(args, data, server, due=bool(core or step or themes or taken))
    if core or taken:
        # The core changes only with a release: the republished module adopts the core it ships, checked against the
        # whole world, before any set that may use what the new core adds. Adoption also brings back each shipped theme
        # the world holds with other content, whatever its version (shipped_theme_repair), which no change set can; it
        # takes no content from the caller, so it writes only what the module ships. Then every plan is made again.
        status, body, _ = request(server, route + "/call/adopt_shipped_core", [], token=token)
        if status != 200:
            what = (f"adopt the shipped core version {core[1]} over the store's {core[0]}" if core
                    else f"bring back the shipped themes ({restored})")
            raise Refused(f"CAS refresh couldn't {what} (HTTP {status}); store reason: {body}")
        if core:
            print(f"CAS refresh adopted the shipped core catalogue; version {core[0]} to {core[1]}"
                  f"{f'; {restored}' if replaced else ''}.")
        else:
            print(f"CAS refresh brought back the shipped themes; {restored}.")
        rows = owner_tables(server, route, token)
        revision, change, summary, notes = package_change(rows)
        step = catalogue_step(rows, revision)
        themes, brought = theme_step(rows)
        stepped = revision
    first = step and step[0]["catalogues"][0]["replaces_version"]
    # A store behind the checkout steps through every released version in turn, one checked set each (Q3: the build's
    # refresh steps, never a person); a refused step stops there, and the store keeps the version it had reached.
    while step or themes:
        # The shipped themes the store lacks come in the first catalogue step's set, before the catalogues that may offer
        # them, so the revision it saves emits; with no step they are a set of their own.
        catalogue, proposed = step or (dict(
            schema="capsuleer/change-set@1", id="cas.themes", made_by={"kind": "agent", "id": "dev-store"},
            intent="Bring in the shipped themes without resetting saved values or person state",
            base_world_revision=revision, check_only=False, put=[], delete=[], text={}), None)
        if themes:
            catalogue["themes"] = themes
            proposed = f"{proposed}; {brought}" if proposed else brought
        what = "catalogue step" if step else "theme step"
        # The step needs a module that ships the new catalogue version; an old store's module may predate catalogues
        # and themes.
        if not published:
            republish(args, data, server)
            published = True
        status, body, _ = request(server, route + "/call/apply_change_set",
                                  [CATALOGUE_NAME, json.dumps(catalogue, ensure_ascii=False)], token=token)
        if status != 200:
            held = f"; the store stays at setting catalogue {step[0]['catalogues'][0]['replaces_version']}" if step else ""
            raise Refused(f"CAS refresh {what} refused (HTTP {status}){held}; proposed {proposed}; store reason: {body}")
        print(f"CAS refresh {'stepped the setting catalogue' if step else 'brought in the shipped themes'}; {proposed}.")
        stepped = revision + 1
        reached = step and step[0]["catalogues"][0]["version"]
        rows = owner_tables(server, route, token)
        revision, change, summary, notes = package_change(rows)
        step = catalogue_step(rows, revision)
        themes, brought = theme_step(rows)
        if reached and not step and reached - first > 1:
            print(f"CAS refresh stepped the setting catalogue from {first} to {reached}, one released version at a time.")
    for note in notes:
        print(note)
    if change is None:
        print(f"CAS refresh unchanged; {summary}.")
        return stepped
    status, body, _ = request(server, route + "/call/apply_change_set",
                              [REFRESH_NAME, json.dumps(change, ensure_ascii=False)], token=token)
    if status != 200:
        raise Refused(f"CAS refresh refused (HTTP {status}); proposed {summary}; store reason: {body}")
    print(f"CAS refresh applied; {summary}.")
    return revision + 1


def owner_tables(server, route, token):
    """Every owner table, read as the database owner. Revision comes first: if another writer commits during these
    reads, the store rejects our stale set. The real Fork host refuses more than one statement per request, so each
    table is read on its own."""
    tables = ("world", "document", "capsule", "text_entry", "setting_value")
    rows = {}
    for table in tables:
        status, body, _ = request(server, route + "/sql", f'SELECT * FROM "{table}"', token=token)
        if status != 200:
            raise Refused(f"CAS refresh owner read of {table} failed (HTTP {status}); no store writes attempted")
        try:
            results = json.loads(body)
            if not isinstance(results, list) or len(results) != 1:
                raise ValueError("missing table")
            rows[table] = owner_rows(results[0])
        except (ValueError, KeyError, TypeError, IndexError, AttributeError):
            raise Refused(f"CAS refresh owner read of {table} was malformed; no store writes attempted") from None
    return rows


def package_change(rows):
    """CAS's package against the owner tables: (world revision, the change set or None, its summary, lines to print)."""
    notes = []
    try:
        revision = rows["world"][0]["revision"]
        if type(revision) is not int or not 0 <= revision < 2 ** 64:
            raise ValueError("invalid world revision")
        documents = {row["ordinal"]: row for row in rows["document"]}
        stored = {row["id"]: json.loads(row["body"]) for row in rows["capsule"]}
        owned = {row["id"] for row in rows["capsule"] if package_source(documents[row["document"]]["name"])}
        stored_text = {(row["locale"], row["key"]): row for row in rows["text_entry"]}
        owned_text = {key for key, row in stored_text.items() if package_source(documents[row["document"]]["name"])}
        desired, text = {}, {}
        folder = ROOT / FRAME
        # Missing/unreadable packages must not look like a request to delete the installed world.
        for path in sorted(folder.iterdir()):
            if not path.is_file() or path.suffix != ".json":
                continue
            doc = json.loads(path.read_text(encoding="utf-8"))
            if doc.get("schema") == "capsuleer/capsule@1":
                if not isinstance(doc["id"], str) or type(doc["revision"]) is not int or doc["revision"] < 1:
                    raise ValueError("invalid capsule identity or revision")
                if doc["id"] in desired:
                    raise Refused(f"CAS refresh has duplicate capsule {doc['id']}")
                desired[doc["id"]] = doc
            elif doc.get("schema") == "capsuleer/text@1":
                for key, value in doc["entries"].items():
                    address = doc["locale"], key
                    if address in text:
                        raise Refused(f"CAS refresh has duplicate text {address}")
                    text[address] = value
            else:
                raise Refused(f"CAS refresh cannot load {path.name}: expected a capsule or text document")
        if not desired:
            raise Refused("CAS refresh found no package capsules; no store writes attempted")
    except (ValueError, KeyError, TypeError, IndexError, AttributeError, OSError):
        raise Refused("CAS refresh could not read the package or owner tables; no store writes attempted") from None

    put, delete, changed_text = [], [], {}
    for key, capsule in desired.items():
        old = stored.get(key)
        if old is not None and key not in owned:
            raise Refused(f"CAS refresh capsule {key} belongs to another source; no store writes attempted")
        # A store-assigned revision and JSON formatting are not package content changes.
        if old is not None and capsule_content(old) == capsule_content(capsule):
            continue
        before = old["revision"] if old else None
        next_revision = (before or 0) + 1
        if capsule["revision"] != next_revision:
            notes.append(f"CAS refresh {key}: package revision {capsule['revision']}; supplying revision {next_revision}.")
        put.append({"capsule": dict(capsule, revision=next_revision), "replaces_revision": before})
    for key in sorted(owned - desired.keys()):
        delete.append({"id": key, "revision": stored[key]["revision"]})
    for address, value in text.items():
        old = stored_text.get(address)
        if old is not None and address not in owned_text:
            raise Refused(f"CAS refresh text {address} belongs to another source; no store writes attempted")
        if old is None or old["value"] != value:
            changed_text.setdefault(address[0], {})[address[1]] = value

    affected = {entry["capsule"]["id"] for entry in put} | {entry["id"] for entry in delete}
    # Report addresses only, never values. The store decides whether an affected setting remains valid;
    # reproducing its type/policy checker here would risk silently dropping an orphan.
    settings = set()
    for row in rows["document"]:
        if row["active"]:
            doc = json.loads(row["template"])
            if isinstance(doc, dict) and doc.get("schema") == "capsuleer/setting-catalogue@1":
                settings.update(setting["id"] for setting in doc["settings"])
    for row in rows["setting_value"]:
        if row["capsule"] in affected or row["capsule"] not in stored or row["setting"] not in settings:
            notes.append(f"CAS refresh retained saved value: {row['capsule']} {row['setting']} scope {row['scope']}; store checks it.")
    text_put = sum(len(entries) for entries in changed_text.values())
    summary = (f"capsules: put {len(put)}, deleted {len(delete)}, unchanged {len(desired) - len(put)}; "
               f"text: put {text_put}, deleted 0, unchanged {len(text.keys() | owned_text) - text_put}")
    if not (put or delete or changed_text):
        return revision, None, summary, notes
    change = dict(schema="capsuleer/change-set@1", id="cas.refresh", made_by={"kind": "agent", "id": "dev-store"},
                  intent="Refresh packages/cas/frame without resetting saved values or person state",
                  base_world_revision=revision, check_only=False, put=put, delete=delete, text=changed_text)
    return revision, change, summary, notes


def core_step(rows):
    """(held, shipped) core catalogue versions when the checkout ships a newer core than the store's world holds, else
    None. A world holding a newer core than the checkout's is refused before any write."""
    try:
        active = [json.loads(row["template"]) for row in rows["document"] if row["active"]]
        held = [doc for doc in active if isinstance(doc, dict) and doc.get("schema") == "capsuleer/core@1"]
        if len(held) != 1:
            raise Refused(f"CAS refresh found {len(held)} core catalogues in the store, expected 1; no store writes attempted")
        shipped = json.loads((ROOT / CATALOGUE / "core.json").read_text(encoding="utf-8"))
        held_version, version = held[0]["version"], shipped["version"]
        if any(type(v) is not int or v < 1 for v in (held_version, version)):
            raise ValueError("invalid core version")
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise Refused(f"CAS refresh couldn't read the core catalogue versions ({error}); no store writes attempted") from None
    if version < held_version:
        raise Refused(f"CAS refresh: the store holds core catalogue version {held_version}, newer than the shipped "
                      f"{version}; no store writes attempted")
    return (held_version, version) if version > held_version else None


def catalogue_step(rows, revision):
    """The change set stepping the store's held setting catalogue to the next released version, with a summary, or None
    when the store holds the shipped version (ticket 2697). A store more than one version behind takes one step per
    call, each to that version's released catalogue (catalogue_release), so refresh_cas calls again until it holds
    the shipped one; every release up to the shipped version is checked first. It adds the settings the store lacks and revises the ones whose
    definitions differ, keeping each held setting's since, which a revision can't change. The step's migration is the
    store's when it holds one, otherwise the one shipped beside the catalogue; the catalogue text the store lacks or
    holds otherwise comes with it. The store decides whether the step fits."""
    try:
        documents = {row["ordinal"]: row for row in rows["document"]}
        active = [json.loads(row["template"]) for row in rows["document"] if row["active"]]
        held = [doc for doc in active if isinstance(doc, dict) and doc.get("schema") == "capsuleer/setting-catalogue@1"]
        if len(held) != 1:
            raise Refused(f"CAS refresh found {len(held)} setting catalogues in the store, expected 1; no store writes attempted")
        held = held[0]
        folder = ROOT / CATALOGUE
        shipped = json.loads((folder / "settings.json").read_text(encoding="utf-8"))
        held_version, version = held["version"], shipped["version"]
        if any(type(v) is not int or v < 1 for v in (held_version, version)):
            raise ValueError("invalid catalogue version")
        if version == held_version:
            return None
        if version < held_version:
            raise Refused(f"CAS refresh: the store holds setting catalogue version {held_version}, newer than the shipped "
                          f"{version}; no store writes attempted")
        # The next version's catalogue as released. Every later one is checked too, so a broken release refuses before
        # the first write rather than part way through.
        releases = {v: catalogue_release(v, shipped) for v in range(held_version + 1, version + 1)}
        version = held_version + 1
        shipped = releases[version]
        old = {setting["id"]: setting for setting in held["settings"]}
        add = [setting for setting in shipped["settings"] if setting["id"] not in old]
        revise = [dict(setting, since=old[setting["id"]]["since"]) for setting in shipped["settings"]
                  if setting["id"] in old and capsule_content(dict(setting, since=old[setting["id"]]["since"]))
                  != capsule_content(old[setting["id"]])]
        entry = dict(catalogue="setting_catalogue", replaces_version=held_version, version=version, add=add, revise=revise)

        def step_migration(doc):
            return (isinstance(doc, dict) and doc.get("schema") == "capsuleer/migration@1"
                    and doc.get("layer") == "setting-catalogue" and not doc.get("subject")
                    and doc.get("from_version") == held_version)
        if not any(step_migration(doc) for doc in active):
            carried = [doc for doc in (json.loads(path.read_text(encoding="utf-8"))
                                       for path in sorted(folder.glob("*.json"))) if step_migration(doc)]
            if carried:
                entry["migration"] = carried[0]
        stored_text = {(row["locale"], row["key"]): row for row in rows["text_entry"]}
        text = {}
        for path in sorted(folder.glob("text.*.json")):
            doc = json.loads(path.read_text(encoding="utf-8"))
            for key, value in doc["entries"].items():
                stored = stored_text.get((doc["locale"], key))
                if stored is not None and stored["value"] == value:
                    continue
                if stored is not None and not catalogue_source(documents[stored["document"]]["name"]):
                    raise Refused(f"CAS refresh catalogue text {(doc['locale'], key)} belongs to another source; "
                                  "no store writes attempted")
                text.setdefault(doc["locale"], {})[key] = value
    except (ValueError, KeyError, TypeError, IndexError, AttributeError, OSError):
        raise Refused("CAS refresh could not read the setting catalogue or the owner tables; no store writes attempted") from None
    summary = (f"setting catalogue {held_version} to {version}: added {len(add)}, revised {len(revise)}, migration "
               f"{'carried' if 'migration' in entry else 'held'}; text: put {sum(len(e) for e in text.values())}")
    change = dict(schema="capsuleer/change-set@1", id="cas.catalogue", made_by={"kind": "agent", "id": "dev-store"},
                  intent=f"Step the setting catalogue from {held_version} to {version} without resetting saved values "
                         "or person state",
                  base_world_revision=revision, check_only=False, catalogues=[entry], put=[], delete=[], text=text)
    return change, summary


def canonical_json(value):
    """capc's canonical JSON for catalogue content: keys in UTF-16 order, no spaces; a non-integral number is refused."""
    if isinstance(value, dict):
        keys = sorted(value, key=lambda key: key.encode("utf-16-be"))
        return "{" + ",".join(json.dumps(key, ensure_ascii=False) + ":" + canonical_json(value[key]) for key in keys) + "}"
    if isinstance(value, list):
        return "[" + ",".join(canonical_json(item) for item in value) + "]"
    if isinstance(value, float):
        raise ValueError("a catalogue number with no canonical spelling")
    return json.dumps(value, ensure_ascii=False)


def catalogue_release(version, shipped):
    """The setting catalogue exactly as released at `version`: the shipped settings.json for its own version, else
    releases/settings-<version>.json (capsuleer-schemas/README.md, "Adding a setting catalogue release"). Refused,
    naming the release, unless its version and its content's SHA-256 are the ones the checkout's ledger records."""
    folder = ROOT / CATALOGUE
    name = "settings.json" if version == shipped["version"] else f"releases/settings-{version}.json"
    try:
        release = shipped if version == shipped["version"] else json.loads((folder / name).read_text(encoding="utf-8"))
        ledger = json.loads((folder / "setting-ledger.json").read_text(encoding="utf-8"))
        recorded = {record["version"]: record["sha256"] for record in ledger["versions"]}.get(version)
        digest = hashlib.sha256(canonical_json(release).encode("utf-8")).hexdigest()
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        raise Refused(f"CAS refresh could not read setting catalogue release {version} ({CATALOGUE}{name}) or the "
                      "ledger; no store writes attempted") from None
    if release.get("version") != version or recorded is None or digest != recorded:
        raise Refused(f"CAS refresh: setting catalogue release {version} ({CATALOGUE}{name}) isn't the content the ledger "
                      f"records for version {version}; no store writes attempted")
    return release


def shipped_and_held_themes(rows):
    """[(shipped theme, the store's world's theme of its id or None)] for each theme the checkout ships."""
    try:
        held = {}
        # Later documents replace earlier ones, as the store's world reads them.
        for row in sorted(rows["document"], key=lambda row: row["ordinal"]):
            if row["active"]:
                doc = json.loads(row["template"])
                if isinstance(doc, dict) and doc.get("schema") == "capsuleer/theme@1":
                    held[doc["id"]] = doc
        pairs = []
        for path in sorted((ROOT / THEMES).glob("*.json")):
            theme = json.loads(path.read_text(encoding="utf-8"))
            if theme.get("schema") != "capsuleer/theme@1" or type(theme.get("version")) is not int:
                raise ValueError("invalid shipped theme")
            pairs.append((theme, held.get(theme["id"])))
    except (ValueError, KeyError, TypeError, AttributeError, OSError):
        raise Refused("CAS refresh could not read the shipped themes or the owner tables; no store writes attempted") from None
    return pairs


def plain_version(theme):
    """A held theme's version when it is a plain whole number a change set can raise, else None. The compiler also takes
    a whole-number spelling such as 3.0 or 1e3, so a person could save one under an id a later release ships; the refresh
    leaves such a theme to core adoption rather than refusing to run (shipped_theme_repair)."""
    version = theme.get("version")
    return version if type(version) is int else None


def exact(a, b):
    # As the store compares parsed JSON: true is not 1, and 1.0 is not 1.
    return json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True)


def theme_step(rows):
    """The shipped themes the store's world lacks or holds at an older version, whole, as change-set themes, with a
    summary (ticket 2697). A held theme at the shipped version or newer, or at a version that isn't a plain int, can't be
    replaced by a change set: theme_repair finds one with other content, which core adoption replaces. The store checks each as a shipped theme and decides
    whether it fits."""
    themes, added = [], 0
    for theme, old in shipped_and_held_themes(rows):
        if old is None or (not exact(old, theme) and plain_version(old) is not None and plain_version(old) < theme["version"]):
            themes.append(theme)
            added += old is None
    return themes, f"themes: added {added}, replaced {len(themes) - added}"


def theme_repair(rows):
    """(due, replaced, summary): whether the store's world holds a theme with a shipped theme's id but other content at
    the shipped version or newer, or at a version that isn't a plain int (shipped_theme_repair: saved under that id before a release shipped it, or before
    store_trust), which no change set can replace, since a change set only raises a held theme's version; and how many
    themes core adoption replaces, with its summary: every held theme with a shipped id but other content, whatever its
    version, by the shipped one."""
    taken = [(theme, old) for theme, old in shipped_and_held_themes(rows) if old is not None and not exact(old, theme)]
    due = any(plain_version(old) is None or plain_version(old) >= theme["version"] for theme, old in taken)
    return due, len(taken), f"themes: added 0, replaced {len(taken)}"


def capsule_content(capsule):
    # JSON distinguishes true from 1; Python dictionary equality does not.
    return json.dumps({key: value for key, value in capsule.items() if key != "revision"}, sort_keys=True)


def setting_migrations(folder):
    """Every setting-catalogue migration in the catalogue folder (setting-migration-<version>.json), in version order,
    as fork/capsule-store/build.rs and capsule_compiler::setting_migrations list them."""
    found = []
    for path in Path(folder).glob("setting-migration-*.json"):
        number = path.stem.removeprefix("setting-migration-")
        if number.isdigit():
            found.append((int(number), path))
    return [path for _, path in sorted(found)]


def world_documents(root=ROOT):
    """The [name, text] pairs to load, named by their path from root: the store's embedded baseline in the order
    build.rs embeds it, then every JSON file in packages/cas/frame/, sorted by name."""
    root = Path(root)
    build = (root / "fork/capsule-store/build.rs").read_text(encoding="utf-8")
    catalogue = re.findall(r'"(catalogue/[^"]+\.json)"', build)
    folders = re.findall(r'paths\.extend\(files\(&schemas\.join\("([^"]+)"\)\)\)', build)
    migrations = 'paths.extend(migrations(&schemas.join("catalogue")));' in build
    if not catalogue or not folders or not migrations:
        raise RuntimeError("fork/capsule-store/build.rs no longer lists its baseline as this script reads it")
    schemas = root / "capsuleer-schemas"

    def json_files(folder):
        return sorted((p for p in folder.iterdir() if p.is_file() and p.suffix == ".json"), key=lambda p: p.name)

    paths = [schemas / name for name in catalogue] + setting_migrations(schemas / "catalogue")
    for folder in folders:
        paths += json_files(schemas / folder)
    paths += json_files(root / "packages/cas/frame")
    return [[p.relative_to(root).as_posix(), p.read_text(encoding="utf-8")] for p in paths]


def load_plan(documents, max_bytes=run_fork.DEFAULT_LOAD_BYTES):
    """The load_world_batch [batch, finish] arguments: one dependency batch, chunked by run-fork.py."""
    return run_fork.ordered_load_requests([[list(d) for d in documents]], max_bytes)


def app_address(port, db, profile, *, app=APP):
    if not DATABASE.fullmatch(db or ""):
        raise ValueError(f"database name {db!r} must be lowercase letters, digits and hyphens")
    if not PROFILE.fullmatch(profile or ""):
        raise ValueError(f"profile {profile!r} must be a Token: a lowercase letter, then letters, digits, _ or -")
    return f"{app}?store=http://127.0.0.1:{port}&db={db}&profile={profile}"


def _pattern(pattern, what):
    def check(text):
        if not pattern.fullmatch(text):
            raise argparse.ArgumentTypeError(f"{text!r} is not a valid {what}")
        return text
    return check


def _port(text):
    try:
        value = int(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"{text!r} is not a port number") from None
    if not 1 <= value <= 65535:
        raise argparse.ArgumentTypeError(f"port {value} is outside 1..65535")
    return value


def argument_parser(*, description=None, data_dir=DATA_DIR, reset=True):
    """The shared store options, also used by the CAS launcher without its own copy of their validation."""
    parser = argparse.ArgumentParser(description=description or __doc__.split("\n\n")[0])
    parser.add_argument("--port", type=_port, default=3299, help="the standalone's port on 127.0.0.1 (default 3299)")
    parser.add_argument("--db", type=_pattern(DATABASE, "database name"), default="capsuleer-dev")
    parser.add_argument("--profile", type=_pattern(PROFILE, "profile (a Token)"), default="owner")
    parser.add_argument("--data-dir", type=Path, default=data_dir, help=f"data, logs and CLI config (default {data_dir})")
    parser.add_argument("--standalone", type=Path, default=STANDALONE)
    parser.add_argument("--cli", type=Path, default=CLI)
    if reset:
        parser.add_argument("--reset", action="store_true", help="clear and reload this script's own database")
    parser.add_argument("--stop", action="store_true", help="stop the standalone this script started")
    return parser


def parse_args(argv):
    return argument_parser().parse_args(argv)


class Refused(Exception):
    pass


def answers(server):
    try:
        request(server, "/v1/ping")
        return True
    except (URLError, OSError):
        return False


def read_state(data):
    path = data / "dev-store.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {"standalone": None, "databases": {}}


def write_state(data, state):
    path = data / "dev-store.json"
    pending = path.with_suffix(".next.json")
    pending.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
    pending.replace(path)


def hidden_run(argv, log, *, cwd=None, report_output=False):
    """Run a child hidden with no stdin, logging output; optionally report only this call's output on failure."""
    diagnostic = ""
    with open(log, "ab+") as out:
        start = out.tell()
        result = subprocess.run([str(a) for a in argv], stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT,
                                creationflags=HIDDEN, cwd=cwd)
        if result.returncode and report_output:
            out.seek(start)
            diagnostic = out.read().decode("utf-8", errors="replace").strip()
    if result.returncode:
        raise Refused(f"{Path(argv[0]).name} {argv[1] if len(argv) > 1 else ''} failed (exit {result.returncode}); see {log}"
                      + (f"\n{diagnostic}" if diagnostic else ""))
    return result


class StopFailed(OSError):
    """The process matched the recorded identity, but stopping it failed: it may still be running."""


def process_creation_time(pid, *, terminate_if=None):
    """Read the OS creation-time integer; optionally terminate only an exact match.

    Windows keeps the queried handle open through TerminateProcess. Linux reads starttime (field 22)
    from /proc as bytes, after the command's closing parenthesis, so spaces, parentheses or bytes that
    aren't UTF-8 in its name are harmless. An unavailable or unreadable identity raises OSError; no
    identity means no permission to signal a recorded PID. A matching process that couldn't be stopped
    raises StopFailed.
    """
    if type(pid) is not int or not 0 < pid <= 0xFFFFFFFF:
        raise OSError("invalid process id")
    if sys.platform != "win32":
        stat = Path(f"/proc/{pid}/stat").read_bytes()
        try:
            created = int(stat.rsplit(b")", 1)[1].split()[19])
        except (IndexError, ValueError) as error:
            raise OSError(f"/proc/{pid}/stat has no start time") from error
        if terminate_if is not None and created == terminate_if:
            try:
                os.kill(pid, signal.SIGTERM)
            except OSError as error:
                raise StopFailed(f"stopping PID {pid} failed: {error}") from error
        return created

    import ctypes
    from ctypes import wintypes

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.GetProcessTimes.argtypes = [wintypes.HANDLE] + [ctypes.POINTER(wintypes.FILETIME)] * 4
    kernel.GetProcessTimes.restype = wintypes.BOOL
    kernel.TerminateProcess.argtypes = [wintypes.HANDLE, wintypes.UINT]
    kernel.TerminateProcess.restype = wintypes.BOOL
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.CloseHandle.restype = wintypes.BOOL
    access = 0x1000 | (0x0001 if terminate_if is not None else 0)  # QUERY_LIMITED_INFORMATION | TERMINATE
    handle = kernel.OpenProcess(access, False, pid)
    if not handle:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        creation, exited, system, user = (wintypes.FILETIME() for _ in range(4))
        if not kernel.GetProcessTimes(handle, ctypes.byref(creation), ctypes.byref(exited),
                                      ctypes.byref(system), ctypes.byref(user)):
            raise ctypes.WinError(ctypes.get_last_error())
        created = (creation.dwHighDateTime << 32) | creation.dwLowDateTime
        if terminate_if is not None and created == terminate_if:
            if not kernel.TerminateProcess(handle, 1):
                raise StopFailed(f"stopping PID {pid} failed: {ctypes.WinError(ctypes.get_last_error())}")
        return created
    finally:
        kernel.CloseHandle(handle)


def stop(args, data):
    state = read_state(data) if data.is_dir() else {"standalone": None, "databases": {}}
    record = state.get("standalone")
    if not record:
        print(f"No standalone started by this script is recorded in {data}; nothing to stop.")
        return 0
    pid, created = record.get("pid"), record.get("creation_time")
    if type(created) is not int or created < 0:
        print("The standalone record has no creation time; forgot it without stopping a process.")
    else:
        try:
            current = process_creation_time(pid, terminate_if=created)
            if current == created:
                print(f"Stopped the standalone this script started (PID {pid}, creation time {created}).")
            else:
                print(f"PID {pid} no longer matches the recorded standalone; forgot it without stopping a process.")
        except StopFailed as error:
            # It is still the standalone this script started, perhaps still running: keep the record for another try.
            print(f"Could not stop the standalone this script started: {error}; its record is kept.", file=sys.stderr)
            return 1
        except OSError as error:
            print(f"Could not verify PID {pid}: {error}; forgot it without stopping a process.", file=sys.stderr)
    state["standalone"] = None
    write_state(data, state)
    return 0


def ensure_standalone(args, data, server, state):
    if answers(server):
        print(f"Using the standalone already answering on {server}.")
        return
    record = state.get("standalone")
    if record and record.get("port") != args.port:
        raise Refused(f"a standalone is already recorded for port {record['port']}; stop it before changing ports")
    log = data / "standalone.log"
    # The standalone signs its tokens with this key pair and creates it when the files don't exist yet. The keys are
    # secrets: they stay in the data folder and are never printed.
    keys = data / "keys"
    keys.mkdir(parents=True, exist_ok=True)
    print(f"Starting the Fork standalone on {server} (data {data / 'fork'}, log {log}).")
    with open(log, "ab") as out:
        child = subprocess.Popen([str(args.standalone), "start", "--listen-addr", f"127.0.0.1:{args.port}",
                                  "--data-dir", str(data / "fork"), "--jwt-pub-key-path", str(keys / "pub.pem"),
                                  "--jwt-priv-key-path", str(keys / "priv8.pem")], stdin=subprocess.DEVNULL, stdout=out,
                                 stderr=subprocess.STDOUT, creationflags=HIDDEN)
    try:
        try:
            created = process_creation_time(child.pid)
        except OSError as error:
            raise Refused(f"could not read the standalone's creation time: {error}; see {log}") from error
        deadline = time.monotonic() + START_SECONDS
        while not answers(server):
            if child.poll() is not None:
                raise Refused(f"the standalone exited (code {child.returncode}) before answering; see {log}")
            if time.monotonic() > deadline:
                raise Refused(f"the standalone didn't answer on {server} within {START_SECONDS} s; see {log}")
            time.sleep(0.5)
        state["standalone"] = {"pid": child.pid, "creation_time": created, "port": args.port}
        write_state(data, state)
    except BaseException:
        # Popen owns this newly started child (its original handle on Windows), not a recorded/re-resolved PID.
        if child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
        raise


def identity(server, db):
    """The database's identity, or None when the server has no such database; anything else is refused."""
    status, body, _ = request(server, f"/v1/database/{quote(db, safe='')}/identity")
    if status == 404:
        return None
    if status != 200:
        raise Refused(f"checking whether {db} exists on {server} returned HTTP {status}; nothing was changed")
    return body.strip()


def wait_for_image(server, db, *, min_revision=0):
    route = f"/v1/database/{quote(db, safe='')}/call/app_image"
    deadline = time.monotonic() + IMAGE_SECONDS
    while True:
        status, body, _ = request(server, route, [])
        if status == 200:
            try:
                reply = json.loads(body)
            except (ValueError, TypeError):
                raise Refused(f"{db}'s app_image returned invalid JSON") from None
            # Fork HTTP calls return positional SATS-JSON: [0, [singleton, revision, image]] or [1, []].
            option = isinstance(reply, list) and len(reply) == 2 and type(reply[0]) is int
            row = reply[1] if option and reply[0] == 0 else None
            if (isinstance(row, list) and len(row) == 3 and type(row[0]) is int and row[0] == 0
                    and type(row[1]) is int and 0 <= row[1] < 2 ** 64 and isinstance(row[2], str)):
                if row[1] >= min_revision:
                    return
                # An accepted refresh schedules an emit; do not hand the app the previous image.
                if time.monotonic() > deadline:
                    raise Refused(f"{db} emitted no app image at revision {min_revision} within {IMAGE_SECONDS} s")
                time.sleep(1)
                continue
            if not (option and reply[0] == 1 and reply[1] == []):
                raise Refused(f"{db}'s app_image returned malformed positional SATS-JSON")
        elif status != 404:
            raise Refused(f"{db}'s app_image failed: HTTP {status}: {body}")
        if time.monotonic() > deadline:
            raise Refused(f"{db} emitted no app image within {IMAGE_SECONDS} s; see {server}'s logs")
        time.sleep(1)


def build_store(data):
    print(f"Building fork/capsule-store for wasm32 (log {data / 'build.log'}).")
    # Cargo discovers the Fork's vendored sources and build environment from cwd, not --manifest-path.
    hidden_run(["cargo", "build", "--release", "--offline", "--target", "wasm32-unknown-unknown",
                "--manifest-path", STORE / "Cargo.toml"], data / "build.log", cwd=STORE)
    if not Path(WASM).is_file():
        raise Refused(f"the build left no module at {WASM}")


def cli_call(args, data, *arguments):
    return hidden_run([args.cli, "--config-path", data / f"cli-{args.port}.toml", *arguments], data / "cli.log",
                      report_output=True)


def publish(args, data, server, clear):
    print(f"Publishing the store to {args.db}{' with its data cleared' if clear else ''} (log {data / 'cli.log'}).")
    cli_call(args, data, "publish", "--no-config", "--server", server, "--bin-path", WASM,
             "--yes=all" if clear else "--yes=skip-login", *(["-c"] if clear else []), args.db)


def module_hash():
    """The sha256 of the store module the last build left."""
    return hashlib.sha256(Path(WASM).read_bytes()).hexdigest()


def republish(args, data, server, *, due=True):
    """Publish this checkout's store module over the database, keeping its data (ticket 2697), and return whether it
    did. It never clears: the host refuses a module whose tables don't fit the held data, and then the old module and
    every row stay. Not `due`, it publishes only when the module built differs from the one last published to the
    database, by the sha256 recorded in the data folder's state (ticket 2759), which a publish records."""
    before = identity(server, args.db)
    try:
        build_store(data)
        module = module_hash()
        state = read_state(data)
        if not due and state["databases"].get(args.db, {}).get("module") == module:
            return False
        publish(args, data, server, clear=False)
    except (Refused, OSError) as error:
        raise Refused(f"CAS refresh could not republish the store module without clearing it; no store writes "
                      f"attempted. {error}") from None
    if identity(server, args.db) != before:
        raise Refused(f"CAS refresh republished {args.db}, but its identity changed; stopping before any store write")
    state["databases"].setdefault(args.db, {})["module"] = module
    write_state(data, state)
    print(f"CAS refresh republished the store module without clearing {args.db}.")
    return True


def publish_and_load(args, data, server, state, clear):
    build_store(data)
    if not (data / f"cli-{args.port}.toml").is_file():
        cli_call(args, data, "login", "--server-issued-login", server)
    publish(args, data, server, clear)
    state["databases"][args.db] = {"identity": identity(server, args.db), "loaded": False, "module": module_hash()}
    write_state(data, state)
    documents = world_documents(ROOT)
    plan = list(load_plan(documents))
    print(f"Loading {len(documents)} documents in {len(plan)} requests.")
    route = f"/v1/database/{quote(args.db, safe='')}/call/load_world_batch"
    for batch in plan:
        status, body, _ = request(server, route, batch)
        if status != 200:
            raise Refused(f"loading {args.db} failed (HTTP {status}): {body}")
    state["databases"][args.db]["loaded"] = True
    write_state(data, state)


def run(args):
    data = Path(args.data_dir).resolve()
    if args.stop:
        return stop(args, data)
    data.mkdir(parents=True, exist_ok=True)
    server = f"http://127.0.0.1:{args.port}"
    state = read_state(data)
    ensure_standalone(args, data, server, state)
    found, mine = identity(server, args.db), state["databases"].get(args.db)
    image_revision = 0
    if found is not None and (not mine or mine.get("identity") != found):
        raise Refused(f"{args.db} on {server} wasn't created by this script (no matching record in {data}); "
                      "refusing to publish over it. Choose another --db.")
    if found is not None and mine.get("loaded") and not args.reset:
        try:
            image_revision = refresh_cas(args, data, server) or 0
        except (Refused, URLError, OSError) as error:
            print(f"CAS refresh unavailable; continuing against the existing store. {error}", file=sys.stderr)
    else:
        publish_and_load(args, data, server, state, clear=found is not None)
    print("Waiting for the store's app image.")
    wait_for_image(server, args.db, min_revision=image_revision)
    print("Open CAS against the store (run `npm run dev` in app/ first):")
    print(app_address(args.port, args.db, args.profile))
    return 0


def main(argv=None):
    args = parse_args(argv)
    try:
        return run(args)
    except Refused as error:
        print(f"dev_store: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
