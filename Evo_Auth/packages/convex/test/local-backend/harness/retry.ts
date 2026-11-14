// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// A bounded retry for one kind of refusal. The attempt is repeated only while its refusal is the kind named; any other
// refusal, or a success, ends it at once and is returned as it was. No attempt starts at or after the deadline.

/** What one attempt gave: its value, or the first lines of its refusal. */
export type Outcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

export interface RetryOptions {
  /** How long, from the first attempt, a further attempt may still start. */
  readonly deadlineMs: number;
  /** The pause between two attempts. */
  readonly pauseMs: number;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

/**
 * Runs `attempt` and returns its outcome, repeating it after a pause while it is refused and `retryable` accepts the
 * refusal's message. A repeat that would start at or after the deadline is not made: the last refusal is returned.
 */
export async function retryWhile<T>(attempt: () => Promise<Outcome<T>>, retryable: (message: string) => boolean, options: RetryOptions): Promise<Outcome<T>> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const deadline = now() + options.deadlineMs;
  for (;;) {
    const result = await attempt();
    if (result.ok || !retryable(result.message)) return result;
    if (now() + options.pauseMs >= deadline) return result;
    await sleep(options.pauseMs);
  }
}

/** The local backend's refusal for the deployment's per-second write rate (4 MiB per second here). */
export const WRITE_RATE_LIMITED = /Too many writes per second/;

/**
 * Repeats a write while the deployment's per-second write rate refuses it, pausing 1 s between attempts, for up to
 * 30 s: many times the limit's one-second window, so past it something else is wrong. Any other refusal ends it at once.
 */
export function writesUntilAccepted<T>(attempt: () => Promise<Outcome<T>>): Promise<Outcome<T>> {
  return retryWhile(attempt, (message) => WRITE_RATE_LIMITED.test(message), { deadlineMs: 30_000, pauseMs: 1_000 });
}
