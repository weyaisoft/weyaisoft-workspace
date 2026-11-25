import { useState } from "react";
import type { SettingLine, SettingsResponse } from "../../server/types";
import { Fold, FoldPage, SHORT, count } from "../Fold";
import { LayerStack } from "../LayerStack";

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
        <LayerStack from={[line.layer]} />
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

/** Settings grouped by the first part of their name (`settings.readback.judge` is in `readback`), in their order. */
function groups(lines: SettingLine[], prefix: string): [string, SettingLine[]][] {
  const out = new Map<string, SettingLine[]>();
  for (const line of lines) {
    const name = line.path.slice(prefix.length + 1).split(".")[0] || line.path;
    out.set(name, [...(out.get(name) ?? []), line]);
  }
  return [...out];
}

function SettingsTable({ lines, file, prefix, onSave }: { lines: SettingLine[]; file: string; prefix: string; onSave: Save }) {
  return (
    <div className="table-wrap">
      <table className="settings-table">
        <thead>
          <tr>
            <th>Setting</th>
            <th>Value</th>
            <th>Layer</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <Line key={l.path} line={l} file={file} prefix={prefix} onSave={onSave} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SettingsView({ data, onSave }: { data: SettingsResponse; onSave: Save }) {
  const settingGroups = groups(data.settings, "settings");
  return (
    <FoldPage>
      <section>
        <Fold heading="h2" title="Settings" info={`${count(data.settings.length, "setting")} in ${count(settingGroups.length, "group")}`} open>
          <p className="muted">
            Every merged value and the layer it came from. Changes go to the repo layer only ({data.repo.dir}) and are checked first; a change that would
            fail the check isn't saved. Values are JSON: <code>true</code>, <code>3</code>, <code>"text"</code>.
          </p>
          {settingGroups.map(([name, lines]) => {
            const repo = lines.filter((l) => l.layer === "repo").length;
            return (
              <Fold key={name} className="card" title={name} info={`${count(lines.length, "setting")}${repo ? `, ${repo} from repo` : ""}`} open={lines.length <= SHORT}>
                <SettingsTable lines={lines} file="settings.json" prefix="settings" onSave={onSave} />
              </Fold>
            );
          })}
        </Fold>

        <Fold heading="h2" title="Hooks" info={count(data.hooks.events.length, "event")} open>
          <p className="muted">
            Command: <code>{data.hooks.command ?? "the installed core's dist/hook.js"}</code>. After changing hooks, run <code>sieve install</code> so
            Claude Code uses them.
          </p>
          {data.hooks.events.map((e) => (
            <Fold key={e.event} className="card" title={e.event} info={`${e.moment ?? "no moment"} · ${count(e.parts.length, "part")}`}>
              <p>
                Moment: {e.moment ?? <span className="problem">no moment</span>} · runs {e.async ? "in the background" : "in line"}
                {e.timeout_seconds ? `, ${e.timeout_seconds} s limit` : ""}
              </p>
              <p>
                Parts: <Parts event={e.event} parts={e.parts} onSave={onSave} />
              </p>
            </Fold>
          ))}
          <Fold className="card" title="Every hooks.json value and its layer" info={count(data.hooksLines.length, "value")}>
            <SettingsTable lines={data.hooksLines} file="hooks.json" prefix="hooks" onSave={onSave} />
          </Fold>
          {data.removed.length > 0 && (
            <Fold heading="h3" className="warn" title="What a layer took out of a list" info={data.removed.length} open={data.removed.length <= SHORT}>
              <ul>
                {data.removed.map((r) => (
                  <li key={`${r.path}-${r.layer}`} className="warn">
                    {r.path} ({r.layer}): removes {r.items.join(", ")}
                  </li>
                ))}
              </ul>
            </Fold>
          )}
        </Fold>
      </section>
    </FoldPage>
  );
}
