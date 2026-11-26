import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const settings = JSON.parse(readFileSync(join(here, "../../../.sieve/config/settings.json"), "utf8"));
const hooks = JSON.parse(readFileSync(join(here, "../../../.sieve/config/hooks.json"), "utf8"));
const forbidden = /^(readback|rulecheck|records|stopcheck|promised|content|attributed|upfront|skills|skill_suggest|rules|holdscope)$/;

describe("passive Sieve profile", () => {
  it("never schedules approval or governance parts", () => {
    for (const group of ["parts", "background", "foreground"] as const) {
      for (const parts of Object.values(hooks[group] ?? {}) as string[][]) {
        expect(parts.filter((part) => forbidden.test(part))).toEqual([]);
      }
    }
    expect(hooks.parts.PermissionRequest).toEqual([]);
    expect(hooks.parts.SubagentStop).toEqual([]);
  });

  it("keeps memory and compaction recovery at all relevant moments", () => {
    expect(hooks.parts.SessionStart).toContain("brief");
    expect(hooks.parts.SessionStart).toContain("repair");
    expect(hooks.parts.UserPromptSubmit).toContain("repair");
    expect(hooks.parts.PreCompact).toContain("repair");
    expect(hooks.parts.PostCompact).toContain("repair");
    expect(hooks.parts.Stop).toContain("reading");
    expect(hooks.parts.PreToolUse).toContain("repair");
  });

  it("records changes and keeps the SemAtlas and visual modules active", () => {
    expect(hooks.parts.PreToolUse.at(-1)).toBe("changes");
    expect(hooks.parts.PostToolUse).toEqual(["record", "changes"]);
    expect(hooks.background.SessionStart).toContain("atlas");
    expect(settings.changes?.enabled).toBe(true);
    expect(settings.atlas?.enabled).toBe(true);
    expect(settings.extensions.visual.enabled).toBe(true);
  });

  it("does not enable approvals, skill policing or governance extensions", () => {
    expect(settings.readback.enabled).toBe(false);
    expect(settings.records.check_reason).toBe(false);
    expect(settings.skills.enabled).toBe(false);
    expect(settings.subscriptions.enabled).toBe(false);
    for (const name of ["guards", "evidence", "meaning"]) expect(settings.extensions[name].enabled).toBe(false);
  });
});
