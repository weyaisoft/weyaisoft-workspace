import type { WriteResult } from "../../server/types";

/** What became of a change: saved (and whether `sieve install` must run), or refused with the check's problems. */
export function WriteNotice({ result }: { result: WriteResult | null }) {
  if (!result) return null;
  if (!result.saved) {
    return (
      <div className="notice problem" role="alert">
        <strong>Not saved: the change would fail sieve check.</strong>
        <ul>
          {result.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="notice ok" role="status">
      Saved to {result.file || "the repo layer"}.
      {result.install && (
        <strong>
          {" "}
          Hooks changed: run <code>sieve install</code> so Claude Code uses them.
        </strong>
      )}
      {result.warnings.length > 0 && (
        <ul className="warn">
          {result.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
