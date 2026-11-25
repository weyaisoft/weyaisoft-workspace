import type { ModelsResponse } from "../../server/types";
import { Fold, FoldPage, LongText, SHORT, count } from "../Fold";

type Choice = { model?: string | null; effort?: string | null };
type Role = Choice & { what?: string; fallbacks?: Choice[]; when_all_fail?: string; timeout_seconds?: number };

const choice = (c: Choice) => (c.model ? `${c.model}${c.effort ? ` (${c.effort})` : ""}` : "not chosen");
const text = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v));

/** One role: its model and how many fallbacks in the summary; what it does and the fallbacks in order inside. */
function RoleFold({ name, role }: { name: string; role: Role }) {
  const fallbacks = role.fallbacks ?? [];
  return (
    <Fold className="card" title={<strong>{name}</strong>} info={`${choice(role)} · ${count(fallbacks.length, "fallback")}`}>
      {role.what && <LongText className="muted" text={role.what} />}
      <p>Model: {choice(role)}</p>
      <div>
        Fallbacks, in order:{" "}
        {fallbacks.length === 0 ? (
          <span className="muted">none</span>
        ) : (
          <ol>
            {fallbacks.map((f, i) => (
              <li key={i}>{choice(f)}</li>
            ))}
          </ol>
        )}
      </div>
      {role.when_all_fail && <p>When all fail: {role.when_all_fail}</p>}
      {role.timeout_seconds ? <p className="muted">Time limit: {role.timeout_seconds} s</p> : null}
    </Fold>
  );
}

/** systems.json: the roles and their fallbacks, the cliproxies, where keys are kept (never values), and the switches. */
export function ModelsView({ data }: { data: ModelsResponse }) {
  const history = [...data.history].reverse();
  const roles = Object.entries(data.roles);
  const proxies = Object.entries(data.proxies);
  const keys = Object.entries(data.keys);
  const providers = Object.entries(data.providers);
  const switches = history.filter((h) => ((h.announcements as string[] | undefined) ?? []).length > 0).length;
  const withoutModel = history.filter((h) => h.outcome !== "model").length;
  const historyInfo = [count(history.length, "call"), switches ? count(switches, "switch", "switches") : "", withoutModel ? `${withoutModel} without a model` : ""]
    .filter(Boolean)
    .join(", ");
  return (
    <FoldPage>
      <section>
        <Fold heading="h2" title="Roles" info={roles.length} open>
          {roles.map(([name, raw]) => (
            <RoleFold key={name} name={name} role={raw as Role} />
          ))}
        </Fold>

        <Fold heading="h2" title="Cliproxies" info={proxies.length} open={proxies.length <= SHORT}>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Machine</th>
                  <th>Address</th>
                  <th>Key (where it is kept)</th>
                </tr>
              </thead>
              <tbody>
                {proxies.map(([name, raw]) => {
                  const p = raw as { machine?: string; url?: string; key?: string | null; tunnel_to?: string };
                  return (
                    <tr key={name}>
                      <td>{name}</td>
                      <td>
                        {p.machine}
                        {p.tunnel_to ? ` (tunnel to ${p.tunnel_to})` : ""}
                      </td>
                      <td>
                        <code>{p.url}</code>
                      </td>
                      <td>{p.key ?? <span className="muted">none found</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Fold>

        <Fold heading="h2" title="Keys" info={keys.length} open={keys.length <= SHORT}>
          <p className="muted">Where each key is kept and how Sieve reads it. The values are never stored or shown.</p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Machine</th>
                  <th>File</th>
                  <th>Field</th>
                  <th>Read with</th>
                </tr>
              </thead>
              <tbody>
                {keys.map(([name, raw]) => {
                  const k = raw as Record<string, unknown>;
                  return (
                    <tr key={name}>
                      <td>{name}</td>
                      <td>{text(k.machine)}</td>
                      <td>
                        <code>{text(k.file)}</code>
                      </td>
                      <td>
                        <code>{text(k.field)}</code>
                      </td>
                      <td>{text(k.read_with)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Fold>

        <Fold heading="h2" title="Models the cliproxy offers" info={count(providers.length, "provider")} open>
          {providers.map(([provider, p]) => (
            <Fold key={provider} className="card" title={provider} info={count(Object.keys(p.models ?? {}).length, "model")}>
              <div className="table-wrap">
                <table>
                  <tbody>
                    {Object.entries(p.models ?? {}).map(([id, raw]) => {
                      const m = raw as { efforts?: string[]; billing?: string; unavailable?: string };
                      return (
                        <tr key={id}>
                          <td>
                            <code>{id}</code>
                          </td>
                          <td>{(m.efforts ?? []).join(", ")}</td>
                          <td>{m.billing ?? ""}</td>
                          <td className="problem">{m.unavailable ?? ""}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Fold>
          ))}
        </Fold>

        <Fold heading="h2" title="Model calls and switches" info={historyInfo}>
          <p className="muted">From models.jsonl, newest first: every call, the model used, and every switch to a fallback.</p>
          {history.length === 0 && <p className="muted">None recorded yet.</p>}
          <div className="table-wrap">
            <table>
              <tbody>
                {history.map((h, i) => {
                  const used = h.used as Choice | null | undefined;
                  const announcements = (h.announcements as string[] | undefined) ?? [];
                  return (
                    <tr key={i} className={h.outcome === "model" ? "" : "warn"}>
                      <td className="muted small-text">{text(h.at)}</td>
                      <td>{text(h.event)}</td>
                      <td>{text(h.role)}</td>
                      <td>{text(h.outcome)}</td>
                      <td>{used ? choice(used) : ""}</td>
                      <td>{announcements.join(" ")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Fold>
      </section>
    </FoldPage>
  );
}
