# Feature variants, comparisons and decision provenance

Author: gpt-6.1-sol, on behalf of Owner/Author.

BRN-0096/REQ-0027 express Owner's direction: keep alternative methods visible, compare results, and distinguish decision authorship from approval. The executing agent selected the small additive record mechanism below as a routine implementation choice; that does not make Owner its designer or imply approval of its exact layout. [Method comparison](harness-method-comparison.md) assesses the current product against primary sources.

## Sources of authority

[feature-variants.json](../feature-variants.json) is the canonical extension for feature families, method revisions, decisions, approvals and comparison links. Its [owned schema](../templates/schemas/feature-variants.schema.json) defines the shape; [the template](../templates/feature-variants.example.json) is explicitly synthetic and is not evidence of an actual Owner approval. The existing four PRD stage documents remain authoritative for requirements, architecture, work and test status. Existing decisions.json and Git history retain their original records. Legacy prose without actor metadata is not proof that Owner made a choice.

The extension references exact stage IDs/revisions instead of maintaining another requirements list or progress log. Comparison evidence points to the original report and its declared revision; historical results are labelled historical and retrospective mappings are not presented as prospectively version-bound trials. The schema checks structure and the consumer checks source links; neither authenticates the truth of a claimed approval or proves that an experiment ran. Review the actual source content before recording approval or benefit.

## Different identities

| Identity | Meaning |
|---|---|
| FTR-0001 | Stable feature family, such as transcript ownership. It is not a release or a completion percentage. |
| VAR-0002 revision 1 | A specific method/configuration definition. A changed method gets a new immutable revision, preserving old experiment references. |
| Runtime configuration v5 | A settings contract. It is not feature version 5 or proof that every optional capability is active. |
| DEC-0002 revision 1 | A particular proposal/selection/adoption statement made by its recorded actor. |
| APR identity and revision | A separate actor's approval/rejection of an exact decision revision for a stated scope. Approval never rewrites decided_by or carries onto a later decision revision. |
| CMP-0001 revision 1 | A comparison protocol/result revision with explicit arms, controlled/varied factors, measures, evidence and uncertainty. Completed means the stated work ran, not that a winner was adopted. |
| IMP/TST and product slices | Delivery and verification work. Completing a slice does not silently select its implementation over alternative methods. |

Proposed_by, decided_by, implemented_by, approved_by and recorded_by have separate meanings. An agent can propose and decide a method, Owner can approve that decision for an experiment, and another agent can record it. The decision maker stays the original agent. Unknown historical attribution stays unknown; absence of an approval record means no specific approval is recorded, not automatic rejection or permission to invent one.

The initial actual inventory contains five feature families and twelve variants. It includes the current central-journal baseline, two unimplemented tool-owned-history realizations, legacy versus completed-exchange retention, assessment off/on, discovery/evidence-delivery variants and direct versus optional retrieval. The physical realizations are agent proposals; Owner supplied the separate-tool-history requirement, not a selected file layout. DEC-0001 backfills the agent-authored current storage choice. No specific Owner storage approval is invented. The initial actual approval collection was empty; the illustrative template separately demonstrates an agent decision approved by Owner.

The current inventory adds FTR-0006/VAR-0013 for [T3 ACP integration](acp-provider.md): six families and thirteen variant identities. DEC-0003 revision 1 retains the agent proposal in response to an Owner question. The later explicit Owner approval is APR-0001 for implementation, pinned to that exact decision revision; VAR-0013 retains proposed and implemented revisions without rewriting authorship or implying architecture adoption. CMP-0003 revisions 4/6 preserve the recovered-service plan and mixed live outcome, including a failed clean control. Earlier revisions remain intact and no runtime default or winner is selected.

## Consumer

From the project root:

```sh
python3 -B scripts/feature_variants.py --root . validate
python3 -B scripts/feature_variants.py --root . show --feature FTR-0001
python3 -B scripts/feature_variants.py --root . append --collection variants --input PRIVATE_VARIANT_JSON
python3 -B scripts/feature_variants.py --root . append --collection approvals --input PRIVATE_APPROVAL_JSON
```

Prepare an input from the authoritative definition/template. Existing feature IDs are unique. Versioned records append revision 1 for a new identity and consecutive revisions thereafter; the command refuses replacement of an existing revision. A decision revision preserves its original maker; a different maker requires a new decision identity. Approvals pin a decision revision and scope. Filtering retains linked supporting variants/features rather than silently dropping decision references. Old reviewed stage revisions remain valid historical links.

Validation rejects dangling stage/variant/decision references, invalid actor fields, duplicate versions, ambiguous comparison arms, unrelated selection decisions and missing/out-of-project evidence. Completed or inconclusive comparison records need an evidence reference; that pointer is not proof of a measured benefit. Writes stay under the requested project root and use atomic replacement only after complete validation. This is a local single-writer development editor, not a concurrent database or cryptographic authorship ledger. Git review remains responsible for published-history integrity. No command imports models, enables a runtime variant, changes provider settings, chooses a winner or installs a hook/gate.

The maintained command owns this extension. Continue using the shared records.py editor with --root . for the original four stage records. The live graph remains a component implementation view; it does not establish method adoption or superiority. The variant book and comparison evidence supply those separate questions for a later GUI without inventing a release history.

## Verification and current limits

The native local worker authored the initial consumer and eight focused tests. Six protected external CLI tests passed on its original artifact, verifying role separation, exact approval revision and invalid append behavior. The first unit run exposed missing feature append support. Lead review repaired that route, preserved cross-feature references in filtered views, added reference/selection checks, accepted the documented file-option placement and made read failures useful. A failing cross-feature regression was reproduced before its fix. The worker fixture's temporary input directories were also corrected and the identified leaked synthetic inputs removed. The existing planning-layout validator also required moving the new extension out of PRD into the project root; its rule was preserved. Original contribution and failures remain retained privately; the final script is a reviewed integration, not falsely attributed as unchanged worker output.

Nine affected consumer tests and three existing contract checks pass, along with the six protected tests on the integrated consumer. Actual project data was created through append and validated, preserving every seeded actor/value. These checks prove the record mechanism, not the proposed runtime architectures. Optional recorder/implementer fields were added before publishing this new contract and exercised by the real registry consumer. Earlier published contracts remain unchanged.

Historical repair controls and the search-availability pair are linked with their contrary outcomes and limitations. A fresh v5 tool-observation repair comparison was predeclared; setup/transport failures before generation remain distinct from semantic results. The current service-route state and any retry are recorded in [the method comparison](harness-method-comparison.md), with private originals retained. The actual separate-transcript architectures and retrieval variants remain unimplemented.

The larger requested architectural work remains IMP-0036/ARC-0017/TST-0017, not a completed result of this registry. Its next step is the common tool-history contract and the two explicit experimental implementations in CMP-0001. The restored native worker and separately qualified ACP front-end retain their bounded acceptance; neither supplies the still-unfinished transcript-architecture experiment. Absence of a specific approval row does not revoke existing authorization for routine work; it prevents inventing who approved which exact decision.
