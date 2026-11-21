import type { ModelsResponse } from "../../server/types";

type Choice = { model?: string | null; effort?: string | null };
type Role = Choice & { what?: string; fallbacks?: Choice[]; when_all_fail?: string; timeout_seconds?: number };

const choice = (c: Choice) => (c.model ? `${c.model}${c.effort ? ` (${c.effort})` : ""}` : "not chosen");
const text = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v));

/** systems.json: the roles and their fallbacks, the cliproxies, where keys are kept (never values), and the switches. */
export function ModelsView({ data }: { data: ModelsResponse }) {
  const history = [...data.history].reverse();
  return (
    <section>
      <h2>Roles</h2>
      <table>
        <thead>
          <tr>
            <th>Role</th>
            <th>Model</th>
            <th>Fallbacks, in order</th>
            <th>When all fail</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(data.roles).map(([name, raw]) => {
            const role = raw as Role;
            return (
              <tr key={name}>
                <td>
                  <strong>{name}</strong>
                  <div className="muted small-text">{role.what}</div>
                </td>
                <td>{choice(role)}</td>
                <td>{(role.fallbacks ?? []).map(choice).join(" → ") || <span className="muted">none</span>}</td>
                <td>{role.when_all_fail}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <h2>Cliproxies</h2>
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
          {Object.entries(data.proxies).map(([name, raw]) => {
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

      <h2>Keys</h2>
      <p className="muted">Where each key is kept and how Sieve reads it. The values are never stored or shown.</p>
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
          {Object.entries(data.keys).map(([name, raw]) => {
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

      <h2>Models the cliproxy offers</h2>
      {Object.entries(data.providers).map(([provider, p]) => (
        <details key={provider} className="card">
          <summary>
            {provider} <span className="muted small-text">{Object.keys(p.models ?? {}).length} models</span>
          </summary>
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
        </details>
      ))}

      <h2>Model calls and switches</h2>
      <p className="muted">From models.jsonl, newest first: every call, the model used, and every switch to a fallback.</p>
      {history.length === 0 && <p className="muted">None recorded yet.</p>}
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
    </section>
  );
}
