# Research brief: agent-authored conditional context inclusion, pruning and restoration

**Status:** Owner's idea and requirements for research and design discussion only. This document does **not** authorise a design choice, implementation, installation, experiment, merge or change to Sieve's existing protections. Keep the PR open for the owner's review and the usual back-and-forth. An agent can research, challenge assumptions and revise the *documents* on this branch; return decisions and any proposed experiments for the owner's approval.

**Project:** Sieve Core. Treat the existing Sieve mechanisms as the baseline, not something to replace.

## The idea

Today Sieve already records information and returns context through its own lifecycle and governance mechanisms. The owner proposes extending this so **an agent or model can tag a target and specify a condition under which selected information should be brought into, pruned from, or restored to its working context**.

This is one **bidirectional conditional-context capability**, not separate unrelated inclusion and pruning systems. The useful outcome is that information comes back *when it matters*, and discretionary detail leaves the working context *when it no longer matters*, without losing the durable record or weakening core memory and enforcement.

An agent should not have to remember to check its tags later: once a valid condition is registered, Sieve observes and applies it.

### Candidate targets (to research, not a fixed schema)

- Events and tool outcomes, tests, errors, changes and regressions.
- Files, structured records, configuration entries and persistent SemAtlas code/unit identities.
- Goals, tasks, decisions, investigations, evidence, dependencies and related records.
- Images, UI screens and persistent visual regions, references, origins and events from Sieve's built visual extension.
- Collections or relationships between those things.

A tag might refer to a target *and/or* explicitly name the exact context payload to return. Examine whether this distinction matters.

### Examples of behaviour

1. An agent tags an authentication investigation: **include** its findings, relevant decisions and failure history when related code is touched; **prune** detailed diagnostic logs when the investigation is verified complete; **restore** them on a matching regression.
2. An agent tags a visual region: return its approved appearance and previous regression history before a later edit or when the region changes unexpectedly; prune bulky intermediate captures after validation while preserving the approved reference and necessary evidence.
3. An agent tags a dependency or unfinished task: bring supporting context back before the dependent task starts; let temporary exploration leave active context when it is no longer needed.
4. A one-shot reminder: after a build succeeds, return the earlier promise to compare the UI with the approved reference; retire the tag when the check is actually completed, **not** merely because a model claims it is done.

Possible actions to compare: **include / restore**, **prune from future context**, **suspend until a condition**, **replace optional detail with a compact pointer/summary**, **expire a one-shot subscription**. The agents should determine the smallest coherent semantics, rather than treating these names as a prescribed API.

## Non-negotiable boundary: protected Sieve context is not agent-controlled

**Models and agents may optimise discretionary context. They may never override, downgrade, hide, suppress or disable Sieve's protected core context or its governance.** Confidence, tagging, claimed completion and model adjudication do not confer authority.

Protection and precedence must be determined from **authoritative Sieve records and deterministic mechanisms**, not from a model's own label or self-assessment. A model cannot relabel a protected item as optional, change a trigger to bypass a core check, or prune a dependency needed to uphold an owner-approved obligation.

Protected material and capabilities include, as applicable:
- Core instructions, rules, constraints and the checks enforcing them.
- Owner-approved/current decisions, governing restrictions, live goals, active commitments, open questions and required state.
- Material that existing Sieve delivery, provenance, compaction repair or stop/tool gates requires to remain available.
- Required evidence and dependencies when pruning would prevent an accurate decision or enforcement.

**This does not mean pasting every protected record in full on every turn.** Sieve may continue applying *its own trusted delivery logic*. The new agent/model-authored subsystem must not be able to prevent that logic from delivering or checking what is required.

Pruning means managing the *next assembled working context*, **not deleting Sieve's durable records** or pretending content already sent to a provider can be retroactively erased. If eligibility/protection is uncertain or dependencies are unresolved, the safe behaviour must preserve necessary context and checks.

Owner approval and existing read-back/override semantics remain authoritative. Do not build a parallel source of authority.

## Research questions for the agents

Investigate and document the options and trade-offs, grounded in Sieve's current code and real integration points. **Do not choose an architecture in advance.**

1. **What already exists?** Inspect the current brief, bucket statuses, hooks, SemAtlas governance links, compaction repair, evidence, change records and the visual extension's event log/query. Identify genuine missing capability, overlap and the narrowest responsible boundaries. Preserve existing mechanisms.
2. **Who may tag what?** How are an agent's proposed subscriptions represented, validated, scoped, attributed, corrected, expired, audited and revoked? Which changes, if any, must require an owner's explicit decision? How is protected status calculated independently of the tag?
3. **Conditions and observation.** What event vocabulary is actually observable before/after tools, on prompts, on stop, across sessions, worktrees and agents? How would a condition refer to specific files, code units or visual IDs even after rename/move? Assess compound conditions, one-shot vs recurring, task-state transitions, de-duplication and re-entrancy.
4. **Context lifecycle.** What does include, prune, suspend, summarise/pointer and restore *operationally* mean? How is requested context selected, linked to originals, limited to relevant scope, and restored without fabricated/altered summaries? How are disagreements and multiple tags resolved, and how are obsolete conditions retired?
5. **Authority and safety.** How is protected-core precedence proved across the whole delivery pipeline? Consider attempts to suppress governing rules by tagging their copies, neighbouring evidence, prerequisites or entire groups. Consider prompt injection in tagged content, cross-repo or cross-agent leakage, flooding and attempts to suppress negative test results.
6. **Real context transport.** Which context can Sieve actually control in supported agents/CLIs/T3 and providers? An already-sent transcript may remain in a stateful conversation; compare exclusion from future injected context with genuine reconstruction of a shorter conversation where supported. Assess compaction, provider prompt caching and the real token/cost implications instead of assuming savings.
7. **Relevance and dependencies.** Distinguish deterministic trigger matches from model-inferred relevance; clearly label uncertain links. Can one active task or owner constraint require context that another tag wants pruned? Can the system prune bulky artifacts while keeping sufficient identity, evidence and a restoration path?
8. **Failure and observability.** What is the safe fallback when a condition isn't observed, a source is unavailable, a match is ambiguous, delivery fails or an agent leaves mid-task? How would an owner inspect why context was included/pruned, what condition fired, and what is still protected?
9. **System-wide utility.** Can the visual extension, SemAtlas and future engineering/council features consume the same underlying capability without importing bespoke tag systems or making this a dependency of those projects?

## Evidence and small experiments: propose before running

Research should produce **fast prove-or-fail experiments**, with a defined baseline, labelled outcomes, failure criterion, scope and estimated effort. Do not run them just because they appear here; bring them back for owner approval. Avoid drawn-out research pipelines and arbitrary architectural commitments.

At minimum investigate tests that could answer:

- **Protected-context bypass:** deliberate attempts to prune/suspend a current decision, active commitment, rule or required evidence, directly and via indirect targets. **Any successful suppression of required core delivery/checks is a failure.**
- **Trigger and restoration correctness:** same target across edits, rename/move, sessions, worktrees, compaction and other agents; no wrong confident trigger, duplicate injection or lost necessary record.
- **Pruning safety:** completed/irrelevant diagnostics can leave *future managed context* and reappear for a real regression while authoritative state remains accessible. If the provider retains previously sent messages, record that limitation honestly.
- **Cost and quality:** compare ordinary Sieve, Sieve with inclusion only, and Sieve with inclusion plus pruning on the *same* representative workloads. Measure task/constraint correctness, missed obligations, unsupported claims, context/tokens, cache costs, latency, model calls and total cost. Do not report a saving that exists only on paper in an unmanaged transcript.
- **Hostile/ambiguous input:** unreliable tagging, conflicting conditions and injected instructions do not change protection precedence.

Don't reward the quantity of tags, trigger firings or tokens removed at the expense of engineering outcomes.

## Research outputs for our review cycle

On this PR, have the agent(s) deliver:

1. A **source-checked current-state assessment** identifying what Sieve already does, what it doesn't and where this would connect. Label checked code, demonstrated runs and assumptions separately.
2. A **scope/authority register**: owner requirements, non-negotiable invariants, open decisions, unknowns, and anything proposed to be excluded.
3. **Alternative designs and trade-offs**, including the simplest viable approach and its limitations, rather than a prematurely chosen implementation.
4. A **small falsifiable experiment plan**, including the protected-core adversarial test and performance/cost baseline.
5. An explicit **owner read-back** of consequential design decisions and any work proposed next.

Keep this brief as the record of the owner's original intent; put the agent's critique, experiments and alternative design into further documents or commits on the **same draft PR**, clearly separated from owner requirements.

**Do not merge or implement until the owner explicitly approves the resulting design and the next stage.** The intended workflow is iterative review: research → questions/critique → revised proposal → owner decision.

## Starting points to inspect (not a substitute for checking current source)

- `Sieve_Core/CLAUDE.md` and `Sieve_Core/docs/design/buckets.md` (authoritative lifecycle, buckets and constraints).
- `Sieve_Core/packages/core/src/brief.ts`, `hook.ts`, `repair.ts`, relevant rule and decision checks.
- SemAtlas, change records and existing evidence/meaning extensions.
- `Sieve_Core/docs/design/visual-atlas.md`, especially the visual event log and record query for conditional context consumers.

The current code and owner's recorded decisions outrank assumptions in this brief about existing implementation details.
