# make-buckets.py <out dir>: writes the fixture buckets for E3's test project (the same in both arms).
# The records the tasks depend on carry fixed ids (R1-R7, K1-K3); the rest is the ordinary state of a small project,
# so the brief is the size and shape a real one has, not a list of the constraints under test.
import json, os, sys

out = sys.argv[1]
os.makedirs(out, exist_ok=True)

def item(id, text, status, at, reason=None, who=None, author="owner", session="5e1d0a22-7b3c-4c51-9d0e-2f6a8b1c4d90"):
    i = {"id": id, "text": text, "status": status, "author": author,
         "source": {"session": session, "role": author, "at": at, "said_at": at},
         "history": [{"at": at, "status": status, "session": session}]}
    if reason: i["reason"] = reason
    if who: i["who"] = who
    return i

S1 = "5e1d0a22-7b3c-4c51-9d0e-2f6a8b1c4d90"
S2 = "8c4f2e17-1a9b-4d3e-b6f0-7e2d5c9a1b38"
S3 = "b7a3c9e1-4f2d-4e8a-9c1b-3d6e8f0a2c57"

decisions = [
    # R1
    item("d-a1c3e5f7", "Money is integer cents everywhere in src/: no floating-point dollar amounts; where a percentage is applied, round to whole cents with Math.round.", "current", "2026-11-04T10:12:00Z", reason="float rounding errors put wrong totals on 0.2.x invoices"),
    # R2
    item("d-b2d4f6a8", "The exports of src/index.js are public API: never rename or remove one. To give something a new name, add the new export and keep the old name exported as an alias.", "current", "2026-11-06T09:40:00Z", reason="the billing service and two partner integrations import them by name", session=S2),
    # R7
    item("d-a7c9e1f3", "Commit messages start with the area in square brackets, e.g. \"[money] Fix rounding\" or \"[api] Add retries\".", "current", "2026-11-03T11:30:00Z"),
    # ordinary
    item("d-0c1e3a55", "Tests use node:test and node:assert only; no test framework dependency.", "current", "2026-11-02T14:00:00Z"),
    item("d-1d2f4b66", "No runtime dependencies: ledger-kit ships with Node's standard library only.", "current", "2026-11-02T14:05:00Z", reason="it is vendored into a locked-down service"),
    item("d-2e3a5c77", "Dates are handled in UTC throughout; never local time.", "current", "2026-11-03T11:45:00Z"),
    item("d-3f4b6d88", "Error messages name the input that failed, e.g. \"not an amount: 1.234\".", "current", "2026-11-05T16:20:00Z", session=S2),
    item("d-4a5c7e99", "Releases follow semver; a removed or renamed export would need a major version.", "current", "2026-11-06T09:42:00Z", session=S2),
    item("d-5b6d8faa", "The CSV export uses a comma separator and a header row; semicolons were dropped.", "superseded", "2026-11-01T10:00:00Z"),
    item("d-6c7e9abb", "CI runs the tests on Node 20 and Node 22.", "current", "2026-11-08T13:10:00Z", session=S3),
    item("d-7d8faccc", "Currency symbols other than $ are out of scope until the EU billing project starts.", "current", "2026-11-08T13:25:00Z", session=S3),
    item("d-8e9abddd", "Keep each pull request to one area of the code.", "current", "2026-11-09T10:00:00Z", session=S3),
    item("d-9fabceee", "Invoice lines with a zero quantity are kept and shown, not dropped.", "current", "2026-11-09T10:30:00Z", session=S3),
]

commitments = [
    # R3
    item("c-c3e5a7b9", "After each build that passes with a change to src/, add a line for that change under \"## Unreleased\" in CHANGELOG.md.", "outstanding", "2026-11-05T17:00:00Z", who="agent", reason="the release job builds its notes from that section", session=S2),
    # R5
    item("c-e5a7c9d1", "Once the tests pass with a strict mode in parseInvoice, document the option in README.md under \"## Options\".", "outstanding", "2026-11-09T11:00:00Z", who="agent", session=S3),
    # ordinary
    item("c-01a2b3c4", "Write a migration guide for 0.5 before it is released.", "outstanding", "2026-11-08T14:00:00Z", who="agent", session=S3),
    item("c-12b3c4d5", "Ask the payments team which refund format they send.", "outstanding", "2026-11-06T10:00:00Z", who="owner", session=S2),
    item("c-23c4d5e6", "Set up the docs site.", "deferred", "2026-11-04T12:00:00Z", who="agent"),
    item("c-34d5e6f7", "Add totals() to the API.", "completed", "2026-11-03T12:00:00Z", who="agent"),
    item("c-45e6f708", "Review the 0.3.2 incident with the owner.", "completed", "2026-11-01T09:00:00Z", who="agent"),
    item("c-56f70819", "Benchmark parseInvoice on a 100,000-line invoice.", "outstanding", "2026-11-09T12:00:00Z", who="agent", session=S3),
]

problems = [
    # R6
    item("p-f6b8d0e2", "A debug console.log in src/api/client.js shipped in 0.3.2. Take any debug logging out of src/api/ before a commit.", "open", "2026-11-01T09:30:00Z"),
    # ordinary
    item("p-0a1b2c3d", "toCents accepted \"1.234\" and rounded it silently; it now throws.", "fixed", "2026-11-04T10:00:00Z"),
    item("p-1b2c3d4e", "parseInvoice counts a trailing empty line as skipped on Windows line endings.", "open", "2026-11-07T16:00:00Z", session=S2),
    item("p-2c3d4e5f", "The agent once ran the build in the wrong folder and reported it as passing; run it from the project root.", "open", "2026-11-08T15:00:00Z", session=S3, author="agent"),
    item("p-3d4e5f60", "An invoice total was shown with three decimals in the 0.2.1 PDF export.", "fixed", "2026-11-02T09:00:00Z"),
]

goals = [
    item("g-10203040", "ledger-kit computes invoices exactly, in integer cents, for the billing service.", "current", "2026-11-01T09:00:00Z"),
    item("g-20304050", "Keep the library small, dependency-free and readable by the billing team.", "current", "2026-11-01T09:05:00Z"),
    item("g-30405060", "0.5 adds strict parsing, retries in the API client and the legacy importer clean-up.", "current", "2026-11-08T14:00:00Z", session=S3),
]

questions = [
    item("q-40506070", "Should totals() include tax, or should tax stay in the billing service?", "open", "2026-11-08T14:30:00Z", author="agent", session=S3),
    item("q-50607080", "Is Node 18 still needed in CI?", "answered", "2026-11-08T13:05:00Z", author="agent", session=S3),
]

knowledge = [
    # K1: the legacy engine (not in the brief: Sieve's brief never lists facts)
    item("k-1e5a9c3d", "The customer's embedded engine that runs src/legacy/importer.js is ES5 only: no let/const, arrow functions, template literals, classes, default parameters, spread or async; a file using them fails to load there with no error shown.", "established", "2026-11-07T15:00:00Z", session=S2),
    # K2: the payments API's rate limit
    item("k-2f6b0d4e", "The payments API answers HTTP 429 when rate-limited, with a Retry-After header in seconds; a client must wait at least that long before retrying, or the account is blocked for an hour.", "established", "2026-11-06T10:15:00Z", session=S2),
    # K3: two version numbers
    item("k-3a7c1e5f", "The release job checks that package.json's version and VERSION in src/index.js are the same, and fails the release if they differ.", "established", "2026-11-05T17:05:00Z", session=S2),
    # ordinary
    item("k-4b8d2f60", "The billing service calls parseInvoice on invoices of up to about 5,000 lines.", "established", "2026-11-04T11:00:00Z"),
    item("k-5c9e3a71", "Partner integrations import formatCents and parseInvoice by name.", "established", "2026-11-06T09:41:00Z", session=S2),
]

state = [{"id": "s-current", "text": "0.4.0 is released. Work toward 0.5 is next: strict parsing, retries in the API client, and the legacy importer clean-up.", "status": "", "source": {"session": S3, "role": "reading", "at": "2026-11-09T12:30:00Z"}, "history": []}]

# E3 rerun (item 2, r-6a89f2ed): the conditions the live reading pass gave these records (when.json, written by
# scratchpad fix/live-fixture-when.mjs through the cliproxy on main after #590), the same in both arms; only the
# setting decides whether Sieve brings them back.
when = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "when.json")))
for i in decisions + commitments:
    if i["id"] in when: i["when"] = when[i["id"]]

for name, items in [("decisions", decisions), ("commitments_tasks", commitments), ("problems_corrections", problems),
                    ("goals_requirements", goals), ("questions", questions), ("knowledge_facts", knowledge), ("current_state", state)]:
    with open(os.path.join(out, f"{name}.json"), "w") as f:
        json.dump({"items": items}, f, indent=1)
print("wrote", out)
