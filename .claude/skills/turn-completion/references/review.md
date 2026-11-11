<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Completion review protocol

Use the project validation interpreter with scripts/fleet_completion.py. For a global installation, use the runtime and interpreter recorded in that installed turn-completion skill. The hook supplies the session key. State lives under ~/.fleet/completion/, keyed by workspace and session; it is not a project tracking record. Never alter that state directly to obtain a pass.

1. Finish the requested work and recorded commitments. Read active tasks as well as this turn. Run required checks and review their actual results.
2. Run the completion runtime with --status --session-key KEY. Inspect the required request/promise sources and result IDs. Use --inspect SOURCE --session-key KEY to read a particular source, or read the original transcript.
3. Prepare a JSON review under temp/ with the exact planned final response, a recommendation and reason present in that response, and one disposition for each request and promise. Split a compound request into separate items when its parts have different outcomes. Do not cherry-pick a completed sentence and omit remaining parts.
4. Match each action to a real, relevant result after its source. Save the review, then run --review temp/completion-review.json --session-key KEY as a tool call of its own, the last one of the turn. Its own output is the only result the checkpoint leaves out; nothing else may run in that call or alongside it.
5. Send the reviewed final response without changing its substance or taking further actions. New requests, tool results (a later --status or --inspect included), or a different final response invalidate the checkpoint. Review again when that happens.

The CLI options follow the interpreter and runtime path. A global runtime accepts --root WORKSPACE when invoked outside the workspace. --state-dir is for isolated tests, not a live gate bypass.

## Review shape

For a genuinely small conversational answer, substantive may be false and the recommendation may be omitted. Every item must then be answered, with no action commitments. Do not use this exception for substantive work or to relabel an unperformed action.

The source IDs below are illustrative; use IDs and exact quotations returned from your transcript.

    {
      "request": "L1",
      "final": "The fix is verified. No further action is needed because the requested checks passed.",
      "recommendation": {
        "action": "No further action is needed",
        "reason": "the requested checks passed"
      },
      "items": [
        {
          "source": "L1",
          "quote": "Fix the bug.",
          "status": "done",
          "summary": "Fixed the bug and ran its regression",
          "evidence": [{"source": "L8", "quote": "regression passed"}]
        }
      ]
    }

Use done only for executed, verified actions. answered is for a genuinely conversational or written answer, with its concrete answer in the final response; never use it to relabel an unperformed action. blocked requires observed tool evidence of the cause and its concrete summary in the final response. needs_user requires evidence of the real missing input/authorization and a clear handoff, not a request to approve an obvious authorized step. cancelled requires an explicit user stop instruction. superseded requires a later user instruction that actually replaces the earlier scope; it does not let the agent cancel its own commitments.

A blocker is not a reason to drop independent runnable work. A failing check must be fixed first unless it establishes a genuine external blocker. Preserve unresolved commitments in the task record and in the completion review. The hook carries pending requests and blocked commitments into later user turns.

## Limits and failures

The runtime checks source/quotation provenance, evidence order, failed command results, review freshness, explicit first-person future promises, and recommendation presence. It does not independently understand whether every sentence of a request was satisfied or whether a particular passing command proves an action. The agent must make that semantic review; never present this as an infallible judge.

Quoted examples and fenced code are not execution promises. Explicit promise detection is a backstop, not a substitute for reviewing the entire task. Do not evade it by changing phrasing.

A rejected Stop continues the existing agent; stop_hook_active does not waive unfinished obligations. Explain and resolve the concrete gate error rather than repeat the same closing message. Missing/malformed transcript evidence is a verification failure, not success. SessionEnd only preserves state; it cannot prevent process termination. User cancellation and host interruption must remain effective. No external model is called.
