# Engineering evidence

This index links to existing project records. Results are historical and scoped to the recorded builds, tasks, data and environments; they are not fresh measurements or a claim that the full workspace passes.

| Project | Evidence and reproducibility |
| --- | --- |
| Capsuleer | [Seven demo worlds](../Capsuleer/README.md#demo-fernhouse), [runtime budget measurements](../Capsuleer/evidence/BRN-0161/budget-measurements.md), [raw measurements CSV](../Capsuleer/evidence/BRN-0161/budget-measurements.csv), [compiler documentation](../Capsuleer/crates/capsule-compiler/README.md) |
| Sieve Core | [Known faults and regression cases](../Sieve_Core/docs/reference-faults.md), [implementation and experiment records](../Sieve_Core/docs/open-commitments.md), [approval regression tests](../Sieve_Core/packages/core/test/approvals.test.ts) |
| E-Profiles | [Experiment log](../E-Profiles/research/EXPERIMENTS.md), [evidence methodology](../E-Profiles/docs/EVIDENCE.md), [research-paper pilot](../E-Profiles/research/PAPER-IMPLEMENTATION-PILOT.md) |
| Evo Auth | [Security model](../Evo_Auth/docs/security-model.md), [supported versions](../Evo_Auth/docs/supported-versions.md), [planning and verification records](../Evo_Auth/PRD/README.md), [reference server example](../Evo_Auth/examples/tanstack-server/README.md) |
| Synapse HUD | [Windows VM interaction evidence](../Synapse_HUD/docs/evidence/bell-mute/final/README.md), [render and dock proof](../Synapse_HUD/docs/evidence/final-proof/README.md), [planning records](../Synapse_HUD/PRD/README.md) |

## Selected recorded results

- **E-Profiles:** the project reports 29 of 30 blind retrieval queries returning a relevant record in the top three, and all 18 off-domain queries rejected (E9). Paper-intelligence outcome tests did not establish a decision benefit (E13/E14). See the experiment log for conditions and limitations.
- **Capsuleer:** the budget-measurement evidence records native and WebAssembly measurements, including timings and memory; use the raw data and harness description rather than a single aggregate performance claim.
- **Synapse HUD:** the VM evidence reports individual notification, attention, review and quiet-hours checks. A separate render proof records 21 themes; the same report explicitly marks its other check as in progress.

Run the relevant project's documented, scoped validation before making new claims. Do not interpret the existence of a test file or historical evidence as a current passing test.
