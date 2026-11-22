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
import { getJson, postJson, useApi } from "./api";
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

export function App() {
  const [tab, setTab] = useState<Tab>("Buckets");
  const overview = useApi<Overview>("overview");
  return (
    <div className="app">
      <header>
        <h1>Sieve</h1>
        <span className="muted">{overview.data?.project ?? ""}</span>
      </header>
      <nav>
        {TABS.map((t) => (
          <button key={t} className={t === tab ? "tab active" : "tab"} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </nav>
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
      {overview.data && (
        <footer className="muted">
          Layers:{" "}
          {overview.data.layers.map((l) => `${l.name} (${l.files.length ? l.files.join(", ") : "no files"})`).join(" · ")} · state in {overview.data.stateRoot}
        </footer>
      )}
    </div>
  );
}
