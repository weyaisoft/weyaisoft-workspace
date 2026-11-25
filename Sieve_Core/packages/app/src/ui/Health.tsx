/**
 * The health strip at the top of every page (redesign, owner approved 2026-11-23): whether Sieve's files are valid,
 * and each switched-on extension's first number (an extension lists its most telling number first). Each part opens
 * the page it comes from.
 */
import type { CheckResponse, ExtensionsResponse } from "../server/types";
import { count } from "./Fold";

export function HealthView({
  check,
  extensions,
  onOpen,
}: {
  check: CheckResponse | null;
  extensions: ExtensionsResponse | null;
  onOpen: (page: "Check" | "Extensions") => void;
}) {
  const on = (extensions?.extensions ?? []).filter((e) => e.enabled);
  const trouble = check ? check.problems.length > 0 : false;
  return (
    <section className="health" aria-label="Health">
      <button className={`health-part ${!check ? "" : trouble ? "is-bad" : check.warnings.length ? "is-warn" : "is-ok"}`} onClick={() => onOpen("Check")}>
        <span className="health-value">
          {!check ? "Checking files" : trouble ? count(check.problems.length, "problem") : check.warnings.length ? count(check.warnings.length, "warning") : "Files valid"}
        </span>
        <span className="health-label">{!check ? "" : trouble && check.warnings.length ? `and ${count(check.warnings.length, "warning")}` : `${count(check.layers.length, "layer")} read`}</span>
      </button>
      {on.map((e) => {
        const first = e.metrics?.[0];
        return (
          <button key={e.name} className={`health-part ${e.metricsProblem || e.problems.length ? "is-bad" : ""}`} onClick={() => onOpen("Extensions")} title={first?.what}>
            <span className="health-value">{first ? first.value : e.problems.length || e.metricsProblem ? "Problem" : "On"}</span>
            <span className="health-label">
              {e.name}
              {first ? `: ${first.name}` : ""}
            </span>
          </button>
        );
      })}
      {extensions && on.length === 0 && (
        <button className="health-part" onClick={() => onOpen("Extensions")}>
          <span className="health-value">None</span>
          <span className="health-label">extensions on here</span>
        </button>
      )}
    </section>
  );
}
