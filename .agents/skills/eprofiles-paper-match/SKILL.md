---
name: eprofiles-paper-match
description: Match a computing research paper or proposed algorithm to evidenced engineer capabilities and complementary virtual engineering roles, with implementation tests and explicit uncertainty.
---

# E-Profiles research-to-engineering matching

**Live (pilot):** MCP `eprofiles_match` / CLI `python tools/eprofiles.py match <task> --role <role> --paper <paper_id>`. It returns tiers from attributable records only; you decompose the task into roles (one role per capability, phrased as the concrete problem). Tiers: `direct` (record linked to an in-scope paper and retrieved for the role), `adjacent` (best record clears the measured cut-off; held-out precision 0.947 dense, 0.818 lexical), `weak_matches` (below the cut-off: mostly unrelated, open their records before using them), `paper_linked_without_role_evidence`, `no_evidence`. Each role reports its `retrieval` backend and `adjacent_min_similarity`; `per_role` hides extra candidates in `candidates_not_shown`. Other operations in the docs are proposals.

Read `docs/RESEARCH-TO-ENGINEERING.md`, `docs/PAPER-INTELLIGENCE.md`, and `docs/EVIDENCE.md`.

Use when an agent needs to implement or evaluate a research-backed method.

1. Define the actual task, constraints, desired outcome and failure modes; identify the specific paper version/claim where known.
2. Break implementation into capabilities (algorithm, data/model, integration, performance, tests, operations, security as applicable) without automatically inventing roles.
3. Use existing `eprofiles_context`, `eprofiles_search`, `eprofiles_decide`, `eprofiles_compare`, `eprofiles_trace` and `eprofiles_timeline` (or corresponding local CLI) to find **attributable** evidence.
4. Classify each profile-to-role relationship as `direct`, `adjacent`, `inferred` or `no evidence`, with record IDs and caveats. A famous person or project association is not proof.
5. Propose a small capable set of complementary profile perspectives; note disagreements and why other options were excluded. The engineers are **not participating**; the profiles are advisory.
6. Identify whether the method itself is theoretical, observed, validated, failed, mixed or unknown under the target workload. Do not transfer benchmark proof from unrelated conditions.
7. Give a cheap experiment, baseline and stop condition. After implementation, record the consuming agent's actual choice and measured outcome using the existing feedback mechanism.

If evidence is missing, say so and request a research gap; do not manufacture a score or claim that the real person would endorse the recommendation.
