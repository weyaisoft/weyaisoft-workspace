import type { BucketView, Item } from "../../server/types";
import { Fold, FoldPage, LongText, SHORT } from "../Fold";

function ItemRow({ item }: { item: Item }) {
  return (
    <li className={item.settled ? "item settled" : "item"}>
      <div className="item-head">
        {item.status && <span className={`badge status-${item.status}`}>{item.status}</span>}{" "}
        {item.unsure && (
          <span className="badge status-unsure" title={item.unsure}>
            unsure
          </span>
        )}{" "}
        <span className="muted">[{item.id}]</span>
      </div>
      <LongText text={item.text} />
      {item.unsure && <LongText className="muted" text={`unsure: ${item.unsure}`} />}
      {item.reason && <LongText className="muted" text={`because ${item.reason}`} />}
      {item.quote && (
        <blockquote>
          <LongText text={`“${item.quote}”`} />
        </blockquote>
      )}
      {item.source && (
        <div className="muted small-text">
          {item.author ?? item.source.role}, session {item.source.session}, {item.source.at}
        </div>
      )}
    </li>
  );
}

/** What a bucket's summary says it holds. */
function holds(b: BucketView, live: number, settled: number): string {
  if (live === 0 && settled === 0) return b.note ? "kept elsewhere" : "nothing yet";
  return settled > 0 ? `${live} live, ${settled} settled` : `${live} live`;
}

/** One bucket: its live items open when short; settled ones (when asked for) in their own fold, closed. */
function Bucket({ b }: { b: BucketView }) {
  const live = b.items.filter((i) => !i.settled);
  const settled = b.items.filter((i) => i.settled);
  // When settled items aren't asked for, the server says how many it left out.
  const settledCount = settled.length > 0 ? settled.length : b.settledCount;
  const start = (live.length > 0 && live.length <= SHORT) || (b.items.length === 0 && Boolean(b.note));
  return (
    <Fold className="card" title={`${b.number}. ${b.name}`} info={holds(b, live.length, settledCount)} open={start}>
      <p className="muted">{b.contains}</p>
      {b.note && <p className="note">{b.note}</p>}
      {live.length > 0 && (
        <ul className="items">
          {live.map((i) => (
            <ItemRow key={i.id} item={i} />
          ))}
        </ul>
      )}
      {settled.length > 0 && (
        <Fold title="Settled" info={settled.length}>
          <ul className="items">
            {settled.map((i) => (
              <ItemRow key={i.id} item={i} />
            ))}
          </ul>
        </Fold>
      )}
      {settled.length === 0 && b.settledCount > 0 && <p className="muted small-text">Settled items are left out: tick Show settled items to list them.</p>}
      {b.items.length === 0 && b.settledCount === 0 && !b.note && <p className="muted">Nothing here yet.</p>}
    </Fold>
  );
}

/** The ten buckets with their live items; settled ones on request. */
export function BucketsView({ buckets, settled, onSettled }: { buckets: BucketView[]; settled: boolean; onSettled: (on: boolean) => void }) {
  return (
    <section>
      <h2>Buckets</h2>
      <label className="toggle">
        <input type="checkbox" checked={settled} onChange={(e) => onSettled(e.target.checked)} aria-label="Show settled items" /> Show settled items
      </label>
      <FoldPage>
        {buckets.map((b) => (
          <Bucket key={b.key} b={b} />
        ))}
      </FoldPage>
    </section>
  );
}
