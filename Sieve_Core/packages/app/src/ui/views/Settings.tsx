import { useState } from "react";
import type { SettingLine, SettingsResponse } from "../../server/types";

type Save = (file: string, path: string, value: unknown) => void;

/** One merged value with its layer; changing it writes the repo layer, and a repo value can be taken out again. */
function Line({ line, file, prefix, onSave }: { line: SettingLine; file: string; prefix: string; onSave: Save }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(line.value);
  const [error, setError] = useState<string | null>(null);
  const path = line.path.slice(prefix.length + 1);
  const submit = () => {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      setError("Not valid JSON: put text in double quotes.");
      return;
    }
    setError(null);
    setEditing(false);
    onSave(file, path, value);
  };
  return (
    <tr>
      <td>
        <code>{line.path}</code>
      </td>
      <td>
        {editing ? (
          <>
            <input value={text} onChange={(e) => setText(e.target.value)} aria-label={`New value for ${line.path}`} className="value-input" />
            <button className="small" onClick={submit}>
              Save
            </button>
            <button className="small" onClick={() => setEditing(false)}>
              Cancel
            </button>
            {error && <div className="problem">{error}</div>}
          </>
        ) : (
          <code>{line.value}</code>
        )}
      </td>
      <td>
        <span className={`badge layer-${line.layer}`}>{line.layer}</span>
      </td>
      <td>
        {!editing && (
          <button
            className="small"
            aria-label={`Change ${line.path}`}
            onClick={() => {
              setText(line.value);
              setEditing(true);
            }}
          >
            Change
          </button>
        )}
        {!editing && line.layer === "repo" && (
          <button className="small" aria-label={`Take ${line.path} out of the repo layer`} onClick={() => onSave(file, path, undefined)}>
            Use earlier layer
          </button>
        )}
      </td>
    </tr>
  );
}

function Parts({ event, parts, onSave }: { event: string; parts: string[]; onSave: Save }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(parts.join(", "));
  if (!editing) {
    return (
      <>
        {parts.join(", ") || <span className="muted">none</span>}{" "}
        <button
          className="small"
          aria-label={`Change parts for ${event}`}
          onClick={() => {
            setText(parts.join(", "));
            setEditing(true);
          }}
        >
          Change
        </button>
      </>
    );
  }
  const list = text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return (
    <>
      <input value={text} onChange={(e) => setText(e.target.value)} aria-label={`Parts for ${event}`} className="value-input" />
      <button
        className="small"
        onClick={() => {
          setEditing(false);
          onSave("hooks.json", `parts.${event}`, list);
        }}
      >
        Save
      </button>
      <button className="small" onClick={() => setEditing(false)}>
        Cancel
      </button>
    </>
  );
}

export function SettingsView({ data, onSave }: { data: SettingsResponse; onSave: Save }) {
  return (
    <section>
      <h2>Settings</h2>
      <p className="muted">
        Every merged value and the layer it came from. Changes go to the repo layer only ({data.repo.dir}) and are checked first; a change that would fail
        the check isn't saved. Values are JSON: <code>true</code>, <code>3</code>, <code>"text"</code>.
      </p>
      <table>
        <thead>
          <tr>
            <th>Setting</th>
            <th>Value</th>
            <th>Layer</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {data.settings.map((l) => (
            <Line key={l.path} line={l} file="settings.json" prefix="settings" onSave={onSave} />
          ))}
        </tbody>
      </table>

      <h2>Hooks</h2>
      <p className="muted">
        Command: <code>{data.hooks.command ?? "the installed core's dist/hook.js"}</code>. After changing hooks, run <code>sieve install</code> so Claude
        Code uses them.
      </p>
      <table>
        <thead>
          <tr>
            <th>Event</th>
            <th>Moment</th>
            <th>Parts</th>
            <th>Runs</th>
          </tr>
        </thead>
        <tbody>
          {data.hooks.events.map((e) => (
            <tr key={e.event}>
              <td>{e.event}</td>
              <td>{e.moment ?? <span className="problem">no moment</span>}</td>
              <td>
                <Parts event={e.event} parts={e.parts} onSave={onSave} />
              </td>
              <td className="muted">
                {e.async ? "in the background" : "in line"}
                {e.timeout_seconds ? `, ${e.timeout_seconds} s limit` : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <details className="card">
        <summary>Every hooks.json value and its layer</summary>
        <table>
          <tbody>
            {data.hooksLines.map((l) => (
              <Line key={l.path} line={l} file="hooks.json" prefix="hooks" onSave={onSave} />
            ))}
          </tbody>
        </table>
      </details>
      {data.removed.length > 0 && (
        <>
          <h3 className="warn">What a layer took out of a list</h3>
          <ul>
            {data.removed.map((r) => (
              <li key={`${r.path}-${r.layer}`} className="warn">
                {r.path} ({r.layer}): removes {r.items.join(", ")}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
