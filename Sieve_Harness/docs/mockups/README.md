# Harness version graph mock

Author: GPT-6.1 Sol, on behalf of Owner/Author.

Historical design evidence only. The active monitor is now [live progress](../progress/README.md), which derives status from canonical records and refreshes automatically. This mock's illustrative versions must not be used to assess current implementation.

The interactive review artifact is [REQ-0014.html](../../PRD/mockups/REQ-0014.html). Its mock data is [harness-versions.mock.json](harness-versions.mock.json), governed by the draft [graph schema](../../templates/schemas/harness-graph.schema.json). The HTML embeds a derived copy for standalone viewing; the copies were checked for equality. This is a purpose-specific mock contract, not a published runtime schema or graph generator.

Owner approved the visual approach presented with REQ-0014 revision 4. The viewer opens on current foundations. Shared schema preparation is in progress, backed by IMP-0002's completed draft summarizer contract and 26-case synthetic corpus; the remaining native event/hook contracts are pending. All depicted runtime components remain not started. Two illustrative snapshots remain available to demonstrate progress for proposed v0.1/v0.2 component maps. Those version labels and statuses are not an approved release plan or implementation evidence. Draft contracts and live provider smoke tests do not count as implemented runtime features.

Version controls update the graph, counts and selected-node status. Nodes expose their source record and connected relationships through click or keyboard selection. Text labels and line treatments accompany color. Narrow screens allow horizontal graph scrolling.

Checks completed: draft schema validity and data validation; unique snapshot/node identities and layout positions; connector endpoints and planning record references; embedded/source data equality; desktop and narrow-screen rendering; version switching, status counts, current unstarted states, click/keyboard selection and details at the rendered browser boundary. No browser console errors were observed. These checks establish mock behavior only.

After visual approval, the current-planning default, schema/data consistency and approval metadata were checked. Record and planning validators passed for 90 items. Browser interaction checks were not repeated because only the initial snapshot selection changed.

Standalone viewing initially exposed a theme dependency: without host-supplied CSS variables, SVG node surfaces and labels resolved to black. The renderer now fills only missing theme tokens, preserving an existing host theme. Isolated standalone dark/light checks passed for readable node text, current default, version switching and click/keyboard selection. This is additional boundary verification beyond the earlier inline checks.

Open the saved HTML in an external browser and refresh its tab after graph changes are saved. The document needs no server; its data is embedded. Automatic refresh and synchronization with planning records are not implemented. Keep the external tab open for manual monitoring.

Desktop scaling was corrected after the unconstrained SVG enlarged to fill a wide browser. The document is capped at 1100 CSS pixels and the graph at 720, matching its native design width. Served-page browser checks at 2000×800 measured a 720×590 graph and 200×94 nodes. At 390×844 the document remained within viewport width, graph overflow was scrollable, and version switching passed. A temporary local static server supports external-browser viewing during this session; saved changes require refresh.

The graph model is independent of the standalone renderer. Owner requested later GUI reuse of the schema-driven model; the GUI must consume the same canonical status/evidence sources instead of introducing a second progress record. The current schema remains a draft mock contract; production version identity, evidence revisions and snapshot semantics still require refinement.

For the production workflow, derive status from canonical records and implementation evidence, record exact source revisions, associate snapshots with actual harness versions and retain historical snapshots. Automated generation, production snapshot storage, GUI integration and live progress synchronization are not implemented by this mock.
