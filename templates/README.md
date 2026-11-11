<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Schemas and templates

`mockup.html` is the starting point for `PRD/mockups/REQ-NNNN.html`, with the review bar that gives the user Approve, Reject and a comment.

Planning and traceability use the original versioned PRD contracts. Memory, decisions, patterns, changelog and adoption have separate schemas. Unknown fields are refused except explicit project facts/preferences maps. YAML is loaded safely with duplicate-key rejection; dates use quoted ISO calendar dates. `scripts/validate_records.py` checks tracking structure and adoption readiness; the traceability validator checks graph and file invariants.
