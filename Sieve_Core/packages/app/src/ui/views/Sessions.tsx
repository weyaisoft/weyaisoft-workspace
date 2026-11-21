import type { SessionDetail, SessionSummary } from "../../server/types";

const text = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v, null, 1));

function Detail({ detail }: { detail: SessionDetail }) {
  const readback = detail.readback as { pending?: { owner: string; at: string } | null; confirmed?: { readback: string; owner: string; at: string }[] } | null;
  return (
    <div>
      <h3>Read-back</h3>
      {!readback && <p className="muted">No read-back in this session.</p>}
      {readback?.pending && (
        <p className="warn">
          Waiting for the owner's yes since {readback.pending.at}: “{readback.pending.owner}”
        </p>
      )}
      {readback && !readback.pending && <p className="muted">Nothing waiting.</p>}
      {(readback?.confirmed ?? []).map((c, i) => (
        <details key={i} className="card">
          <summary>
            Confirmed {c.at}: “{c.owner}”
          </summary>
          <pre>{c.readback}</pre>
        </details>
      ))}

      <h3>Reading pass</h3>
      <p className="muted">Read up to byte {detail.reading.offset ?? 0} of the transcript.</p>
      <table>
        <tbody>
          {detail.reading.log.map((l, i) => (
            <tr key={i}>
              <td className="muted small-text">{text(l.at)}</td>
              <td>
                {text(l.segments)} segments: {text(l.filed)} filed, {text(l.updated)} updated, {text(l.dropped)} dropped
              </td>
              <td>{l.model ? text((l.model as { model?: string }).model) : <span className="problem">no model</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3>After-tool record ({detail.actions.length} calls)</h3>
      <table className="actions">
        <thead>
          <tr>
            <th>When</th>
            <th>Tool</th>
            <th>Asked</th>
            <th>Returned</th>
          </tr>
        </thead>
        <tbody>
          {detail.actions.map((a, i) => (
            <tr key={i} className={a.ok === false ? "failed" : ""}>
              <td className="muted small-text">
                {text(a.at)}
                {a.agent ? <div>sub-agent {text((a.agent as { id?: string }).id)}</div> : null}
              </td>
              <td>{text(a.tool)}</td>
              <td>
                {a.action ? <div>{text(a.action)}</div> : null}
                <pre>{text(a.input)}</pre>
              </td>
              <td>
                <pre className={a.ok === false ? "problem" : ""}>{text(a.ok === false ? a.error : a.result)}</pre>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {detail.models.length > 0 && (
        <>
          <h3>Model calls</h3>
          <ul>
            {detail.models.map((m, i) => (
              <li key={i}>
                {text(m.at)} {text(m.role)}: {text(m.outcome)} {m.used ? text((m.used as { model?: string }).model) : ""}
              </li>
            ))}
          </ul>
        </>
      )}
      {detail.stopcheck !== null && (
        <details className="card">
          <summary>On-stop check state</summary>
          <pre>{text(detail.stopcheck)}</pre>
        </details>
      )}
      {detail.compaction !== null && (
        <details className="card">
          <summary>Compaction repair state</summary>
          <pre>{text(detail.compaction)}</pre>
        </details>
      )}
    </div>
  );
}

/** Each session's after-tool record, read-back state and reading-pass log. */
export function SessionsView({
  sessions,
  open,
  detail,
  onOpen,
}: {
  sessions: SessionSummary[];
  open: string | null;
  detail: SessionDetail | null;
  onOpen: (id: string | null) => void;
}) {
  return (
    <section>
      <h2>Sessions</h2>
      {sessions.length === 0 && <p className="muted">No sessions recorded yet.</p>}
      <ul className="sessions">
        {sessions.map((s) => (
          <li key={s.id}>
            <button className={s.id === open ? "tab active" : "tab"} onClick={() => onOpen(s.id === open ? null : s.id)}>
              {s.id}
            </button>{" "}
            <span className="muted small-text">
              last change {s.modified} · {s.actions} tool calls{s.pending ? " · read-back waiting" : ""}
            </span>
          </li>
        ))}
      </ul>
      {open && !detail && <p className="muted">Reading…</p>}
      {detail && <Detail detail={detail} />}
    </section>
  );
}
