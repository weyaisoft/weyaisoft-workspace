import type { PatternView, RulesResponse, RuleView } from "../../server/types";
import { Fold, FoldPage, LongText, count } from "../Fold";
import { LayerStack } from "../LayerStack";

/** One core rule: its switch and counts in the summary; what it does, its source and its checks inside. */
function Rule({ r, onToggle }: { r: RuleView; onToggle: (id: string, enabled: boolean) => void }) {
  const info = [`${r.enabled ? "on" : "off"}${r.enabledBy ? ` (set by ${r.enabledBy})` : ""}`, count(r.checks.length, "check"), r.moments.join(", ") || "no moment"].join(" · ");
  return (
    <Fold
      className={r.enabled ? "card" : "card off"}
      title={
        <>
          <input
            type="checkbox"
            className="fold-switch"
            checked={r.enabled}
            onChange={() => onToggle(r.id, !r.enabled)}
            aria-label={`${r.id} ${r.enabled ? "on" : "off"}`}
          />
          {r.id}
        </>
      }
      info={info}
    >
      <LongText text={r.what} />
      <p className="muted small-text rule-source">
        <LayerStack from={[...r.layers, ...(r.enabledBy ? [r.enabledBy] : [])]} decided={r.enabledBy} /> Source: {r.source}
      </p>
      {r.checks.length > 0 && (
        <div className="table-wrap">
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
        </div>
      )}
    </Fold>
  );
}

/** One pattern or list: open when it breaks an example; its examples fold (closed unless one fails). */
function Pattern({ p }: { p: PatternView }) {
  const failing = p.examples.filter((e) => !e.pass).length;
  return (
    <Fold
      className="card"
      title={<code>{p.name}</code>}
      info={
        <>
          {p.kind} <LayerStack from={p.layers} />{" "}
          {p.failures.length > 0 ? <span className="badge bad">{p.failures.length} failing</span> : <span className="badge good">passes</span>}
        </>
      }
      open={p.failures.length > 0}
    >
      <LongText text={p.what} />
      {p.regex !== undefined && (
        <p>
          <code className="regex">
            /{p.regex}/{p.flags}
          </code>
        </p>
      )}
      <Fold title="Examples" info={`${p.examples.length}, ${failing > 0 ? `${failing} failing` : "all pass"}`} open={failing > 0}>
        <div className="table-wrap">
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
                <tr key={i} className={e.pass ? "" : "failed"}>
                  <td>
                    <LongText pre text={e.text} />
                  </td>
                  <td>{e.must}</td>
                  <td className={e.pass ? "ok" : "problem"}>{e.pass ? "passes" : "fails"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Fold>
      {p.failures
        .filter((f) => !/^must (match|not match|pass|hold): /.test(f))
        .map((f) => (
          <p key={f} className="problem">
            {f}
          </p>
        ))}
    </Fold>
  );
}

/** Core rules (switchable by id), the patterns and lists with their examples, and the Rules bucket from CLAUDE.md. */
export function RulesView({ data, onToggle }: { data: RulesResponse; onToggle: (id: string, enabled: boolean) => void }) {
  const failing = data.patterns.filter((p) => p.failures.length).length;
  const on = data.rules.filter((r) => r.enabled).length;
  const claudeRuleCount = data.claudeRules.reduce((n, f) => n + f.rules.length, 0);
  return (
    <FoldPage>
      <section>
        <Fold heading="h2" title="Core rules" info={`${count(data.rules.length, "rule")}, ${on} on`} open>
          <p className="muted">
            Switching a rule writes <code>"enabled"</code> for its id in the repo layer's rules.json.
          </p>
          {data.rules.map((r) => (
            <Rule key={r.id} r={r} onToggle={onToggle} />
          ))}
        </Fold>

        <Fold heading="h2" title="Patterns and lists" info={`${data.patterns.length}, ${failing ? `${failing} failing` : "all pass"}`} open>
          <p className={failing ? "problem" : "ok"}>
            {data.patterns.length} in all; {failing ? `${failing} break an example` : "every example passes"}.
          </p>
          {data.patterns.map((p) => (
            <Pattern key={p.name} p={p} />
          ))}
        </Fold>

        <Fold
          heading="h2"
          title="Rules bucket (from CLAUDE.md and the files it loads)"
          info={`${count(data.claudeRules.length, "file")}, ${count(claudeRuleCount, "rule")}`}
          open
        >
          {data.claudeRules.length === 0 && <p className="muted">No rule files found.</p>}
          {data.claudeRules.map((f) => (
            <Fold key={f.file} className="card" title={<code>{f.file}</code>} info={count(f.rules.length, "rule")}>
              <ul className="items">
                {f.rules.map((r) => (
                  <li key={r.id} className="item">
                    <span className="muted small-text">
                      line {r.line}
                      {r.section ? ` · ${r.section}` : ""}
                    </span>
                    <LongText text={r.text} />
                    {(r.applies || r.moments) && (
                      <div className="muted small-text">
                        {r.applies ? `applies: ${r.applies}` : ""} {r.moments ? `moments: ${r.moments.join(", ")}` : ""}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </Fold>
          ))}
        </Fold>
      </section>
    </FoldPage>
  );
}
