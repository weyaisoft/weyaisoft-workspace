# Pre-tool rule and pattern guard

`pretool_guard_hook.cjs` is the host adapter; `pretool_guard.py` is its worker.
It rereads the target's rules, patterns and active task context for each call.
The inherited defaults expect AGENTS.md rules, compatible patterns and tracking
records; record paths can be bound through `scout-settings.json`.

The guard sends redacted proposed tool arguments and relevant context to the
inherited TypeSafe integration. It denies a grounded violation and fails closed
when its inputs, provider response, worker or audit cannot be verified. The one
exception is Fleet's: HTTP 402 from Jev (the account is out of credit) allows the
call in both modes, telling the agent it was not checked and auditing it as
`payment_required`, because no retry can pass until the account is topped up and
denying would stop every tool. Uncertain
judgements remain advisory under the inherited thresholds. Check the source and
target configuration rather than assuming those thresholds prove accuracy.

Nonblocking adapter output contains context only. It does not emit a host
permission override or rewrite tool input. A matching per-run audit is required;
audit failure converts an otherwise allowed result to a denial.

The Node adapter launches Python hidden without a child shell. Run audits live
under the target's `temp/pretool-guard/<session-hash>/` and are private runtime
data. They must not contain raw commands, secret values or provider error bodies.

The source retains Riker's classifier limits and timeout behaviour. Those limits
are not evidence of calibration for another model or project. Do not silently
change the classifier, relax failures or activate paid calls during adoption.
Verify source bindings, credentials and host commands before enabling the guard;
otherwise it can prevent all guarded tools from running.

See the Fleet hook kit's ADOPT.md for adoption. The inherited offline tests cover
denials, advisory results, redaction, malformed input, missing workers, audit
failures and protocol output; actual automatic delivery is a separate host check.
