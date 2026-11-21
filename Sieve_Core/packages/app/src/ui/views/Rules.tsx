import type { RulesResponse } from "../../server/types";

/** Core rules (switchable by id), the patterns and lists with their examples, and the Rules bucket from CLAUDE.md. */
export function RulesView({ data, onToggle }: { data: RulesResponse; onToggle: (id: string, enabled: boolean) => void }) {
  const failing = data.patterns.filter((p) => p.failures.length).length;
  return (
    <section>
      <h2>Core rules</h2>
      <p className="muted">Switching a rule writes <code>"enabled"</code> for its id in the repo layer's rules.json.</p>
      {data.rules.map((r) => (
        <div key={r.id} className={r.enabled ? "card" : "card off"}>
          <h3>
            <label className="toggle">
              <input type="checkbox" checked={r.enabled} onChange={() => onToggle(r.id, !r.enabled)} aria-label={`${r.id} ${r.enabled ? "on" : "off"}`} />{" "}
              {r.id}
            </label>{" "}
            <span className="muted small-text">
              {r.enabled ? "on" : "off"}
              {r.enabledBy ? ` (set by ${r.enabledBy})` : ""} · layers: {r.layers.join(", ")} · moments: {r.moments.join(", ") || "none"}
            </span>
          </h3>
          <p>{r.what}</p>
          <p className="muted small-text">Source: {r.source}</p>
          {r.checks.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th>Check</th>
                  <th>Tools</th>
                  <th>Pattern</th>
                  <th>Allowed</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {r.checks.map((c, i) => (
                  <tr key={i}>
                    <td>{c.what ?? ""}</td>
                    <td>{c.tools.join(", ")}</td>
                    <td>
                      <code>{c.pattern}</code>
                    </td>
                    <td>
                      {[c.allow, c.except_paths].filter(Boolean).map((n) => (
                        <code key={n}>{n} </code>
                      ))}
                    </td>
                    <td>{c.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}

      <h2>Patterns and lists</h2>
      <p className={failing ? "problem" : "ok"}>
        {data.patterns.length} in all; {failing ? `${failing} break an example` : "every example passes"}.
      </p>
      {data.patterns.map((p) => (
        <details key={p.name} className="card" open={p.failures.length > 0}>
          <summary>
            <code>{p.name}</code> <span className="muted small-text">{p.kind} · {p.layers.join(", ")}</span>{" "}
            {p.failures.length > 0 ? <span className="badge bad">{p.failures.length} failing</span> : <span className="badge good">passes</span>}
          </summary>
          <p>{p.what}</p>
          {p.regex !== undefined && (
            <p>
              <code className="regex">
                /{p.regex}/{p.flags}
              </code>
            </p>
          )}
          <table>
            <thead>
              <tr>
                <th>Example</th>
                <th>Must</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {p.examples.map((e, i) => (
                <tr key={i}>
                  <td>
                    <code>{e.text}</code>
                  </td>
                  <td>{e.must}</td>
                  <td className={e.pass ? "ok" : "problem"}>{e.pass ? "passes" : "fails"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {p.failures
            .filter((f) => !/^must (match|not match|pass|hold): /.test(f))
            .map((f) => (
              <p key={f} className="problem">
                {f}
              </p>
            ))}
        </details>
      ))}

      <h2>Rules bucket (from CLAUDE.md and the files it loads)</h2>
      {data.claudeRules.length === 0 && <p className="muted">No rule files found.</p>}
      {data.claudeRules.map((f) => (
        <details key={f.file} className="card">
          <summary>
            <code>{f.file}</code> <span className="muted small-text">{f.rules.length} rules</span>
          </summary>
          <ul className="items">
            {f.rules.map((r) => (
              <li key={r.id} className="item">
                <span className="muted small-text">
                  line {r.line}
                  {r.section ? ` · ${r.section}` : ""}
                </span>
                <div>{r.text}</div>
                {(r.applies || r.moments) && (
                  <div className="muted small-text">
                    {r.applies ? `applies: ${r.applies}` : ""} {r.moments ? `moments: ${r.moments.join(", ")}` : ""}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </details>
      ))}
    </section>
  );
}
