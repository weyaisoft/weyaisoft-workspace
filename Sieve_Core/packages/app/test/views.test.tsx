// @vitest-environment jsdom
// A light check of the UI's views: what they show from the API's data, and what they ask the server to change.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BucketView, RulesResponse, SettingsResponse } from "../src/server/types.js";
import { BucketsView } from "../src/ui/views/Buckets.js";
import { CheckView } from "../src/ui/views/Check.js";
import { RulesView } from "../src/ui/views/Rules.js";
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
