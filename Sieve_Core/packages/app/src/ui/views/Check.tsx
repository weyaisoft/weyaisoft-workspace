import type { CheckResponse } from "../../server/types";

/** `sieve check`: the problems that would stop Sieve, and the warnings. */
export function CheckView({ data, onRefresh }: { data: CheckResponse; onRefresh?: () => void }) {
  return (
    <section>
      <h2>Check</h2>
      <p className="muted">
        Layers read: {data.layers.join(", ")}.{" "}
        {onRefresh && (
          <button className="small" onClick={onRefresh}>
            Check again
          </button>
        )}
      </p>
      {data.problems.length === 0 ? (
        <p className="ok">Every file is valid.</p>
      ) : (
        <>
          <h3 className="problem">
            {data.problems.length} {data.problems.length === 1 ? "problem" : "problems"}
          </h3>
          <ul>
            {data.problems.map((p) => (
              <li key={p} className="problem">
                {p}
              </li>
            ))}
          </ul>
        </>
      )}
      {data.warnings.length > 0 && (
        <>
          <h3 className="warn">
            {data.warnings.length} {data.warnings.length === 1 ? "warning" : "warnings"}
          </h3>
          <ul>
            {data.warnings.map((w) => (
              <li key={w} className="warn">
                {w}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
