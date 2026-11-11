<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Repository policy: evidence

These sections remain mandatory repository instructions. “Here” and “this file” in retained clauses refer to AGENTS.md. Load this reference when its AGENTS.md trigger applies.

## Evidence and data integrity

- Record enough inputs, configuration, versions, and timestamps to reproduce significant measurements or calculations. Identify missing inputs explicitly; do not substitute later observations and present them as original evidence.
- Check facts twice, speak them once: before any update, record, document, PR description or stage result goes out, list its concrete facts (dates, ages, counts, versions, IDs, durations, statuses, numbers) and match each to where it was seen in this session. Work out derived facts (ages, differences, totals) from those sources, never from memory or a nearby value. Check the final text a second time just before sending. Cut or mark "unverified" anything that can't be matched.
- Distinguish modeled, simulated, and directly observed results. A check at one point in time does not prove later behavior. State coverage, approximation methods, and unavailable checks.
- Missing evidence means unknown, not success or failure. Apply retrospective corrections consistently and retain an audit trail linking the original result to the correction.
- For accounting or aggregate data, reconcile components before reporting totals. Preserve losses and exceptional states; avoid double-counting costs or treating corrections as gains.
- Do not fill historical gaps with invented observations. Label estimates and interpolation, reconstruct from retained inputs when possible, and expose remaining coverage gaps.
- Do not present simulations, selectively edited histories, or hindsight results as demonstrated production performance. Explain material limitations and track the work needed to resolve them.
