// @vitest-environment jsdom
// A light check of the UI's views: what they show from the API's data, and what they ask the server to change.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BucketView, Item, ModelsResponse, RulesResponse, SessionDetail, SessionSummary, SettingsResponse } from "../src/server/types.js";
import { SHORT } from "../src/ui/Fold.js";
import { BucketsView } from "../src/ui/views/Buckets.js";
import { CheckView } from "../src/ui/views/Check.js";
import { ModelsView } from "../src/ui/views/Models.js";
import { RulesView } from "../src/ui/views/Rules.js";
import { SessionsView } from "../src/ui/views/Sessions.js";
import { SettingsView } from "../src/ui/views/Settings.js";
import { WriteNotice } from "../src/ui/views/WriteNotice.js";

afterEach(cleanup);

describe("views", () => {
  it("Check shows the problems and the warnings, or says every file is valid", () => {
    const { rerender } = render(<CheckView data={{ problems: ["settings.x (repo): not a setting Sieve knows"], warnings: ["rule a is switched off (repo)"], layers: ["core", "repo"] }} />);
    expect(screen.getByText("settings.x (repo): not a setting Sieve knows")).toBeTruthy();
    expect(screen.getByText("rule a is switched off (repo)")).toBeTruthy();
    rerender(<CheckView data={{ problems: [], warnings: [], layers: ["core"] }} />);
    expect(screen.getByText(/every file is valid/i)).toBeTruthy();
  });

  it("Buckets shows each item's status, source and quote, and asks for settled ones", () => {
    const onSettled = vi.fn();
    const buckets: BucketView[] = [
      {
        key: "questions",
        number: 3,
        name: "Questions",
        contains: "what was asked",
        statuses: ["open", "answered"],
        items: [{ id: "q-1", text: "Which port?", status: "open", quote: "which port do we use", source: { session: "S1", role: "owner", at: "2026-11-21T10:00:00Z" }, settled: false }],
        settledCount: 2,
      },
    ];
    render(<BucketsView buckets={buckets} settled={false} onSettled={onSettled} />);
    expect(screen.getByText("Which port?")).toBeTruthy();
    expect(screen.getByText("open")).toBeTruthy();
    expect(screen.getByText(/which port do we use/)).toBeTruthy();
    expect(screen.getByText(/owner, session S1/)).toBeTruthy();
    expect(screen.getByText(/2 settled/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/show settled/i));
    expect(onSettled).toHaveBeenCalledWith(true);
  });

  // S59: an item not every reading of the reading pass filed is shown as unsure, with why; a sure one isn't.
  it("Buckets marks an unsure item as unsure, with why, and leaves a sure one unmarked", () => {
    const item = (id: string, text: string, unsure?: string): Item => ({ id, text, status: "outstanding", settled: false, source: { session: "S1", role: "owner", at: "t" }, ...(unsure ? { unsure } : {}) });
    const buckets: BucketView[] = [
      { key: "commitments_tasks", number: 5, name: "Commitments & Tasks", contains: "work", statuses: ["outstanding"], items: [item("c-1", "Add a /health endpoint", "filed by 1 of 2 readings"), item("c-2", "Log cache misses")], settledCount: 0 },
    ];
    render(<BucketsView buckets={buckets} settled={false} onSettled={vi.fn()} />);
    expect(screen.getAllByText("unsure")).toHaveLength(1);
    expect(screen.getByText("unsure: filed by 1 of 2 readings")).toBeTruthy();
  });

  it("Rules switches a rule by id", () => {
    const onToggle = vi.fn();
    const data: RulesResponse = {
      rules: [{ id: "edit_with_tools", what: "Edit with tools", source: "owner", moments: ["before_tool"], enabled: true, enabledBy: null, layers: ["core"], checks: [], patterns: [] }],
      patterns: [{ name: "p.one", kind: "pattern", what: "a word", regex: "^a", flags: "", layers: ["core"], examples: [{ text: "abc", must: "match", pass: false }], failures: ["must match: abc"] }],
      claudeRules: [],
    };
    render(<RulesView data={data} onToggle={onToggle} />);
    fireEvent.click(screen.getByLabelText("edit_with_tools on"));
    expect(onToggle).toHaveBeenCalledWith("edit_with_tools", false);
    expect(screen.getByText("abc")).toBeTruthy();
    expect(screen.getByText("fails")).toBeTruthy();
  });

  it("Settings saves a value to the repo layer as JSON", () => {
    const onSave = vi.fn();
    const data: SettingsResponse = {
      settings: [{ path: "settings.readback.judge", value: "false", layer: "core" }],
      hooksLines: [],
      removed: [],
      repo: { dir: "/p/.sieve/config", settings: null, hooks: null },
      hooks: { command: null, events: [{ event: "PostToolUse", moment: "after_tool", parts: ["record"], async: false, timeout_seconds: null }] },
    };
    render(<SettingsView data={data} onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: "Change settings.readback.judge" }));
    fireEvent.change(screen.getByLabelText("New value for settings.readback.judge"), { target: { value: "true" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith("settings.json", "readback.judge", true);
  });

  it("a refused change shows its problems; a saved hooks change says sieve install must run", () => {
    const { rerender } = render(<WriteNotice result={{ saved: false, problems: ["settings.a (repo): should be a boolean, not a string"], warnings: [], file: "f", install: false }} />);
    expect(screen.getByText(/not saved/i)).toBeTruthy();
    expect(screen.getByText("settings.a (repo): should be a boolean, not a string")).toBeTruthy();
    rerender(<WriteNotice result={{ saved: true, problems: [], warnings: [], file: "f", install: true }} />);
    expect(screen.getByText(/sieve install/)).toBeTruthy();
  });
});

// Long pages fold: every section and group is a <details> whose summary says what is inside and how many. Nothing is
// dropped or cut: a closed fold and a clamped text keep their whole content in the page.
const item = (n: number, extra: Partial<Item> = {}): Item => ({ id: `d-${n}`, text: `Decision number ${n}`, status: "current", settled: false, ...extra });
const bucket = (key: string, number: number, name: string, items: Item[], settledCount = 0): BucketView => ({
  key,
  number,
  name,
  contains: `what ${name} holds`,
  statuses: ["current", "superseded"],
  items,
  settledCount,
});
/** The one <details> whose own summary's text matches. */
function fold(container: HTMLElement, summary: RegExp): HTMLDetailsElement {
  const found = [...container.querySelectorAll("details")].filter((d) => summary.test(d.querySelector(":scope > summary")?.textContent ?? ""));
  if (found.length !== 1) {
    const all = [...container.querySelectorAll("summary")].map((s) => s.textContent).join(" | ");
    throw new Error(`expected one fold matching ${summary}, found ${found.length}: ${all}`);
  }
  return found[0] as HTMLDetailsElement;
}
const allFolds = (container: HTMLElement) => [...container.querySelectorAll("details")];
const longText = Array.from({ length: 40 }, (_, i) => `line ${i + 1} of a long quote`).join("\n");

describe("folds", () => {
  it("Buckets: each bucket is a fold whose summary counts live and settled items; short ones open, long and empty ones closed", () => {
    const many = Array.from({ length: SHORT + 5 }, (_, i) => item(i + 1));
    const { container } = render(
      <BucketsView
        buckets={[bucket("decisions", 1, "Decisions", many, 3), bucket("questions", 3, "Questions", [item(100, { id: "q-1", text: "Which port?" })]), bucket("goals", 2, "Goals", [])]}
        settled={false}
        onSettled={() => {}}
      />,
    );
    const decisions = fold(container, new RegExp(`^1\\. Decisions — ${many.length} live, 3 settled`));
    expect(decisions.open).toBe(false);
    for (const i of many) expect(screen.getByText(i.text)).toBeTruthy();
    expect(decisions.querySelectorAll("li").length).toBe(many.length);
    expect(fold(container, /^3\. Questions — 1 live$/).open).toBe(true);
    expect(fold(container, /^2\. Goals — nothing yet$/).open).toBe(false);
  });

  it("Buckets: settled items, when shown, sit in their own fold that starts closed", () => {
    const { container } = render(
      <BucketsView
        buckets={[bucket("decisions", 1, "Decisions", [item(1), item(2, { settled: true, status: "superseded" }), item(3, { settled: true, status: "superseded" })])]}
        settled={true}
        onSettled={() => {}}
      />,
    );
    expect(fold(container, /^1\. Decisions — 1 live, 2 settled$/).open).toBe(true);
    const settled = fold(container, /^Settled — 2$/);
    expect(settled.open).toBe(false);
    expect(settled.querySelectorAll("li").length).toBe(2);
  });

  it("Expand all opens every fold on the page and Collapse all closes them", () => {
    const { container } = render(
      <BucketsView buckets={[bucket("decisions", 1, "Decisions", Array.from({ length: SHORT + 1 }, (_, i) => item(i))), bucket("goals", 2, "Goals", [])]} settled={false} onSettled={() => {}} />,
    );
    expect(allFolds(container).some((d) => !d.open)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
    expect(allFolds(container).every((d) => d.open)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(allFolds(container).every((d) => !d.open)).toBe(true);
  });

  it("a long text is clamped with a show-all toggle and keeps its whole content in the page", () => {
    const { container } = render(<BucketsView buckets={[bucket("questions", 3, "Questions", [item(1, { quote: longText })])]} settled={false} onSettled={() => {}} />);
    expect(container.textContent).toContain("line 1 of a long quote");
    expect(container.textContent).toContain("line 40 of a long quote");
    expect(container.querySelector(".clamped")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(container.querySelector(".clamped")).toBeNull();
    expect(container.textContent).toContain("line 40 of a long quote");
    expect(screen.getByRole("button", { name: "Show less" })).toBeTruthy();
  });

  it("a short text has no toggle", () => {
    render(<BucketsView buckets={[bucket("questions", 3, "Questions", [item(1, { quote: "short" })])]} settled={false} onSettled={() => {}} />);
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
  });

  it("Rules: each rule, pattern and rule file folds; a pattern's examples start closed unless one fails", () => {
    const data: RulesResponse = {
      rules: [
        {
          id: "edit_with_tools",
          what: "Edit with tools",
          source: "owner",
          moments: ["before_tool"],
          enabled: true,
          enabledBy: null,
          layers: ["core"],
          checks: [{ tools: ["Bash"], pattern: "p.one", action: "deny" }],
          patterns: [],
        },
        { id: "no_secrets", what: "No secrets", source: "owner", moments: [], enabled: false, enabledBy: "repo", layers: ["core"], checks: [], patterns: [] },
      ],
      patterns: [
        {
          name: "p.ok",
          kind: "pattern",
          what: "fine",
          regex: "^a",
          flags: "",
          layers: ["core"],
          examples: [
            { text: "abc", must: "match", pass: true },
            { text: "xyz", must: "not match", pass: true },
          ],
          failures: [],
        },
        { name: "p.bad", kind: "pattern", what: "broken", regex: "^b", flags: "", layers: ["core"], examples: [{ text: "abc", must: "match", pass: false }], failures: ["must match: abc"] },
      ],
      claudeRules: [
        { file: "CLAUDE.md", rules: Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, line: i + 1, section: "Hard rules", text: `Rule text ${i}`, applies: null, moments: null })) },
      ],
    };
    const onToggle = vi.fn();
    const { container } = render(<RulesView data={data} onToggle={onToggle} />);
    expect(fold(container, /^Core rules — 2 rules, 1 on$/).open).toBe(true);
    const rule = fold(container, /^edit_with_tools — on · 1 check/);
    expect(rule.open).toBe(false);
    // The switch in the summary switches the rule and leaves the fold as it was.
    fireEvent.click(screen.getByLabelText("edit_with_tools on"));
    expect(onToggle).toHaveBeenCalledWith("edit_with_tools", false);
    expect(rule.open).toBe(false);
    expect(fold(container, /^no_secrets — off/)).toBeTruthy();
    expect(fold(container, /^Examples — 2, all pass$/).open).toBe(false);
    expect(fold(container, /^Examples — 1, 1 failing$/).open).toBe(true);
    const file = fold(container, /^CLAUDE\.md — 30 rules$/);
    expect(file.open).toBe(false);
    expect(file.querySelectorAll("li").length).toBe(30);
  });

  it("Settings: settings fold by group and hooks by event, with counts", () => {
    const data: SettingsResponse = {
      settings: [
        { path: "settings.readback.judge", value: "false", layer: "core" },
        { path: "settings.readback.timeout", value: "5", layer: "repo" },
        { path: "settings.reading.model", value: '"x"', layer: "core" },
      ],
      hooksLines: [{ path: "hooks.parts.PostToolUse", value: '["record"]', layer: "core" }],
      removed: [],
      repo: { dir: "/p/.sieve/config", settings: null, hooks: null },
      hooks: { command: null, events: [{ event: "PostToolUse", moment: "after_tool", parts: ["record", "changes"], async: false, timeout_seconds: null }] },
    };
    const { container } = render(<SettingsView data={data} onSave={() => {}} />);
    expect(fold(container, /^readback — 2 settings, 1 from repo$/).open).toBe(true);
    expect(fold(container, /^reading — 1 setting$/)).toBeTruthy();
    expect(fold(container, /^PostToolUse — after_tool · 2 parts$/)).toBeTruthy();
    expect(fold(container, /^Every hooks\.json value and its layer — 1 value$/).open).toBe(false);
  });

  it("Models: each role folds, and the call history starts closed with its counts", () => {
    const data: ModelsResponse = {
      roles: { judge: { what: "judges read-backs", model: "m1", effort: "low", fallbacks: [{ model: "m2" }], when_all_fail: "ask" } },
      proxies: {},
      keys: {},
      providers: {},
      machines: {},
      connections: {},
      history: [
        { at: "t1", event: "call", role: "judge", outcome: "model", used: { model: "m1" } },
        { at: "t2", event: "call", role: "judge", outcome: "model", used: { model: "m2" }, announcements: ["m1 failed: using m2"] },
        { at: "t3", event: "call", role: "judge", outcome: "patterns", used: null },
      ],
    };
    const { container } = render(<ModelsView data={data} />);
    expect(fold(container, /^judge — m1 \(low\) · 1 fallback$/)).toBeTruthy();
    const history = fold(container, /^Model calls and switches — 3 calls, 1 switch, 1 without a model$/);
    expect(history.open).toBe(false);
    expect(history.querySelectorAll("tbody tr").length).toBe(3);
  });

  it("Sessions: each session folds with its count of tool calls; opening one asks for its record, whose long lists start closed", () => {
    const onOpen = vi.fn();
    const sessions: SessionSummary[] = [
      { id: "5b522841-1", modified: "2026-11-21T10:00:00Z", actions: 287, pending: false },
      { id: "77aa-2", modified: "2026-11-21T09:00:00Z", actions: 1, pending: true },
    ];
    const detail: SessionDetail = {
      id: "5b522841-1",
      actions: [
        { at: "t1", tool: "Bash", input: { command: "ls" }, ok: true, result: longText },
        { at: "t2", tool: "Edit", input: {}, ok: false, error: "refused" },
      ],
      readback: null,
      reading: { offset: 10, log: [{ at: "t1", segments: 2, filed: 1, updated: 0, dropped: 0 }] },
      stopcheck: null,
      compaction: null,
      models: [],
    };
    const { container, rerender } = render(<SessionsView sessions={sessions} details={{}} onOpen={onOpen} />);
    const first = fold(container, /^5b522841-1 — 287 tool calls/);
    expect(first.open).toBe(false);
    expect(fold(container, /^77aa-2 — 1 tool call · .*read-back waiting/).open).toBe(false);
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(first.querySelector("summary") as HTMLElement);
    expect(onOpen).toHaveBeenCalledWith("5b522841-1", true);
    rerender(<SessionsView sessions={sessions} details={{ "5b522841-1": detail }} onOpen={onOpen} />);
    expect(fold(container, /^After-tool record — 2 calls, 1 failed$/).open).toBe(false);
    expect(fold(container, /^Reading pass — 1 run/).open).toBe(false);
    expect(container.textContent).toContain("line 40 of a long quote");
  });

  it("Check: problems open, and warnings fold with their count", () => {
    const { container } = render(<CheckView data={{ problems: ["a problem"], warnings: ["w1", "w2"], layers: ["core"] }} />);
    expect(fold(container, /^1 problem$/).open).toBe(true);
    expect(fold(container, /^2 warnings$/).open).toBe(true);
  });
});
