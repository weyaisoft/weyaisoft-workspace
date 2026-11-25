import type { CheckResponse } from "../../server/types";
import { Fold, FoldPage, LongText, SHORT, count } from "../Fold";

/** `sieve check`: the problems that would stop Sieve (always open: they need fixing), and the warnings. */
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
      <FoldPage>
        {data.problems.length === 0 ? (
          <p className="ok">Every file is valid.</p>
        ) : (
          <Fold heading="h3" className="problem" title={count(data.problems.length, "problem")} open>
            <ul>
              {data.problems.map((p) => (
                <li key={p} className="problem">
                  <LongText text={p} />
                </li>
              ))}
            </ul>
          </Fold>
        )}
        {data.warnings.length > 0 && (
          <Fold heading="h3" className="warn" title={count(data.warnings.length, "warning")} open={data.warnings.length <= SHORT}>
            <ul>
              {data.warnings.map((w) => (
                <li key={w} className="warn">
                  <LongText text={w} />
                </li>
              ))}
            </ul>
          </Fold>
        )}
      </FoldPage>
    </section>
  );
}
