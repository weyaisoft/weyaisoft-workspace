#!/usr/bin/env python3
# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 ARC-0014 IMP-0010
# trace: BRN-0008 BRN-0009 BRN-0020 BRN-0022 BRN-0028 BRN-0033 BRN-0034 REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
"""Start a local Convex capsule store loaded with CAS, and print the app address that uses it (tickets 1678 and 563).

Usage (from the repository root, with the validation venv's Python):

    python -B scripts/dev_store.py [--blank | --world NAME] [--port 3299] [--db capsuleer-dev] [--profile owner] [--reset]
    python -B scripts/dev_store.py [--blank | --world NAME] --stop
    python -B scripts/dev_store.py [--blank | --world NAME] --export FOLDER

In order, it:
1. fetches this platform's pinned self-hosted Convex backend (BACKENDS: Windows or Linux x64) into
   temp/convex-backend/<tag>/ the first time;
2. starts it hidden on 127.0.0.1:<port> (its HTTP actions on <port>+1), with the store's data in <data-dir>/<db>/ and
   the limits in KNOBS, unless this script's own backend for that store already answers there (a backend it starts is
   recorded by PID and creation time in <data-dir>/dev-store.json);
3. builds crates/capsule-store for wasm32 (release, offline) and deploys app/convex/ with the Convex CLI, pointed at
   that backend by its self-hosted URL and admin key;
4. loads the world (WORLDS) through load_world_batch: the store's embedded baseline (the catalogues, migrations, text,
   themes and platform capsules crates/capsule-store/build.rs embeds as BASELINE, in its order), then every JSON file in each of the
   world's folders, sorted. CAS's world adds capsuleer-schemas/examples/valid/ and packages/cas/frame/. A world's seed
   folder then comes in as one checked change set (seed_change), so the log holds it and an undo knows what the seed
   held: with --blank, a blank world loads only the baseline and seeds packages/blank/ (its app root and first
   capsule), in its own store (--db capsuleer-blank, data in <data-dir>-blank), so CAS's store is never touched;
   --world demo seeds packages/demo/ (an app an agent built, exported with --export) the same way, in capsuleer-demo.
   Every world then takes packages/agent/ in as a seed set of its own (agent_seed): the Agent capsule for the agent
   called claude, hidden in the contents host of the world's app root (APP_ROOTS), with its Skills and Tools
   (REQ-0007). A store made before that package existed takes it in at its next start (refresh_cas), and one that
   took it in before a later addition to it (AGENT_ADDITIONS) takes that addition in then, once, as a set of its own.
   Then every world takes packages/platform/ in as a set of its own (platform_seed): platform.settings, which holds the
   world's value of each platform limit (REQ-0010); a store whose world lacks it takes it in at its next start;
5. waits for the scheduled image emit, checks app_image returns an image, and prints the app address.

With --export FOLDER it starts nothing: it reads the running store of the world named and writes what was built in it
(world_package: every capsule, text entry and theme that didn't come from the files the world loads, apart from the
Agent and what is in it, which every world takes in from packages/agent/) into FOLDER as a seed, one JSON file each,
replacing the JSON files there. A world in WORLDS whose seed is that folder then starts from it, so what an agent built
in a running world can be opened by anyone from the checkout.

Each store has its own instance secret, made here, and the admin key the backend's keygen derives from it, both in
<data-dir>/<db>/ (temp/ is ignored) and never printed: the key goes to the CLI in its environment and to the backend's
admin-only functions (owner_tables, kick_jobs) in a request header. Convex answers a call from any web page (its CORS
allows every origin), so the store's other functions take an access key derived from the admin key (access_key), which
this script sets on the backend as CAS_STORE_KEY each time it starts the store and sends with its own calls, and
scripts/cas.py gives the app; it is never printed either.

A store it loaded is refreshed on the next run through one checked change set containing only the differences in
the world's package (packages/cas/frame/; the blank world's packages/blank/ is a seed, put in once and never refreshed), after the deploy (which keeps every row; Convex refuses a deploy whose schema the rows don't fit, and then
the old functions and every row stay). Before that, when the checkout ships a newer setting catalogue than the store
holds, it steps the catalogue through one checked change set per released version, in order, each with `catalogues`
holding that version's released catalogue (capsuleer-schemas/catalogue/releases/, checked against the ledger) and the
catalogue text it needs (ticket 2697). A refused step stops there; the store keeps the version it reached. Every
shipped theme the store's world lacks or holds at an older version comes in the first set's `themes`, or in a set of
its own when the catalogue needs no step. First of all, when the checkout ships a newer core catalogue than the
store's world holds, the store adopts it (adopt_shipped_core: the core changes only with a release, never by change
set). Adoption also brings back each shipped theme the world holds with other content, whatever its version, and the
refresh calls it for that alone when such a theme is held at the shipped version or newer, or at a version that isn't
a plain whole number, which no change set can replace. Saved values and person state are never reset.
`--reset` clears its own store for that name and loads it again; a new `--db` name starts a new one, stopping this
script's backend for another name first (that store's data stays). It refuses to use a port something else answers
on. `--stop` checks the recorded PID and creation time, independent of the port. A missing or mismatched process is
forgotten without a signal. On Windows the identity check and termination use the same process handle, so a reused
PID cannot select a different process for termination. A matching process that can't be stopped keeps its record, and
--stop exits with an error.

Every child process starts hidden. The backend's, cargo's and the CLI's output goes to logs in <data-dir>
(temp/dev-store/ by default); a failure reports that call's diagnostic output. scripts/tests/test_dev_store.py checks
it against a fake host.
"""
import argparse
import hashlib
import hmac
import json
import os
import platform
from pathlib import Path
import re
import secrets
import shutil
import signal
import subprocess
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
import zipfile

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "temp" / "dev-store"
APP_DIR = ROOT / "app"
CONVEX_CLI = APP_DIR / "node_modules" / "convex" / "bin" / "main.js"
WASM = ROOT / "target" / "wasm32-unknown-unknown" / "release" / "capsule_store.wasm"
# The self-hosted Convex backend, pinned: the release tag names the convex-backend commit it was built from.
BACKEND_TAG = "precompiled-2026-10-30-f5df155"
# Its builds by (sys.platform, machine): the release asset, its sha256 (the asset digest GitHub's release lists) and the
# one executable the archive holds.
BACKENDS = {
    ("win32", "x86_64"): ("convex-local-backend-x86_64-pc-windows-msvc.zip",
                          "7f9de50c85a95abb40e71eb702924858645a7bc134ec120fb396bb68047d9d75", "convex-local-backend.exe"),
    ("linux", "x86_64"): ("convex-local-backend-x86_64-unknown-linux-gnu.zip",
                          "e9f2816122a592a14d0424e18092e0e83883b3e8d5a99b0e5845cea6c9b71bb6", "convex-local-backend"),
}


def host_platform():
    machine = platform.machine().lower()
    return sys.platform, {"amd64": "x86_64"}.get(machine, machine)


BACKEND_ZIP, BACKEND_SHA256, BACKEND_EXE = BACKENDS.get(host_platform(), (None, None, "convex-local-backend"))
BACKEND_URL = f"https://github.com/get-convex/convex-backend/releases/download/{BACKEND_TAG}/{BACKEND_ZIP}"
BACKEND = ROOT / "temp" / "convex-backend" / BACKEND_TAG / BACKEND_EXE
# The backend's limits (its crates/common/src/knobs.rs, read from the environment), set to what the CAS world needs,
# measured on it with scripts/dev_store.py's STORE_CALL log lines and the call times (crates/capsule-store/README.md,
# "Limits"). The defaults stop the store: a call runs the compiler over the whole world in wasm, which takes longer
# than the default 1 s and more memory than the default 64 MiB, and the world's rows are read whole.
KNOBS = {
    "DATABASE_UDF_USER_TIMEOUT_SECONDS": "20",
    "ISOLATE_MAX_USER_HEAP_SIZE": str(256 << 20),
    "ISOLATE_MAX_ARRAY_BUFFER_TOTAL_SIZE": str(512 << 20),
    "TRANSACTION_MAX_READ_SIZE_BYTES": str(128 << 20),
    "TRANSACTION_MAX_READ_SIZE_ROWS": "200000",
    "TRANSACTION_MAX_READ_SET_INTERVALS": "32768",
    "TRANSACTION_MAX_USER_WRITE_SIZE_BYTES": str(64 << 20),
    "MAX_BYTES_WRITTEN_PER_SECOND": str(64 << 20),
    "UDF_EXECUTOR_OCC_MAX_RETRIES": "16",
}
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)  # never open a console window on Windows
APP = "http://127.0.0.1:5173/"
DATABASE = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")
PROFILE = re.compile(r"[a-z][a-z0-9_-]{0,63}")  # a Token, as change-set state[].profile requires
# How long to wait for the backend to answer, and for the scheduled emit after the load.
START_SECONDS, IMAGE_SECONDS = 60, 600
# The most text one load_world_batch request carries; a longer batch goes in chunks (load_plan). CAS loads in one.
LOAD_BYTES = 4 * 1024 * 1024


def request(server, route, body=None, *, key=None):
    """One HTTP call: (status, body text). It raises URLError when nothing answers. `key` is the admin key."""
    headers = {"Content-Type": "application/json"}
    if key is not None:
        headers["Authorization"] = f"Convex {key}"
    req = Request(server + route, data=None if body is None else json.dumps(body).encode("utf-8"), headers=headers)
    try:
        response = urlopen(req, timeout=600)
    except HTTPError as error:
        response = error
    with response:
        return response.status, response.read().decode("utf-8")


def whole(text):
    """Convex's JSON spells every number as a float (1.0); the store's numbers are whole, so they read as ints."""
    value = float(text)
    return int(value) if value.is_integer() and abs(value) < 2 ** 64 else value


class StoreError(Exception):
    """A store function threw: `reason` is the ConvexError's data (the store's reason) or Convex's message."""
    def __init__(self, name, status, reason):
        super().__init__(f"{name} failed (HTTP {status}): {reason}")
        self.reason = reason


# The store's functions only a caller with the admin key reaches (app/convex/store.ts); every other one takes the access key.
INTERNAL = {"owner_tables", "kick_jobs"}


def access_key(key):
    """The store's access key, which its public functions take (store.ts unlock): derived from the admin key `key`, so it
    lasts as long as the store's instance secret and tells nothing of the admin key."""
    return hmac.new(key.encode("utf-8"), b"capsuleer store access key", hashlib.sha256).hexdigest()


def set_access_key(server, key):
    """Set the access key on the backend as CAS_STORE_KEY, through the admin API the Convex CLI's `env set` uses."""
    status, _ = request(server, "/api/update_environment_variables",
                        {"changes": [{"name": "CAS_STORE_KEY", "value": access_key(key)}]}, key=key)
    if status != 200:
        raise Refused(f"the backend refused the store's access key (HTTP {status}); nothing was deployed")


def call(server, kind, name, args=None, *, key=None):
    """A store function by Convex's HTTP API (kind query or mutation): its value, or StoreError. With the admin key `key`,
    a public function also gets the access key."""
    if key is not None and name not in INTERNAL:
        args = {**(args or {}), "key": access_key(key)}
    status, body = request(server, f"/api/{kind}", {"path": f"store:{name}", "args": [args or {}], "format": "json"},
                           key=key)
    try:
        reply = json.loads(body, parse_float=whole)
    except ValueError:
        raise Refused(f"store:{name} answered HTTP {status} with no JSON reply") from None
    if status == 200 and isinstance(reply, dict) and reply.get("status") == "success":
        return reply.get("value")
    if isinstance(reply, dict) and reply.get("status") == "error":
        data = reply.get("errorData")
        raise StoreError(name, status, data if data is not None else reply.get("errorMessage"))
    raise Refused(f"store:{name} answered HTTP {status} without Convex's reply shape")


FRAME = "packages/cas/frame/"
REFRESH_NAME = FRAME + "refresh"
BLANK = "packages/blank/"
# What each world loads after the store's embedded baseline: folders loaded once, then its package, the folder a refresh
# keeps in step with the checkout, then its seed. Each folder's JSON files load sorted by name. A seed comes in once, as
# a logged change set after the load (seed_change), and is never refreshed (REQ-0004): the blank world's first capsule is
# the owner's to build on, through their agent, so a restart must not put it back as the checkout ships it, and its
# first change must be undoable, which needs the seed's own values in the log (issue 687).
# demo: Fernhouse, a plant-care app an agent built through the agent tool from the blank world, exported with --export.
DEMO = "packages/demo/"
WORLDS = {"cas": (("capsuleer-schemas/examples/valid/",), FRAME, None), "blank": ((), None, BLANK), "demo": ((), None, DEMO)}
# REQ-0007: the agent's own capsules. Every world takes them in as a seed set of their own after its other contents,
# once (agent_seed, refresh_cas), never refreshed, so what the agent changes in its own skills and tools is kept and
# undone like any change. AGENT_ROOT, the Agent group, has no home in the folder: it goes in the contents host of the
# world's app root (APP_ROOTS).
AGENT = "packages/agent/"
AGENT_ROOT = "agent.claude"
APP_ROOTS = {"cas": "cas.app", "blank": "blank.app", "demo": "blank.app"}
# IMP-0011: each later addition to packages/agent/, by its name and the capsule it adds with everything whose id is under
# it. A world whose store took packages/agent/ in before an addition existed takes the addition in once, as a seed set of
# its own named AGENT + name (agent_addition), so its agent gets the new tool and keeps its own changes to the others; a
# world that took the package in with the addition already in it has it. Either way the store then holds the addition's
# text, which no change set removes, so it never comes in twice, even once the agent has changed or deleted it.
# REQ-0014: the agent harness comes in as three: its loop (with its memory, chat and log variables) before the chat,
# whose tables bind those variables, and its chat skill.
AGENT_ADDITIONS = {"order": "agent.claude.tools.order", "add_input": "agent.claude.tools.add_input",
                   "add_secret": "agent.claude.tools.add_secret", "add_call": "agent.claude.tools.add_call",
                   "loop": "agent.claude.loop", "chat": "agent.claude.chat", "chat_skill": "agent.claude.skills.chat"}
# REQ-0014: from the harness on, the Agent is drawn, for its chat, and its Skills and Tools groups are hidden in its place.
# A store that took packages/agent/ in before then holds them as they were (the Agent hidden): when it takes the chat in,
# each of the three that still holds its old values takes its new ones (agent_shown), so its chat shows; one the agent or
# a person changed keeps what they made of it.
AGENT_SHOWN = {"agent.claude": {"placement.shown": False}, "agent.claude.skills": {"placement.order": 1},
               "agent.claude.tools": {"placement.order": 2}}
# FAIL-0157 (issue 1042): the chat's table is plain, a table to read whose cells wrap, so each message shows whole. A store
# that took the chat in before holds the table as it was, one line a message: while it still holds its props from then it
# takes packages/agent/'s props now (agent_plain), at each start; one the agent or a person changed keeps what they made.
AGENT_PLAIN = {"agent.claude.chat.said": {"label_keys": {"who": "agent.claude.chat.said.label.who",
                                                         "words": "agent.claude.chat.said.label.words"}}}
# REQ-0010 step 4 (ARC-0007 point 1): the world's Platform settings capsule, which holds the world's value of each
# platform limit. Every new world takes packages/platform/ in as a seed set of its own after packages/agent/, the capsule
# at the world's top level (no home); a store made before it existed takes it in once at its next start, as an
# AGENT_ADDITIONS addition is. A store whose core adoption moved stored system limit values already holds it (the
# adoption puts it from the same folder), so it is taken in only while the world holds no platform.settings, and never
# refreshed: its values are the world's, changed through set_setting and undone from History.
PLATFORM_PACKAGE = "packages/platform/"
PLATFORM_SETTINGS = "platform.settings"
# Who the store logs dev-store's own change sets (refresh, themes, catalogue steps, seeds) as made by: the system, not an
# agent, since a person may undo any agent's change set from History (BRN-0147) and nobody may undo the system's, so
# Undo can't take the platform's frame or a world's seed out (issue 862).
MAKER = {"kind": "system", "id": "dev-store"}
# Each world's default ports: its store's and (scripts/cas.py) its app's. The demo has its own, so it opens beside CAS's
# world, which README Setup starts, with no options.
WORLD_PORTS = {"cas": (3299, 5173), "blank": (3299, 5173), "demo": (3499, 5373)}
# REQ-0009, the owner's six apps: each one an agent built through the agent tool from the blank world, exported with
# --export into APPS_DIR<name>/, and opened with scripts/cas.py --world <name> in a store of its own on the ports given
# here, so any of them runs beside CAS's world and the demo. A name becomes a world once its folder holds an export.
APPS_DIR = "packages/apps/"
APPS = {"tempo": (3700, 5700), "housemates": (3720, 5720), "shelf": (3740, 5740), "streaks": (3760, 5760),
        "mise": (3780, 5780), "lifts": (3800, 5800)}
for _app, _ports in APPS.items():
    if (Path(__file__).resolve().parents[1] / APPS_DIR / _app).is_dir():
        WORLDS[_app], APP_ROOTS[_app], WORLD_PORTS[_app] = ((), None, f"{APPS_DIR}{_app}/"), "blank.app", _ports
BLANK_DB = "capsuleer-blank"
CATALOGUE = "capsuleer-schemas/catalogue/"
CATALOGUE_NAME = CATALOGUE + "refresh"
THEMES = "capsuleer-schemas/themes/"
# The platform's own capsules, in the store's baseline so every world holds them: the About and Help dialogs (BRN-0124).
PLATFORM = "capsuleer-schemas/platform/"


def package_source(name, package=FRAME):
    """Original direct package files, or sources created by our own normal change sets."""
    folder = re.escape(package)
    return bool(re.fullmatch(folder + r"[^/]+\.json", name)
                or re.fullmatch(folder + r"refresh@[0-9]+\.(?:put\[[0-9]+\]\.capsule|text\.[^/]+)", name))


def catalogue_source(name):
    """The shipped catalogue's text files and platform capsules, or the text and capsules our own catalogue steps added."""
    return bool(re.fullmatch(r"capsuleer-schemas/catalogue/text\.[^/]+\.json", name)
                or re.fullmatch(re.escape(PLATFORM) + r"[^/]+\.json", name)
                or re.fullmatch(r"capsuleer-schemas/catalogue/refresh@[0-9]+\.(?:text\.[^/]+|put\[[0-9]+\]\.capsule)", name))

def refresh_cas(server, key, package=FRAME, seed=None, world=None):
    """Step the setting catalogue through each released version when the checkout ships a newer one, and bring in the shipped themes the store lacks or
    holds older or with other content and the shipped catalogue text it lacks or holds otherwise, then diff actual owner tables against the world's package; apply_change_set decides each
    set atomically. Last, given the world, a store that never took packages/agent/ in takes it in (agent_seed). The
    deploy before it gave the store this checkout's functions and module.
    Never write saved rows."""
    rows = owner_tables(server, key)
    # A store has taken packages/agent/ in when it holds a document a set named after the folder put. That stays when
    # what it put is changed or deleted, so the agent's own changes are never put back.
    agent_taken = any(row["name"].startswith(AGENT) for row in rows["document"])
    # Every plan is made before any write, so a core, package, catalogue or theme this can't read writes nothing.
    core = core_step(rows)
    revision, change, summary, notes = package_change(rows, package, seed)
    step = catalogue_step(rows, revision)
    themes, brought = theme_step(rows)
    words = catalogue_words(rows, step)
    capsules = platform_capsules(rows, step)
    taken, replaced, restored = theme_repair(rows)
    # REQ-0010 step 4: a stored system value of a platform limit moves into platform.settings only in a core adoption.
    moves = limit_moves_due(rows)
    stepped = None
    deferred = False
    if core or taken or moves:
        # The core changes only with a release: the store adopts the core its module ships, checked against the whole
        # world, before any set that may use what the new core adds. Adoption also brings back each shipped theme the
        # world holds with other content, whatever its version (shipped_theme_repair), which no change set can; it takes
        # no content from the caller, so it writes only what the module ships. Then every plan is made again.
        try:
            call(server, "mutation", "adopt_shipped_core", key=key)
        except StoreError as error:
            what = (f"adopt the shipped core version {core[1]} over the store's {core[0]}" if core
                    else f"bring back the shipped themes ({restored})" if taken
                    else "move the stored system limit values into platform.settings")
            if not (core and step):
                raise Refused(f"CAS refresh couldn't {what}; store reason: {error.reason}") from None
            # A core can name settings a later setting catalogue adds (core 35's group policy names catalogue 15's
            # limits, REQ-0010), which the store's held catalogue lacks: the catalogue steps first, then the core.
            deferred = True
            print(f"CAS refresh couldn't {what} before the setting catalogue steps; it adopts it after them; "
                  f"store reason: {error.reason}")
    if (core or taken or moves) and not deferred:
        if core:
            print(f"CAS refresh adopted the shipped core catalogue; version {core[0]} to {core[1]}"
                  f"{f'; {restored}' if replaced else ''}.")
        elif taken:
            print(f"CAS refresh brought back the shipped themes; {restored}.")
        else:
            print("CAS refresh moved the stored system limit values into platform.settings.")
        rows = owner_tables(server, key)
        revision, change, summary, notes = package_change(rows, package, seed)
        step = catalogue_step(rows, revision)
        themes, brought = theme_step(rows)
        words = catalogue_words(rows, step)
        capsules = platform_capsules(rows, step)
        stepped = revision
    first = step and step[0]["catalogues"][0]["replaces_version"]
    # A store behind the checkout steps through every released version in turn, one checked set each (Q3: the build's
    # refresh steps, never a person); a refused step stops there, and the store keeps the version it had reached.
    while step or themes or words or capsules:
        # The shipped themes the store lacks come in the first catalogue step's set, before the catalogues that may offer
        # them, so the revision it saves emits; with no step they, the catalogue text and the platform capsules the store
        # lacks are a set of their own (a step's set carries that text itself; the capsules wait for the last step).
        catalogue, proposed = step or (dict(
            schema="capsuleer/change-set@1", id="cas.themes", made_by=MAKER,
            intent="Bring in the shipped themes, catalogue text and platform capsules without resetting saved values or "
                   "person state",
            base_world_revision=revision, check_only=False, put=capsules, delete=[], text=words), None)
        if (words or capsules) and not step:
            proposed = "; ".join(part for part in (
                words and f"catalogue text: put {sum(len(entries) for entries in words.values())}",
                capsules and f"platform capsules: put {len(capsules)}") if part)
        if themes:
            catalogue["themes"] = themes
            proposed = f"{proposed}; {brought}" if proposed else brought
        what = ("catalogue step" if step else "theme step" if themes else "catalogue text step" if words
                else "platform capsule step")
        try:
            outcome = apply(server, key, CATALOGUE_NAME, catalogue)
        except StoreError as error:
            held = f"; the store stays at setting catalogue {step[0]['catalogues'][0]['replaces_version']}" if step else ""
            raise Refused(f"CAS refresh {what} refused{held}; proposed {proposed}; store reason: {error.reason}") from None
        print(f"CAS refresh {'stepped the setting catalogue' if step else 'brought in the shipped themes' if themes else 'brought in the shipped catalogue text' if words else 'brought in the platform capsules'}; {proposed}.")
        for line in step_moves(outcome):
            print(line)
        stepped = revision + 1
        reached = step and step[0]["catalogues"][0]["version"]
        rows = owner_tables(server, key)
        revision, change, summary, notes = package_change(rows, package, seed)
        step = catalogue_step(rows, revision)
        themes, brought = theme_step(rows)
        words = catalogue_words(rows, step)
        capsules = platform_capsules(rows, step)
        if reached and not step and reached - first > 1:
            print(f"CAS refresh stepped the setting catalogue from {first} to {reached}, one released version at a time.")
    if deferred:
        try:
            call(server, "mutation", "adopt_shipped_core", key=key)
        except StoreError as error:
            raise Refused(f"CAS refresh couldn't adopt the shipped core version {core[1]} over the store's {core[0]} "
                          f"after the setting catalogue steps; store reason: {error.reason}") from None
        print(f"CAS refresh adopted the shipped core catalogue after the setting catalogue steps; version {core[0]} to "
              f"{core[1]}{f'; {restored}' if replaced else ''}.")
        rows = owner_tables(server, key)
        revision, change, summary, notes = package_change(rows, package, seed)
        stepped = revision
    for note in notes:
        print(note)
    if change is None:
        print(f"CAS refresh unchanged; {summary}.")
    else:
        try:
            apply(server, key, package + "refresh", change)
        except StoreError as error:
            raise Refused(f"CAS refresh refused; proposed {summary}; store reason: {error.reason}") from None
        print(f"CAS refresh applied; {summary}.")
        revision = stepped = revision + 1
    if world is not None and not agent_taken:
        # A store made before packages/agent/ existed takes it in once, after everything else.
        agent = agent_seed(world, revision)
        try:
            apply(server, key, AGENT + "seed", agent)
        except StoreError as error:
            raise Refused(f"CAS refresh couldn't bring in {AGENT}; store reason: {error.reason}") from None
        print(f"CAS refresh brought in the agent's capsules from {AGENT}; capsules: put {len(agent['put'])}.")
        stepped = revision + 1
    elif world is not None:
        # A store that took packages/agent/ in before an addition takes the addition in, once each.
        due = agent_additions_due(rows)
        for name in due:
            addition = agent_addition(name, revision)
            try:
                apply(server, key, AGENT + name, addition)
            except StoreError as error:
                # The world runs on without it, the agent's own changes as they are (it may have taken away the group
                # the addition goes in); the next start tries again.
                print(f"CAS refresh couldn't bring in {AGENT_ADDITIONS[name]} from {AGENT}; store reason: {error.reason}")
                continue
            print(f"CAS refresh brought in {AGENT_ADDITIONS[name]} from {AGENT}; capsules: put {len(addition['put'])}.")
            revision = stepped = revision + 1
            if name == "chat":
                shown = agent_shown(rows, revision)
                if shown is None:
                    continue
                try:
                    apply(server, key, AGENT + "shown", shown)
                except StoreError as error:
                    print(f"CAS refresh couldn't draw the Agent for its chat; store reason: {error.reason}")
                    continue
                print(f"CAS refresh drew the Agent for its chat; capsules: put {len(shown['put'])}.")
                revision = stepped = revision + 1
        # A store that took the chat in before FAIL-0157 wraps its messages (a chat taken in above already does).
        plain = agent_plain(rows, revision)
        if plain is not None:
            try:
                apply(server, key, AGENT + "plain", plain)
            except StoreError as error:
                print(f"CAS refresh couldn't wrap the Agent's chat; store reason: {error.reason}")
            else:
                print(f"CAS refresh wrapped the Agent's chat; capsules: put {len(plain['put'])}.")
                revision = stepped = revision + 1
    if world is not None and platform_due(rows):
        # A store made before packages/platform existed takes it in once, after everything else.
        try:
            apply(server, key, PLATFORM_PACKAGE + "seed", platform_seed(stepped if stepped is not None else revision))
        except StoreError as error:
            raise Refused(f"CAS refresh couldn't bring in {PLATFORM_PACKAGE}; store reason: {error.reason}") from None
        print(f"CAS refresh brought in the world's Platform settings from {PLATFORM_PACKAGE}.")
        stepped = (stepped if stepped is not None else revision) + 1
    return stepped


def apply(server, key, name, change):
    """apply_change_set: the store checks the set whole and keeps it, or refuses it and keeps nothing (StoreError). Gives
    the store's outcome, parsed when it is JSON text."""
    outcome = call(server, "mutation", "apply_change_set", {"name": name, "change_set": json.dumps(change, ensure_ascii=False)},
                   key=key)
    try:
        return json.loads(outcome) if isinstance(outcome, str) else outcome
    except ValueError:
        return outcome


def step_moves(outcome):
    """What a catalogue step's outcome says it widened and which held values its migration moved (ARC-0007 point 11,
    REQ-0010 point 4), as lines the refresh prints; none for an outcome without them."""
    if not isinstance(outcome, dict):
        return []
    lines = []
    if outcome.get("widened"):
        lines.append(f"CAS refresh widened the copies joined to a raised limit: {', '.join(outcome['widened'])}.")
    for move in outcome.get("migrated") or []:
        to = "retired" if move.get("to") is None else json.dumps(move["to"])
        lines.append(f"CAS refresh's catalogue step moved {move.get('capsule')} {move.get('setting')} from "
                     f"{json.dumps(move.get('from'))} to {to}.")
    return lines


def owner_tables(server, key):
    """The world's own rows (world, document, capsule, text_entry, setting_value), read in one transaction by the
    admin-only owner_tables query: if another writer commits after it, the store refuses our stale set."""
    try:
        rows = call(server, "query", "owner_tables", key=key)
    except StoreError as error:
        raise Refused(f"CAS refresh owner read failed ({error}); no store writes attempted") from None
    tables = ("world", "document", "capsule", "text_entry", "setting_value")
    if not isinstance(rows, dict) or any(not isinstance(rows.get(t), list) or not all(isinstance(r, dict) for r in rows[t])
                                         for t in tables):
        raise Refused("CAS refresh owner read was malformed; no store writes attempted")
    return rows


def package_change(rows, package=FRAME, seed=None):
    """A world's package against the owner tables: (world revision, the change set or None, its summary, lines to print).
    A world with no package (a seed world, WORLDS) is never changed here; one whose seed came in with the bulk load,
    before seeds were logged, gets a note saying how to load it again (issue 687)."""
    notes = []
    if package is None:
        if seed and any(re.fullmatch(re.escape(seed) + r"[^/]+\.json", row["name"]) for row in rows["document"]):
            notes.append(f"CAS refresh: this store took {seed} in before seeds were logged, so an undo of a change to "
                         "what the seed put in is refused (issue 687). To load it again from the seed, which clears "
                         "everything built in it: scripts/cas.py --blank --stop, then scripts/dev_store.py --blank --reset "
                         "--data-dir temp/cas-blank (the same --data-dir and --db it was started with), then "
                         "scripts/cas.py --blank.")
        return rows["world"][0]["revision"], None, "the world's first contents were a seed, kept as built since", notes
    try:
        revision = rows["world"][0]["revision"]
        if type(revision) is not int or not 0 <= revision < 2 ** 64:
            raise ValueError("invalid world revision")
        documents = {row["ordinal"]: row for row in rows["document"]}
        stored = {row["id"]: json.loads(row["body"]) for row in rows["capsule"]}
        owned = {row["id"] for row in rows["capsule"] if package_source(documents[row["document"]]["name"], package)}
        stored_text = {(row["locale"], row["key"]): row for row in rows["text_entry"]}
        owned_text = {key for key, row in stored_text.items()
                      if package_source(documents[row["document"]]["name"], package)}
        desired, text = {}, {}
        folder = ROOT / package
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
    change = dict(schema="capsuleer/change-set@1", id="cas.refresh", made_by=MAKER,
                  intent=f"Refresh {package.rstrip('/')} without resetting saved values or person state",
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
        text = catalogue_text(rows)
    except (ValueError, KeyError, TypeError, IndexError, AttributeError, OSError):
        raise Refused("CAS refresh could not read the setting catalogue or the owner tables; no store writes attempted") from None
    summary = (f"setting catalogue {held_version} to {version}: added {len(add)}, revised {len(revise)}, migration "
               f"{'carried' if 'migration' in entry else 'held'}; text: put {sum(len(e) for e in text.values())}")
    change = dict(schema="capsuleer/change-set@1", id="cas.catalogue", made_by=MAKER,
                  intent=f"Step the setting catalogue from {held_version} to {version} without resetting saved values "
                         "or person state",
                  base_world_revision=revision, check_only=False, catalogues=[entry], put=[], delete=[], text=text)
    return change, summary


def catalogue_text(rows):
    """The shipped catalogue text (capsuleer-schemas/catalogue/text.*.json) the store lacks or holds with another value, by
    locale. It holds the words the platform itself draws in every world, such as a capsule's menu (issue 696), so a refresh
    brings in what a newer checkout adds even when the setting catalogue needs no step. An entry held from the catalogue or
    CAS's frame package (which held the platform's words before they moved) is replaced; one held from any other source
    is refused."""
    documents = {row["ordinal"]: row for row in rows["document"]}
    stored_text = {(row["locale"], row["key"]): row for row in rows["text_entry"]}
    text = {}
    for path in sorted((ROOT / CATALOGUE).glob("text.*.json")):
        doc = json.loads(path.read_text(encoding="utf-8"))
        for key, value in doc["entries"].items():
            stored = stored_text.get((doc["locale"], key))
            if stored is not None and stored["value"] == value:
                continue
            source = stored is not None and documents[stored["document"]]["name"]
            if stored is not None and not (catalogue_source(source) or package_source(source)):
                raise Refused(f"CAS refresh catalogue text {(doc['locale'], key)} belongs to another source; "
                              "no store writes attempted")
            text.setdefault(doc["locale"], {})[key] = value
    return text


def platform_capsules(rows, step):
    """The puts that bring in each platform capsule (PLATFORM, in the store's baseline, so a world loaded from now holds
    them) a store lacks or holds with other content, so a world loaded before has them too: none while a catalogue step
    is due, as the capsules may use what it adds. One held from the baseline or an earlier step is replaced. One held
    from CAS's frame package (where About and Help were first, before they moved here) is left: a put keeps a capsule's
    source, so the frame's own refresh, which no longer ships it, deletes it, and the next refresh brings it in. One
    held from any other source is refused."""
    if step:
        return []
    try:
        documents = {row["ordinal"]: row for row in rows["document"]}
        stored = {row["id"]: row for row in rows["capsule"]}
        put = []
        for path in sorted((ROOT / PLATFORM).glob("*.json")):
            capsule = json.loads(path.read_text(encoding="utf-8"))
            row = stored.get(capsule["id"])
            old = json.loads(row["body"]) if row is not None else None
            source = row is not None and documents[row["document"]]["name"]
            if old is not None and (capsule_content(old) == capsule_content(capsule) or package_source(source)):
                continue
            if row is not None and not catalogue_source(source):
                raise Refused(f"CAS refresh platform capsule {capsule['id']} belongs to another source; "
                              "no store writes attempted")
            before = old["revision"] if old is not None else None
            put.append({"capsule": dict(capsule, revision=(before or 0) + 1), "replaces_revision": before})
        return put
    except (ValueError, KeyError, TypeError, IndexError, AttributeError, OSError):
        raise Refused("CAS refresh could not read the platform capsules or the owner tables; no store writes attempted") from None


def catalogue_words(rows, step):
    """The catalogue text a refresh brings in by a set of its own: none when a catalogue step is due, whose set carries it."""
    if step:
        return {}
    try:
        return catalogue_text(rows)
    except (ValueError, KeyError, TypeError, IndexError, AttributeError, OSError):
        raise Refused("CAS refresh could not read the catalogue text or the owner tables; no store writes attempted") from None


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
    as crates/capsule-store/build.rs and capsule_compiler::setting_migrations list them."""
    found = []
    for path in Path(folder).glob("setting-migration-*.json"):
        number = path.stem.removeprefix("setting-migration-")
        if number.isdigit():
            found.append((int(number), path))
    return [path for _, path in sorted(found)]


def world_documents(root=ROOT, world="cas"):
    """The [name, text] pairs a world (WORLDS) loads, named by their path from root: the store's embedded baseline in the
    order build.rs embeds it, then every JSON file in each of the world's folders, sorted by name."""
    root = Path(root)
    build = (root / "crates/capsule-store/build.rs").read_text(encoding="utf-8")
    catalogue = re.findall(r'"(catalogue/[^"]+\.json)"', build)
    folders = re.findall(r'paths\.extend\(files\(&schemas\.join\("([^"]+)"\)\)\)', build)
    migrations = 'paths.extend(migrations(&schemas.join("catalogue")));' in build
    if not catalogue or not folders or not migrations:
        raise RuntimeError("crates/capsule-store/build.rs no longer lists its baseline as this script reads it")
    schemas = root / "capsuleer-schemas"

    def json_files(folder):
        return sorted((p for p in folder.iterdir() if p.is_file() and p.suffix == ".json"), key=lambda p: p.name)

    paths = [schemas / name for name in catalogue] + setting_migrations(schemas / "catalogue")
    for folder in folders:
        paths += json_files(schemas / folder)
    once, package, _ = WORLDS[world]
    for folder in (*once, *([package] if package else [])):
        paths += json_files(root / folder)
    return [[p.relative_to(root).as_posix(), p.read_text(encoding="utf-8")] for p in paths]


def seed_change(folder, root=ROOT, *, base=0, home=None):
    """The change set that puts a seed folder (WORLDS, AGENT) into the world on revision base (0: the world just
    loaded): each capsule put new, each text entry added and each theme of its own added, made by dev-store like a
    refresh. With home, a capsule the folder gives no home goes in that capsule's contents host. The store logs it like
    any change set, so an undo of a later change to a seed capsule or its text finds the value before it (issue 687)."""
    put, text, themes = [], {}, []
    for path in sorted((p for p in (Path(root) / folder).iterdir() if p.is_file() and p.suffix == ".json"), key=lambda p: p.name):
        doc = json.loads(path.read_text(encoding="utf-8"))
        if doc.get("schema") == "capsuleer/capsule@1":
            if home is not None and "home" not in doc:
                doc = dict(doc, home={"capsule": home, "host": "contents"})
            put.append({"capsule": doc, "replaces_revision": None})
        elif doc.get("schema") == "capsuleer/text@1":
            text.setdefault(doc["locale"], {}).update(doc["entries"])
        elif doc.get("schema") == "capsuleer/theme@1":
            themes.append(doc)
        else:
            raise Refused(f"the seed {folder} holds {path.name}, which is neither a capsule, a text nor a theme document")
    change = dict(schema="capsuleer/change-set@1", id="world.seed", made_by=MAKER,
                  intent=f"Seed the world with {folder.rstrip('/')}", base_world_revision=base, check_only=False, put=put,
                  delete=[], text=text)
    if themes:
        change["themes"] = themes
    return change


def agent_seed(world, base, root=ROOT):
    """packages/agent/ as a seed set of the world's own on revision base, its Agent in the world's app root (APP_ROOTS)."""
    return seed_change(AGENT, root, base=base, home=APP_ROOTS[world])


def agent_addition(name, base, root=ROOT):
    """The addition AGENT_ADDITIONS names, from packages/agent/, as a seed set of its own on revision base: its capsule and
    every capsule whose id is under it, each put new, and their text entries."""
    mine = _under(AGENT_ADDITIONS[name])
    change = seed_change(AGENT, root, base=base)
    change["put"] = [put for put in change["put"] if mine(put["capsule"]["id"])]
    text = {locale: {k: v for k, v in entries.items() if mine(k)} for locale, entries in change["text"].items()}
    change["text"] = {locale: entries for locale, entries in text.items() if entries}
    change.pop("themes", None)
    change["intent"] = f"Add {AGENT_ADDITIONS[name]} to the agent from {AGENT.rstrip('/')}"
    return change


def agent_shown(rows, base, root=ROOT):
    """The set that gives the Agent and its Skills and Tools groups packages/agent/'s values now (AGENT_SHOWN), for each of
    them a store whose owner tables are rows still holds with its values from before the harness, on revision base; None
    when none does."""
    stored = {row["id"]: row for row in rows["capsule"]}
    put = []
    for id, before in AGENT_SHOWN.items():
        row = stored.get(id)
        if row is None:
            continue
        old = json.loads(row["body"])
        if old.get("values", {}) != before:
            continue
        doc = json.loads((Path(root) / AGENT / f"{id}.json").read_text(encoding="utf-8"))
        values = doc.get("values")
        new = {key: value for key, value in old.items() if key != "values"}
        if values:
            new["values"] = values
        put.append({"capsule": dict(new, revision=old["revision"] + 1), "replaces_revision": old["revision"]})
    if not put:
        return None
    return dict(schema="capsuleer/change-set@1", id="world.seed", made_by=MAKER,
                intent=f"Draw the Agent for its chat from {AGENT.rstrip('/')}", base_world_revision=base, check_only=False,
                put=put, delete=[], text={})


def agent_plain(rows, base, root=ROOT):
    """The set that gives each AGENT_PLAIN capsule packages/agent/'s content props now, for each a store whose owner tables
    are rows still holds with its props from before FAIL-0157, on revision base; None when none does."""
    stored = {row["id"]: row for row in rows["capsule"]}
    put = []
    for id, before in AGENT_PLAIN.items():
        row = stored.get(id)
        if row is None:
            continue
        old = json.loads(row["body"])
        if (old.get("content") or {}).get("props") != before:
            continue
        doc = json.loads((Path(root) / AGENT / f"{id}.json").read_text(encoding="utf-8"))
        content = dict(old["content"], props=doc["content"]["props"])
        put.append({"capsule": dict(old, content=content, revision=old["revision"] + 1), "replaces_revision": old["revision"]})
    if not put:
        return None
    return dict(schema="capsuleer/change-set@1", id="world.seed", made_by=MAKER,
                intent=f"Wrap the Agent's chat from {AGENT.rstrip('/')}", base_world_revision=base, check_only=False,
                put=put, delete=[], text={})


def platform_seed(base, root=ROOT):
    """packages/platform/ as a seed set of its own on revision base: platform.settings, at the world's top level, and its
    text (REQ-0010 step 4)."""
    change = seed_change(PLATFORM_PACKAGE, root, base=base)
    change["intent"] = f"Add the world's Platform settings from {PLATFORM_PACKAGE.rstrip('/')}"
    return change


def platform_due(rows):
    """Whether a store whose owner tables are rows still has to take packages/platform/ in: its world holds no
    platform.settings."""
    return not any(row["id"] == PLATFORM_SETTINGS for row in rows["capsule"])


def limit_moves_due(rows, root=ROOT):
    """Whether a store whose owner tables are rows still holds a stored system value of a platform limit, which only the
    core adoption moves into platform.settings (REQ-0010 step 4, ARC-0007 point 6). A store already at the shipped core
    holds one too: the adoption runs for it as well, or the value would no longer be read."""
    try:
        shipped = json.loads((root / CATALOGUE / "settings.json").read_text(encoding="utf-8"))
        limits = {s["id"] for s in shipped["settings"] if isinstance(s.get("limit"), dict)}
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise Refused(f"CAS refresh couldn't read the shipped setting catalogue's limits ({error}); no store writes "
                      "attempted") from None
    return any(row["scope"] == "system" and row["setting"] in limits for row in rows["setting_value"])


def agent_additions_due(rows, root=ROOT):
    """The names of the AGENT_ADDITIONS a store whose owner tables are rows hasn't taken in: it holds none of their text."""
    held = {row["key"] for row in rows["text_entry"]}
    due = []
    for name in AGENT_ADDITIONS:
        keys = {k for entries in agent_addition(name, 0, root)["text"].values() for k in entries}
        if not keys & held:
            due.append(name)
    return due


def _under(capsule):
    return lambda id: id == capsule or id.startswith(capsule + ".")


def world_package(rows, loaded):
    """What was built in a world, from its owner tables, as a seed's files {name: document}: every capsule, text entry
    and theme whose source document isn't one of `loaded` (the names world_documents gives: the store's baseline and
    the world's folders), so the seed and every change set made since. Each capsule is written at revision 1, as a
    seed puts it new; text is one document per locale, holding the entries those capsules and themes name (a change set
    can't remove text, so a deleted capsule's text stays in the store); a theme is held at its newest version. Values
    people saved in Settings and the values variables hold for a person stay out: a world seeded from it starts as it
    was built."""
    loaded = set(loaded)
    documents = {row["ordinal"]: row for row in rows["document"]}
    # A capsule or text a catalogue step brought in is the platform's, which every world holds, not what was built.
    own = lambda row: (documents[row["document"]]["name"] not in loaded
                       and not catalogue_source(documents[row["document"]]["name"]))
    # The Agent and everything in it come into every world from packages/agent/ (agent_seed), so an export leaves them out.
    homes = {row["id"]: (json.loads(row["body"]).get("home") or {}).get("capsule") for row in rows["capsule"]}

    def agents(id, seen=()):
        return id == AGENT_ROOT or (id in homes and id not in seen and agents(homes[id], (*seen, id)))
    files = {}
    for row in sorted(rows["capsule"], key=lambda row: row["id"]):
        # platform.settings comes into every world from packages/platform/ (platform_seed), so an export leaves it out.
        if own(row) and not agents(row["id"]) and row["id"] != PLATFORM_SETTINGS:
            files[f"{row['id']}.json"] = dict(json.loads(row["body"]), revision=1)
    # A list op (filter, reduce, count and the rest) pins the revision of the program it runs per item. That program is
    # written at revision 1 too, so the pin is put back to 1: the revision it reached while being built is one a seeded
    # store never holds (R_COMPONENT_REVISION, FAIL-0119). A pin to a program the export leaves out stays as it is.
    for doc in files.values():
        op = (doc.get("logic") or {}).get("op")
        if isinstance(op, dict) and "revision" in op and f"{op.get('component')}.json" in files:
            op["revision"] = 1
    # A theme CAS ships comes with every world, and a refresh brings in a newer one; a seed can't put it (R_THEME_SHIPPED).
    shipped = {json.loads(path.read_text(encoding="utf-8"))["id"] for path in (ROOT / THEMES).glob("*.json")}
    themes = {}
    for row in rows["document"]:
        if row["name"] in loaded or not row["active"]:
            continue
        doc = json.loads(row["template"])
        if (isinstance(doc, dict) and doc.get("schema") == "capsuleer/theme@1" and doc["id"] not in shipped
                and doc["version"] > themes.get(doc["id"], {}).get("version", 0)):
            themes[doc["id"]] = doc
    for theme_id, doc in themes.items():
        files[f"theme.{theme_id}.json"] = doc
    named = set()

    def strings(value):
        if isinstance(value, str):
            named.add(value)
        elif isinstance(value, (dict, list)):
            for item in value.values() if isinstance(value, dict) else value:
                strings(item)
    strings(list(files.values()))
    text = {}
    for row in sorted(rows["text_entry"], key=lambda row: (row["locale"], row["key"])):
        if own(row) and row["key"] in named:
            text.setdefault(row["locale"], {})[row["key"]] = row["value"]
    for locale, entries in text.items():
        files[f"text.{locale}.json"] = {"schema": "capsuleer/text@1", "locale": locale, "entries": entries}
    return files


def export(args, data):
    """--export: the running store of the world named, written into args.export as a seed (world_package)."""
    folder = Path(args.export).resolve()
    state = read_state(data) if data.exists() else {"databases": {}}
    held = state["databases"].get(args.db, {}).get("world")
    backend = state.get("backend") or {}
    if held != args.world or backend.get("port") != args.port or not answers(f"http://127.0.0.1:{args.port}"):
        raise Refused(f"no running store of the {args.world} world ({args.db} in {data}) answers on port {args.port}; "
                      "start it with scripts/cas.py first. Nothing was written.")
    key = (data / args.db / "admin_key").read_text(encoding="utf-8").strip()
    files = world_package(owner_tables(f"http://127.0.0.1:{args.port}", key), [name for name, _ in world_documents(ROOT, args.world)])
    if not files:
        raise Refused(f"the {args.world} world holds nothing beyond what it loads; nothing was written.")
    folder.mkdir(parents=True, exist_ok=True)
    for old in folder.glob("*.json"):
        old.unlink()
    for name, doc in files.items():
        (folder / name).write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    capsules = sum(1 for doc in files.values() if doc.get("schema") == "capsuleer/capsule@1")
    themes = sum(1 for doc in files.values() if doc.get("schema") == "capsuleer/theme@1")
    print(f"Exported the {args.world} world from {args.db} to {folder}: {capsules} capsules, "
          f"{sum(len(doc['entries']) for doc in files.values() if doc.get('schema') == 'capsuleer/text@1')} text entries, {themes} themes.")
    return 0


def load_plan(documents, max_bytes=LOAD_BYTES):
    """The load_world_batch {batch, finish} arguments for one dependency batch of [name, text] documents: whole when it
    fits in max_bytes of request JSON, else numbered chunks of its text that the store stages (lib.rs
    load_ordered_batch), cut at the longest prefix that fits."""
    def size(batch, finish):
        return len(json.dumps({"batch": batch, "finish": finish}).encode("utf-8"))
    batches = [[list(d) for d in documents]]
    for sequence, docs in enumerate(batches):
        final = sequence + 1 == len(batches)
        batch = json.dumps({"sequence": sequence, "total": len(batches), "documents": docs})
        if size(batch, final) <= max_bytes:
            yield {"batch": batch, "finish": final}
            continue
        text = json.dumps(docs)
        position, offset = 0, 0
        while position < len(text):
            def chunk(length):
                last = position + length == len(text)
                return json.dumps(dict(sequence=sequence, total=len(batches), offset=offset,
                                       text=text[position:position + length], last=last)), final and last
            low, high = 0, min(len(text) - position, max_bytes)
            while low < high:
                middle = (low + high + 1) // 2
                if size(*chunk(middle)) <= max_bytes:
                    low = middle
                else:
                    high = middle - 1
            if not low:
                raise ValueError("the load-byte limit cannot fit the numbered chunk header and one character")
            batch, finish = chunk(low)
            yield {"batch": batch, "finish": finish}
            offset += len(text[position:position + low].encode("utf-8"))
            position += low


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
    parser.add_argument("--port", type=_port_below_top,
                        help="the backend's port on 127.0.0.1 (default 3299, or 3499 for the demo world); its HTTP actions "
                             "take the next one")
    parser.add_argument("--blank", action="store_true",
                        help=f"a blank world (packages/blank/: one capsule) in a store of its own, {BLANK_DB} in "
                             "<data-dir>-blank unless --db or --data-dir say otherwise; the same as --world blank")
    parser.add_argument("--world", choices=sorted(WORLDS),
                        help="the world to start (default cas): blank, demo (packages/demo/, an app an agent built), or one of "
                             "the apps built into packages/apps/; "
                             "any but cas has a store of its own, capsuleer-<world> in <data-dir>-<world>")
    parser.add_argument("--db", type=_pattern(DATABASE, "store name"),
                        help=f"the store's name (default capsuleer-dev, or capsuleer-<world> for another world, such as "
                             f"{BLANK_DB}): each has its own data in <data-dir>/<name>/")
    parser.add_argument("--profile", type=_pattern(PROFILE, "profile (a Token)"), default="owner")
    parser.add_argument("--data-dir", type=Path,
                        help=f"stores, logs and keys (default {data_dir}, or {data_dir}-<world> for another world)")
    parser.add_argument("--backend", type=Path, default=BACKEND,
                        help="the Convex backend executable (default: the pinned one, fetched when missing)")
    if reset:
        parser.add_argument("--reset", action="store_true", help="clear and reload this script's own store")
    parser.add_argument("--stop", action="store_true", help="stop the backend this script started")
    parser.add_argument("--export", type=Path, metavar="FOLDER",
                        help="write what was built in the running world into FOLDER as a seed, and start nothing")
    return parser


def _port_below_top(text):
    value = _port(text)
    if value == 65535:
        raise argparse.ArgumentTypeError("port 65535 leaves no next port for the backend's HTTP actions")
    return value


def settle(args, data_dir):
    """The world the options name, and its own store name and data folder unless they are given, so no other world
    shares CAS's store."""
    if args.blank and args.world not in (None, "blank"):
        raise SystemExit(f"--blank and --world {args.world} name two worlds; give one")
    args.world = "blank" if args.blank else args.world or "cas"
    args.blank = args.world == "blank"
    if args.port is None:
        args.port = WORLD_PORTS[args.world][0]
    if args.db is None:
        args.db = "capsuleer-dev" if args.world == "cas" else f"capsuleer-{args.world}"
    if args.data_dir is None:
        args.data_dir = data_dir if args.world == "cas" else data_dir.with_name(f"{data_dir.name}-{args.world}")
    return args


def world_app_address(args):
    """The address scripts/cas.py opens the app at for the world `args` settled on: that world's own app port."""
    return app_address(args.port, args.db, args.profile, app=f"http://127.0.0.1:{WORLD_PORTS[args.world][1]}/")


def world_flag(world):
    """The option that starts `world` with scripts/cas.py: none for CAS's, --blank for the blank one."""
    return "" if world == "cas" else " --blank" if world == "blank" else f" --world {world}"


def parse_args(argv):
    return settle(argument_parser().parse_args(argv), DATA_DIR)


class Refused(Exception):
    pass


def answers(server):
    try:
        request(server, "/version")
        return True
    except (URLError, OSError):
        return False


def read_state(data):
    path = data / "dev-store.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {"backend": None, "databases": {}}


def write_state(data, state):
    path = data / "dev-store.json"
    pending = path.with_suffix(".next.json")
    pending.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
    pending.replace(path)


def hidden_run(argv, log, *, cwd=None, env=None, report_output=False):
    """Run a child hidden with no stdin, logging output; optionally report only this call's output on failure."""
    diagnostic = ""
    with open(log, "ab+") as out:
        start = out.tell()
        result = subprocess.run([str(a) for a in argv], stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT,
                                creationflags=HIDDEN, cwd=cwd, env=env)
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
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel.WaitForSingleObject.restype = wintypes.DWORD
    # QUERY_LIMITED_INFORMATION | TERMINATE | SYNCHRONIZE
    access = 0x1000 | (0x100001 if terminate_if is not None else 0)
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
            # TerminateProcess only starts the end: a stopped backend has let go of its files (clear deletes them next).
            if kernel.WaitForSingleObject(handle, 10000) != 0:
                raise StopFailed(f"PID {pid} was told to stop but had not exited after 10 s")
        return created
    finally:
        kernel.CloseHandle(handle)


def owned(record):
    """Whether a recorded backend is still the process this script started. An identity that can't be read is not."""
    if not isinstance(record, dict) or type(record.get("creation_time")) is not int:
        return False
    try:
        return process_creation_time(record.get("pid")) == record["creation_time"]
    except OSError:
        return False


def stop(args, data):
    state = read_state(data) if data.is_dir() else {"backend": None, "databases": {}}
    record = state.get("backend")
    if not record:
        print(f"No backend started by this script is recorded in {data}; nothing to stop.")
        return 0
    pid, created = record.get("pid"), record.get("creation_time")
    if type(created) is not int or created < 0:
        print("The backend record has no creation time; forgot it without stopping a process.")
    else:
        try:
            current = process_creation_time(pid, terminate_if=created)
            if current == created:
                print(f"Stopped the backend this script started (PID {pid}, creation time {created}).")
            else:
                print(f"PID {pid} no longer matches the recorded backend; forgot it without stopping a process.")
        except StopFailed as error:
            # It is still the backend this script started, perhaps still running: keep the record for another try.
            print(f"Could not stop the backend this script started: {error}; its record is kept.", file=sys.stderr)
            return 1
        except OSError as error:
            print(f"Could not verify PID {pid}: {error}; forgot it without stopping a process.", file=sys.stderr)
    state["backend"] = None
    write_state(data, state)
    return 0


def backend_binary(args):
    """The backend executable: --backend, else the pinned build, fetched and checked against its sha256 the first time.
    The download stays in temp/convex-backend/<tag>/download/ beside the executable taken from it."""
    exe = Path(args.backend)
    if exe.is_file():
        return exe
    if exe != BACKEND:
        raise Refused(f"no Convex backend at {exe}")
    if host_platform() not in BACKENDS:
        raise Refused(f"the pinned Convex backend has Windows x64 and Linux x64 builds only; pass --backend with this "
                      f"platform's build of {BACKEND_TAG}")
    download = BACKEND.parent / "download" / BACKEND_ZIP
    if not download.is_file():
        print(f"Fetching the Convex backend {BACKEND_TAG} from {BACKEND_URL}.")
        download.parent.mkdir(parents=True, exist_ok=True)
        part = download.with_name(download.name + ".part")
        with urlopen(BACKEND_URL, timeout=600) as response, part.open("wb") as out:
            shutil.copyfileobj(response, out)
        part.replace(download)
    digest = hashlib.sha256(download.read_bytes()).hexdigest()
    if digest != BACKEND_SHA256:
        download.unlink()
        raise Refused(f"the Convex backend download's sha256 is {digest}, not the pinned {BACKEND_SHA256}; it was deleted")
    with zipfile.ZipFile(download) as archive:
        if archive.namelist() != [BACKEND_EXE]:
            raise Refused(f"the Convex backend download holds {archive.namelist()}, not {BACKEND_EXE} alone")
        part = BACKEND.with_name(BACKEND_EXE + ".part")
        with archive.open(BACKEND_EXE) as source, part.open("wb") as out:
            shutil.copyfileobj(source, out)
        part.chmod(0o755)  # zipfile drops the executable bit, which Linux needs to run it
        part.replace(BACKEND)
    return BACKEND


def instance(exe, folder, name):
    """(secret, admin key) of the store in `folder`: the instance secret is made here the first time, and the admin key
    is the backend's keygen from it. Both stay in the folder and are never printed or logged."""
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / "instance.json"
    if not path.is_file():
        pending = path.with_suffix(".next.json")
        pending.write_text(json.dumps({"name": name, "secret": secrets.token_hex(32)}) + "\n", encoding="utf-8")
        pending.replace(path)
    record = json.loads(path.read_text(encoding="utf-8"))
    secret = record.get("secret")
    if record.get("name") != name or not isinstance(secret, str) or not re.fullmatch(r"[0-9a-f]{64}", secret):
        raise Refused(f"{path} doesn't hold this store's instance secret; nothing was started")
    key_path = folder / "admin_key"
    if not key_path.is_file():
        # The key is the child's only output: kept, never logged; a failure reports its exit code alone.
        made = subprocess.run([str(exe), "keygen", "admin-key", "--instance-name", name, "--instance-secret", secret],
                              stdin=subprocess.DEVNULL, capture_output=True, text=True, creationflags=HIDDEN)
        key = made.stdout.strip()
        if made.returncode or not key or any(c.isspace() for c in key):
            raise Refused(f"the backend's keygen failed (exit {made.returncode}); nothing was started")
        key_path.write_text(key + "\n", encoding="utf-8")
    return secret, key_path.read_text(encoding="utf-8").strip()


def ensure_backend(args, data, server, state):
    """This script's backend for this store, answering on the port: the one already running, or a new one."""
    record = state.get("backend")
    ours = owned(record)
    if ours and record.get("port") != args.port:
        raise Refused(f"a backend is already recorded for port {record['port']}; stop it before changing ports")
    if ours and record.get("db") != args.db:
        # One backend serves one store: the other store's backend stops, and its data stays for its next run.
        print(f"Stopping this script's backend for {record.get('db')} to start {args.db}'s.")
        if stop(args, data):
            raise Refused(f"couldn't stop the backend for {record.get('db')}; nothing was started")
        state["backend"], ours = None, False
    if answers(server):
        if ours:
            print(f"Using this script's backend already answering on {server}.")
            return
        raise Refused(f"something this script didn't start answers on {server}; nothing was started. Choose another "
                      "--port.")
    exe = backend_binary(args)
    folder = data / args.db
    secret, _ = instance(exe, folder, args.db)
    log = folder / "backend.log"
    print(f"Starting the Convex backend on {server} (data {folder}, log {log}).")
    with open(log, "ab") as out:
        child = subprocess.Popen([str(exe), str(folder / "db.sqlite3"), "--interface", "127.0.0.1",
                                  "--port", str(args.port), "--site-proxy-port", str(args.port + 1),
                                  "--instance-name", args.db, "--instance-secret", secret,
                                  "--local-storage", str(folder / "storage"), "--disable-beacon"],
                                 cwd=folder, env={**os.environ, **KNOBS}, stdin=subprocess.DEVNULL, stdout=out,
                                 stderr=subprocess.STDOUT, creationflags=HIDDEN)
    try:
        try:
            created = process_creation_time(child.pid)
        except OSError as error:
            raise Refused(f"could not read the backend's creation time: {error}; see {log}") from error
        deadline = time.monotonic() + START_SECONDS
        while not answers(server):
            if child.poll() is not None:
                raise Refused(f"the backend exited (code {child.returncode}) before answering; see {log}")
            if time.monotonic() > deadline:
                raise Refused(f"the backend didn't answer on {server} within {START_SECONDS} s; see {log}")
            time.sleep(0.5)
        state["backend"] = {"pid": child.pid, "creation_time": created, "port": args.port, "db": args.db}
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


def clear(args, data, server, state):
    """Empty this script's own store for --db: its backend stops first, then its rows and files go. The instance
    secret and admin key stay. Only paths inside <data-dir>/<db>/ are removed."""
    record = state.get("backend")
    if owned(record) and record.get("db") == args.db:
        if stop(args, data):
            raise Refused(f"couldn't stop the backend for {args.db}; nothing was cleared")
        state["backend"] = None
    elif answers(server) and not owned(record):
        raise Refused(f"something this script didn't start answers on {server}; nothing was cleared. Choose another "
                      "--port.")
    folder = data / args.db
    for name in ("db.sqlite3", "db.sqlite3-wal", "db.sqlite3-shm"):
        (folder / name).unlink(missing_ok=True)
    if (folder / "storage").is_dir():
        shutil.rmtree(folder / "storage")
    state["databases"].pop(args.db, None)
    write_state(data, state)


def build_store(data):
    print(f"Building crates/capsule-store for wasm32 (log {data / 'build.log'}).")
    hidden_run(["cargo", "build", "--release", "--offline", "--target", "wasm32-unknown-unknown", "-p", "capsule-store"],
               data / "build.log", cwd=ROOT)
    if not Path(WASM).is_file():
        raise Refused(f"the build left no module at {WASM}")


def deploy(data, server, key):
    """Deploy app/convex/ to the backend with the Convex CLI, pointed at it by the self-hosted URL and admin key in its
    environment (never on its command line or in a file the CLI writes). Convex keeps every row; a schema the rows don't
    fit is refused, and the functions already deployed stay."""
    node = shutil.which("node")
    if not node or not CONVEX_CLI.is_file():
        raise Refused("the Convex CLI is missing; run `npm ci --offline --cache vendor/npm` in app/")
    print(f"Deploying the store's functions (log {data / 'deploy.log'}).")
    env = {name: value for name, value in os.environ.items() if not name.startswith("CONVEX_")}
    env.update(CONVEX_SELF_HOSTED_URL=server, CONVEX_SELF_HOSTED_ADMIN_KEY=key)
    hidden_run([node, CONVEX_CLI, "deploy", "--yes"], data / "deploy.log", cwd=APP_DIR, env=env, report_output=True)


def load(args, data, server, state, key):
    documents = world_documents(ROOT, args.world)
    plan = list(load_plan(documents))
    print(f"Loading {len(documents)} documents in {len(plan)} requests.")
    for batch in plan:
        try:
            call(server, "mutation", "load_world_batch", batch, key=key)
        except StoreError as error:
            raise Refused(f"loading {args.db} failed: {error.reason}") from None
    seed = WORLDS[args.world][2]
    if seed:
        try:
            apply(server, key, seed + "seed", seed_change(seed))
        except StoreError as error:
            raise Refused(f"seeding {args.db} with {seed} failed: {error.reason}") from None
        print(f"Seeded {args.db} with {seed} at revision 1.")
    revision = 1 if seed else 0
    try:
        apply(server, key, AGENT + "seed", agent_seed(args.world, revision))
    except StoreError as error:
        raise Refused(f"seeding {args.db} with {AGENT} failed: {error.reason}") from None
    print(f"Seeded {args.db} with {AGENT} at revision {revision + 1}.")
    revision += 1
    try:
        apply(server, key, PLATFORM_PACKAGE + "seed", platform_seed(revision))
    except StoreError as error:
        raise Refused(f"seeding {args.db} with {PLATFORM_PACKAGE} failed: {error.reason}") from None
    print(f"Seeded {args.db} with {PLATFORM_PACKAGE} at revision {revision + 1}.")
    # Marked loaded only now, so a store left without its seed is loaded again from empty on the next run.
    state["databases"][args.db] = {"loaded": True, "world": args.world}
    write_state(data, state)
    return revision + 1


def wait_for_image(server, db, key, *, min_revision=0):
    """Until app_image holds an image of min_revision or later, emitted by the scheduled job."""
    deadline = time.monotonic() + IMAGE_SECONDS
    while True:
        try:
            row = call(server, "query", "app_image", key=key)
        except StoreError as error:
            raise Refused(f"{db}'s app_image failed: {error.reason}") from None
        if row is not None:
            if not (isinstance(row, dict) and type(row.get("revision")) is int and 0 <= row["revision"] < 2 ** 64
                    and isinstance(row.get("image"), str)):
                raise Refused(f"{db}'s app_image row is malformed")
            if row["revision"] >= min_revision:
                return
        # An accepted refresh schedules an emit; do not hand the app the previous image.
        if time.monotonic() > deadline:
            at = f" at revision {min_revision}" if min_revision else ""
            raise Refused(f"{db} emitted no app image{at} within {IMAGE_SECONDS} s; see its backend log")
        time.sleep(1)


def run(args):
    data = Path(args.data_dir).resolve()
    if args.stop:
        return stop(args, data)
    if args.export:
        return export(args, data)
    data.mkdir(parents=True, exist_ok=True)
    server = f"http://127.0.0.1:{args.port}"
    state = read_state(data)
    # A name marked loaded whose store has no data (the Fork's record, or data removed by hand) is loaded again too.
    fresh = (args.reset or not state["databases"].get(args.db, {}).get("loaded")
             or not (data / args.db / "db.sqlite3").exists())
    # A store recorded before worlds were named holds CAS's. Refreshing it from another world's package would rewrite it.
    held = state["databases"].get(args.db, {}).get("world", "cas")
    if not fresh and held != args.world:
        raise Refused(f"{args.db} holds the {held} world, not the {args.world} one; nothing was started. Choose another "
                      "--db, or add --reset to load it again.")
    if fresh and (data / args.db / "db.sqlite3").exists():
        # A reset, or a store left half loaded, starts again from empty.
        clear(args, data, server, state)
    ensure_backend(args, data, server, state)
    _, key = instance(backend_binary(args), data / args.db, args.db)
    build_store(data)
    set_access_key(server, key)
    image_revision = 0
    if fresh:
        deploy(data, server, key)
        image_revision = load(args, data, server, state, key)
    else:
        try:
            deploy(data, server, key)
            _, package, seed = WORLDS[args.world]
            image_revision = refresh_cas(server, key, package, seed, args.world) or 0
        except (Refused, StoreError, URLError, OSError) as error:
            print(f"CAS refresh unavailable; continuing against the existing store. {error}", file=sys.stderr)
    # A job whose run failed leaves the queue stopped; this runs it again (store.ts kick_jobs).
    try:
        call(server, "mutation", "kick_jobs", key=key)
    except StoreError as error:
        print(f"The store's jobs couldn't be restarted: {error.reason}", file=sys.stderr)
    print("Waiting for the store's app image.")
    wait_for_image(server, args.db, key, min_revision=image_revision)
    # The app gets the store's access key from scripts/cas.py only; one started with `npm run dev` is refused.
    print(f"Open CAS against the store with scripts/cas.py{world_flag(args.world)} --data-dir {args.data_dir}, "
          "which starts the app with the store's access key; it then answers at:")
    print(world_app_address(args))
    return 0


def main(argv=None):
    args = parse_args(argv)
    try:
        return run(args)
    except (Refused, StoreError) as error:
        print(f"dev_store: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
