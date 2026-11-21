import type { SessionDetail, SessionSummary } from "../../server/types";
import { Fold, FoldPage, LongText, count } from "../Fold";

const text = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v, null, 1));

/** A session's record as read from the server, or why it couldn't be read. */
export type SessionRecord = SessionDetail | { error: string };

function Detail({ detail }: { detail: SessionDetail }) {
  const readback = detail.readback as { pending?: { owner: string; at: string } | null; confirmed?: { readback: string; owner: string; at: string }[] } | null;
  const confirmed = readback?.confirmed ?? [];
  const failed = detail.actions.filter((a) => a.ok === false).length;
  return (
    <div>
      <Fold
        heading="h3"
        title="Read-back"
        info={readback ? `${readback.pending ? "waiting" : "nothing waiting"}, ${confirmed.length} confirmed` : "none in this session"}
        open={Boolean(readback?.pending)}
      >
        {!readback && <p className="muted">No read-back in this session.</p>}
        {readback?.pending && (
          <div className="warn">
            Waiting for the owner's yes since {readback.pending.at}: <LongText text={`“${readback.pending.owner}”`} />
          </div>
        )}
        {readback && !readback.pending && <p className="muted">Nothing waiting.</p>}
        {confirmed.map((c, i) => (
          <Fold key={i} className="card" title={`Confirmed ${c.at}`} info={`“${c.owner}”`}>
            <LongText pre text={c.readback} />
          </Fold>
        ))}
      </Fold>

      <Fold heading="h3" title="Reading pass" info={`${count(detail.reading.log.length, "run")} · read up to byte ${detail.reading.offset ?? 0}`}>
        <div className="table-wrap">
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
        </div>
      </Fold>

      <Fold heading="h3" title="After-tool record" info={`${count(detail.actions.length, "call")}${failed ? `, ${failed} failed` : ""}`}>
        <div className="table-wrap">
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
                    <LongText pre text={text(a.input)} />
                  </td>
                  <td>
                    <LongText pre className={a.ok === false ? "problem" : ""} text={text(a.ok === false ? a.error : a.result)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Fold>

      {detail.models.length > 0 && (
        <Fold heading="h3" title="Model calls" info={detail.models.length}>
          <ul>
            {detail.models.map((m, i) => (
              <li key={i}>
                {text(m.at)} {text(m.role)}: {text(m.outcome)} {m.used ? text((m.used as { model?: string }).model) : ""}
              </li>
            ))}
          </ul>
        </Fold>
      )}
      {detail.stopcheck !== null && (
        <Fold className="card" title="On-stop check state">
          <LongText pre text={text(detail.stopcheck)} />
        </Fold>
      )}
      {detail.compaction !== null && (
        <Fold className="card" title="Compaction repair state">
          <LongText pre text={text(detail.compaction)} />
        </Fold>
      )}
    </div>
  );
}

/**
 * Each session folds, closed, with its count of tool calls; opening one asks for its record (`onOpen`), and any number
 * can be open at once. Inside, the after-tool record, read-back and reading-pass log fold in turn.
 */
export function SessionsView({
  sessions,
  details,
  onOpen,
}: {
  sessions: SessionSummary[];
  details: Record<string, SessionRecord | undefined>;
  onOpen: (id: string, open: boolean) => void;
}) {
  return (
    <section>
      <h2>Sessions</h2>
      {sessions.length === 0 && <p className="muted">No sessions recorded yet.</p>}
      <FoldPage>
        {sessions.map((s) => {
          const record = details[s.id];
          return (
            <Fold
              key={s.id}
              className="card session"
              title={<code>{s.id}</code>}
              info={`${count(s.actions, "tool call")} · last change ${s.modified}${s.pending ? " · read-back waiting" : ""}`}
              onOpenChange={(open) => onOpen(s.id, open)}
            >
              {!record && <p className="muted">Reading…</p>}
              {record && "error" in record && <p className="problem">Could not read it: {record.error}</p>}
              {record && !("error" in record) && <Detail detail={record} />}
            </Fold>
          );
        })}
      </FoldPage>
    </section>
  );
}
