import type { BucketView, Item } from "../../server/types";

function ItemRow({ item }: { item: Item }) {
  return (
    <li className={item.settled ? "item settled" : "item"}>
      <div>
        {item.status && <span className={`badge status-${item.status}`}>{item.status}</span>} <span>{item.text}</span>{" "}
        <span className="muted">[{item.id}]</span>
      </div>
      {item.reason && <div className="muted">because {item.reason}</div>}
      {item.quote && <blockquote>“{item.quote}”</blockquote>}
      {item.source && (
        <div className="muted small-text">
          {item.source.role}, session {item.source.session}, {item.source.at}
        </div>
      )}
    </li>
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
      {buckets.map((b) => (
        <div key={b.key} className="card">
          <h3>
            {b.number}. {b.name}{" "}
            <span className="muted small-text">
              {b.items.length} shown{b.settledCount > 0 ? `, ${b.settledCount} settled left out` : ""}
            </span>
          </h3>
          <p className="muted">{b.contains}</p>
          {b.note && <p className="note">{b.note}</p>}
          {b.items.length > 0 ? (
            <ul className="items">
              {b.items.map((i) => (
                <ItemRow key={i.id} item={i} />
              ))}
            </ul>
          ) : (
            !b.note && <p className="muted">Nothing here yet.</p>
          )}
        </div>
      ))}
    </section>
  );
}
