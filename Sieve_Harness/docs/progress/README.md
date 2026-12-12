# Live harness progress

Author: GPT-6.1 Sol, on behalf of Owner/Author.

Run `python3 -B scripts/serve_progress.py` from the project root. The service binds only to loopback, prints its browser URL and serves the live page, derived progress and schema. The earlier `/REQ-0014.html` URL serves this same live page for compatibility. It does not expose the repository as a directory listing or serve arbitrary project files.

The active view is [index.html](index.html). Its [graph definition](graph.json) owns labels, layout, work phase and source-record links, but contains no status fields. Status is derived on every data request from the four canonical PRD records. The page checks for changes every two seconds, preserves selection and shows a disconnected warning if refresh fails. Renderer changes cause a reload while retaining the node selection in the URL. The server must be restarted after its Python implementation or schema changes.

## Status and evidence

Design records describe a component but never establish implementation. Work sources must identify implementation tasks. Draft or accepted work is not started; completed work needs a passing evidence record and an existing project-owned evidence file. All completed work sources produce implemented status; a mixture of completed and pending work produces in-progress status. Exact source record revisions and evidence paths are visible in node details. These are recorded observations, not a rerun of their checks on every refresh.

Schema preparation is explicitly separate from runtime implementation. The first MVP's schema and runtime groups are implemented with evidence under IMP-0004–0008. This is an unreleased development build, not a claim that every broader draft capability or future GUI is complete. The graph's node details describe the bounded implementation; actual release history will use real version snapshots.

The integrated design adds five groups under IMP-0009–0013. Contract preparation, context/repair and tool usability are verified within [bounded acceptance](../integrated-acceptance.md), with subtask evidence under IMP-0014–0016. Optional code identity and bucket/retrieval engines remain draft/not started. The graph has fifteen implemented groups and two unstarted optional groups; TST-0006 retains broader unproven benefit questions. The canvas height follows configured rows at the existing node scale. Current projection/HTTP checks do not establish visual-layout correctness in a fresh browser session.

The live contract is [live-progress.schema.json](../../templates/schemas/live-progress.schema.json), version 2. It reuses version 1 visual identity/edge primitives from [the original graph schema](../../templates/schemas/harness-graph.schema.json), while replacing embedded example status with record observations and a revision digest. The original files under `PRD/mockups/` and `docs/mockups/` remain historical visual-design evidence. They are not the active monitor or an alternative progress source. Live version snapshots will use actual version identities when versions exist; no release history is claimed yet.

## Verification

Run `python3 -B tests/test_live_progress.py`. Twelve checks exercise the actual projection and HTTP consumers: source changes alter status and revision digest, accepted work does not imply implementation, completed work needs evidence, valid configuration changes take effect, invalid configuration/references/connectors are rejected, hardcoded completion fields are rejected, and the service exposes only its intended endpoints. Tests use isolated copies of project records and do not modify canonical working records.

Historical browser checks used the earlier baseline of zero implemented groups, one schema group in progress and eleven runtime groups not started. Automatic polling/repaint, preserved node selection, visible refresh failure and return to the actual endpoint were checked in an isolated tab with controlled response/error simulation. A desktop check measured 720×590 CSS pixels. Those observations are retained as historical browser evidence. Current projection/HTTP checks use explicit isolated work states and phase references from the current graph; they do not assume canonical work is still unstarted. The current running endpoint is compared with the canonical projection during MVP closeout. No fresh visual-layout/browser-interaction check is claimed. Runtime evidence is in [MVP acceptance](../mvp-acceptance.md).
