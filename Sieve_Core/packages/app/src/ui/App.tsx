import { useCallback, useState } from "react";
import type {
  BucketView,
  CheckResponse,
  ModelsResponse,
  Overview,
  RulesResponse,
  SessionDetail,
  SessionSummary,
  SettingsResponse,
  WriteResult,
} from "../server/types";
import type { ExtensionsResponse } from "../server/types";
import { getJson, postJson, useApi } from "./api";
import { HealthView } from "./Health";
import { LayersContext } from "./LayerStack";
import { BucketsView } from "./views/Buckets";
import { CheckView } from "./views/Check";
import { Extensions } from "./views/Extensions";
import { ModelsView } from "./views/Models";
import { RulesView } from "./views/Rules";
import { SessionsView, type SessionRecord } from "./views/Sessions";
import { SettingsView } from "./views/Settings";
import { Skills } from "./views/Skills";
import { WriteNotice } from "./views/WriteNotice";

const TABS = ["Buckets", "Rules", "Skills", "Extensions", "Settings & hooks", "Models", "Sessions", "Check"] as const;
type Tab = (typeof TABS)[number];

function Loading<T>({ data, error, children }: { data: T | null; error: string | null; children: (data: T) => JSX.Element }) {
  if (error) return <p className="problem">Could not read it: {error}</p>;
  if (!data) return <p className="muted">Reading…</p>;
  return children(data);
}

function Buckets() {
  const [settled, setSettled] = useState(false);
  const { data, error } = useApi<{ buckets: BucketView[] }>(settled ? "buckets?settled=1" : "buckets");
  return <Loading data={data} error={error}>{(d) => <BucketsView buckets={d.buckets} settled={settled} onSettled={setSettled} />}</Loading>;
}

function Rules() {
  const { data, error, reload } = useApi<RulesResponse>("rules");
  const [result, setResult] = useState<WriteResult | null>(null);
  const toggle = async (id: string, enabled: boolean) => {
    const r = await postJson(`rules/${encodeURIComponent(id)}`, { enabled });
    setResult(r);
    if (r.saved) reload();
  };
  return (
    <>
      <WriteNotice result={result} />
      <Loading data={data} error={error}>{(d) => <RulesView data={d} onToggle={toggle} />}</Loading>
    </>
  );
}

function Settings() {
  const { data, error, reload } = useApi<SettingsResponse>("settings");
  const [result, setResult] = useState<WriteResult | null>(null);
  const save = async (file: string, path: string, value: unknown) => {
    const r = await postJson("settings", value === undefined ? { file, path, remove: true } : { file, path, value });
    setResult(r);
    if (r.saved) reload();
  };
  return (
    <>
      <WriteNotice result={result} />
      <Loading data={data} error={error}>{(d) => <SettingsView data={d} onSave={save} />}</Loading>
    </>
  );
}

function Models() {
  const { data, error } = useApi<ModelsResponse>("models");
  return <Loading data={data} error={error}>{(d) => <ModelsView data={d} />}</Loading>;
}

/** Any number of sessions open at once: each one's record is read (again) whenever it is opened. */
function Sessions() {
  const list = useApi<{ sessions: SessionSummary[] }>("sessions");
  const [details, setDetails] = useState<Record<string, SessionRecord>>({});
  const onOpen = useCallback((id: string, open: boolean) => {
    if (!open) return;
    getJson<SessionDetail>(`sessions/${encodeURIComponent(id)}`)
      .then((d) => setDetails((all) => ({ ...all, [id]: d })))
      .catch((e: Error) => setDetails((all) => ({ ...all, [id]: { error: e.message } })));
  }, []);
  return <Loading data={list.data} error={list.error}>{(d) => <SessionsView sessions={d.sessions} details={details} onOpen={onOpen} />}</Loading>;
}

function Check() {
  const { data, error, reload } = useApi<CheckResponse>("check");
  return <Loading data={data} error={error}>{(d) => <CheckView data={d} onRefresh={reload} />}</Loading>;
}

/** The pages, grouped by what they are about. */
const GROUPS: { name: string; tabs: Tab[] }[] = [
  { name: "What it keeps", tabs: ["Buckets", "Sessions"] },
  { name: "What it enforces", tabs: ["Rules", "Skills", "Extensions"] },
  { name: "How it runs", tabs: ["Settings & hooks", "Models", "Check"] },
];

/** A page's address: "Settings & hooks" is #settings-hooks, so a reload or a link opens the same page. */
export const slug = (t: Tab) => t.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");
export const tabFromHash = (hash: string): Tab => TABS.find((t) => slug(t) === hash.replace(/^#/, "")) ?? "Buckets";

export function App() {
  const [tab, setTabState] = useState<Tab>(() => tabFromHash(window.location.hash));
  const setTab = useCallback((t: Tab) => {
    setTabState(t);
    window.history.replaceState(null, "", `#${slug(t)}`);
  }, []);
  const overview = useApi<Overview>("overview");
  // The health strip reads again whenever the page changes, so a switch made on one page shows on the next.
  const check = useApi<CheckResponse>(`check?for=${encodeURIComponent(tab)}`);
  const extensions = useApi<ExtensionsResponse>(`extensions?for=${encodeURIComponent(tab)}`);
  const layerNames = overview.data?.layers.map((l) => l.name) ?? [];
  return (
    <LayersContext.Provider value={layerNames}>
      <div className="app">
        <aside className="side">
          <div className="brand">
            <h1>Sieve</h1>
            <p className="project" title={overview.data?.project}>
              {overview.data?.project ?? ""}
            </p>
          </div>
          <nav aria-label="Pages">
            {GROUPS.map((g) => (
              <div key={g.name} className="nav-group">
                <p className="nav-name">{g.name}</p>
                {g.tabs.map((t) => (
                  <button key={t} className={t === tab ? "tab active" : "tab"} aria-current={t === tab ? "page" : undefined} onClick={() => setTab(t)}>
                    {t}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          {overview.data && (
            <div className="side-layers">
              <p className="nav-name">Layers, bottom to top</p>
              <ol>
                {[...overview.data.layers].reverse().map((l) => (
                  <li key={l.name} title={l.dir}>
                    <span className={l.files.length ? "" : "muted"}>{l.name.replace(/^extension:/, "")}</span>
                    <span className="muted small-text">{l.files.length ? l.files.join(", ") : "no files"}</span>
                  </li>
                ))}
              </ol>
              <p className="muted small-text" title={overview.data.stateRoot}>
                State kept in {overview.data.stateRoot}
              </p>
            </div>
          )}
        </aside>
        <div className="page">
          <HealthView check={check.data} extensions={extensions.data} onOpen={setTab} />
          <main>
            {tab === "Buckets" && <Buckets />}
            {tab === "Rules" && <Rules />}
            {tab === "Skills" && <Skills />}
            {tab === "Extensions" && <Extensions />}
            {tab === "Settings & hooks" && <Settings />}
            {tab === "Models" && <Models />}
            {tab === "Sessions" && <Sessions />}
            {tab === "Check" && <Check />}
          </main>
        </div>
      </div>
    </LayersContext.Provider>
  );
}
