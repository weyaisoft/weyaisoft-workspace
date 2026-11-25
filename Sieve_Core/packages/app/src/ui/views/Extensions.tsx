import { useState } from "react";
import type { ExtensionsResponse, WriteResult } from "../../server/types";
import { postJson, useApi } from "../api";
import { LayerStack } from "../LayerStack";
import { WriteNotice } from "./WriteNotice";

/** Every extension Sieve knows here, with a switch for this repo. */
export function ExtensionsView({ data, onToggle }: { data: ExtensionsResponse; onToggle: (name: string, enabled: boolean) => void }) {
  return (
    <section>
      <h2>Extensions</h2>
      <p className="muted">
        Optional parts outside the core. A new repo starts with every one off. A switch writes <code>extensions</code> in the repo layer's settings.json,
        checked first, and installs the hooks at once.
      </p>
      {data.extensions.length === 0 && <p className="muted">No extensions found.</p>}
      {data.extensions.map((e) => (
        <div key={e.name} className={e.enabled ? "card" : "card off"}>
          <h3>
            <label className="toggle">
              <input type="checkbox" checked={e.enabled} onChange={() => onToggle(e.name, !e.enabled)} aria-label={`${e.name} ${e.enabled ? "on" : "off"}`} /> {e.name}
            </label>{" "}
            <span className="muted small-text">
              {e.enabled ? "on" : "off"}, {e.source === "shipped" ? "ships with Sieve" : e.source === "path" ? e.dir : "not found"}
            </span>{" "}
            {e.switchedBy && <LayerStack from={[e.switchedBy]} />}
          </h3>
          {e.what && <p>{e.what}</p>}
          {e.problems.map((p) => (
            <p key={p} className="problem">
              {p}
            </p>
          ))}
          {e.metrics && e.metrics.length > 0 && (
            <div className="table-wrap">
              <table className="numbers" aria-label={`${e.name} numbers`}>
                <tbody>
                  {e.metrics.map((m) => (
                    <tr key={m.name} title={m.what}>
                      <td>{m.name}</td>
                      <td>{m.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {e.metricsProblem && <p className="problem">{e.metricsProblem}</p>}
        </div>
      ))}
    </section>
  );
}

/** The Extensions page: reads the API, switches an extension, shows the result of the write. */
export function Extensions() {
  const { data, error, reload } = useApi<ExtensionsResponse>("extensions");
  const [result, setResult] = useState<WriteResult | null>(null);
  const toggle = async (name: string, enabled: boolean) => {
    const r = await postJson(`extensions/${encodeURIComponent(name)}`, { enabled });
    setResult(r);
    if (r.saved) reload();
  };
  if (error) return <p className="problem">Could not read it: {error}</p>;
  if (!data) return <p className="muted">Reading…</p>;
  return (
    <>
      <WriteNotice result={result} />
      <ExtensionsView data={data} onToggle={toggle} />
    </>
  );
}
