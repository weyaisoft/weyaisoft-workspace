import { useState } from "react";
import type { SkillRow, SkillsResponse, WriteResult } from "../../server/types";
import { postJson, useApi } from "../api";
import { LongText } from "../Fold";
import { LayerStack } from "../LayerStack";
import { WriteNotice } from "./WriteNotice";

/** Where a skill comes from, in plain words. */
const FROM: Record<SkillRow["source"], (plugin: string | null) => string> = {
  user: () => "one of your own skills",
  project: () => "this project's skill",
  command: () => "a command",
  plugin: (p) => (p ? `from the ${p} plugin` : "from a plugin"),
};

const counted = (s: SkillRow) =>
  s.counts ? `suggested ${s.counts.suggested} · used ${s.counts.used} · ignored ${s.counts.ignored} · stopped ${s.counts.stopped}` : "nothing recorded yet";

/** Every skill Claude Code can load here, a switch per skill for this repo, and what happened with each. */
export function SkillsView({ data, onToggle }: { data: SkillsResponse; onToggle: (name: string, allowed: boolean) => void }) {
  const t = data.turns;
  return (
    <section>
      <h2>Skills</h2>
      <p className="muted">
        {data.mode === "only" ? "Only the skills switched on run in this repo." : "Every skill runs in this repo except those switched off."} A switch writes{" "}
        <code>skills</code> in the repo layer's settings.json; run <code>sieve install</code> afterwards so Claude Code's own settings follow.
        {!data.enabled && " Skills are switched off in settings: nothing is stopped or suggested."}
        {data.enabled && !data.suggest && " Suggestions are off."}
      </p>
      {data.skills.length === 0 && <p className="muted">No skills found.</p>}
      {data.skills.map((s) => (
        <div key={s.name} className={s.allowed ? "card" : "card off"}>
          <h3>
            <label className="toggle">
              <input type="checkbox" checked={s.allowed} onChange={() => onToggle(s.name, !s.allowed)} aria-label={`${s.name} ${s.allowed ? "on" : "off"}`} /> {s.name}
            </label>{" "}
            <span className="muted small-text">
              {s.allowed ? "on" : "off"}, {FROM[s.source](s.plugin)}
              {s.model_invocable ? "" : ", only when typed"}
            </span>{" "}
            <LayerStack from={[s.decidedBy]} />
          </h3>
          {s.description && <LongText text={s.description} />}
          <p className="muted small-text">{counted(s)}</p>
          {s.counts && s.counts.turns_used > 0 && (
            <p className="muted small-text">
              Used in {s.counts.turns_used} turns ({s.counts.problems_when_used} problems or corrections); other turns {s.counts.turns_not} ({s.counts.problems_when_not}).
            </p>
          )}
        </div>
      ))}
      <h2>Turns</h2>
      {t.all === 0 ? (
        <p className="muted">No turns recorded yet.</p>
      ) : (
        <p>
          {t.all} turns: {t.with_skill} with a skill used ({t.problems_with_skill} problems or corrections), {t.without_skill} without ({t.problems_without_skill})
          {t.problems_unplaced ? `; ${t.problems_unplaced} not placed in a turn` : ""}.
        </p>
      )}
      <p className="muted small-text">{data.note}</p>
    </section>
  );
}

/** The Skills page: reads the API, switches a skill, shows the result of the write. */
export function Skills() {
  const { data, error, reload } = useApi<SkillsResponse>("skills");
  const [result, setResult] = useState<WriteResult | null>(null);
  const toggle = async (name: string, allowed: boolean) => {
    const r = await postJson(`skills/${encodeURIComponent(name)}`, { allowed });
    setResult(r);
    if (r.saved) reload();
  };
  if (error) return <p className="problem">Could not read it: {error}</p>;
  if (!data) return <p className="muted">Reading…</p>;
  return (
    <>
      <WriteNotice result={result} />
      <SkillsView data={data} onToggle={toggle} />
    </>
  );
}
