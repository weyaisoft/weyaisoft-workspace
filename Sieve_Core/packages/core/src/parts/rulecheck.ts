/**
 * Rule checks before tools (part 7 of the buckets and hook moments; owner, 2026-11-20). A rule in rules.json may carry
 * checks: the tools each looks at, the pattern that breaks the rule, what is allowed anyway (a pattern each match is
 * tested against, and paths it doesn't apply to), and whether a match stops the call or warns. Core rules are checked
 * this way; the rules in CLAUDE.md files aren't enforced here (Claude Code loads them, and the Rules bucket lists them).
 * Neither a reason nor a warning ever repeats what matched, as it may be a secret.
 */
import { pattern, type Config, type RuleCheck } from "../config.js";

export interface Finding {
  rule: string;
  what: string;
  check: RuleCheck;
}

/** What the call would write or run, by tool: the new text of a file, or the command. */
function texts(tool: string, input: Record<string, unknown>): string[] {
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  switch (tool) {
    case "Write":
      return [str(input.content)];
    case "Edit":
      return [str(input.new_string)];
    case "MultiEdit":
      return Array.isArray(input.edits) ? input.edits.map((e) => str((e as Record<string, unknown>)?.new_string)) : [];
    case "NotebookEdit":
      return [str(input.new_source)];
    case "Bash":
    case "PowerShell":
      return [str(input.command)];
    default:
      return [];
  }
}

const target = (input: Record<string, unknown>) => String(input.file_path ?? input.notebook_path ?? "");

function breaks(config: Config, check: RuleCheck, tool: string, input: Record<string, unknown>): boolean {
  if (!check.tools.includes(tool)) return false;
  if (check.except_paths && target(input) && pattern(config, check.except_paths).test(target(input))) return false;
  const found = pattern(config, check.pattern);
  const every = new RegExp(found.source, found.flags.includes("g") ? found.flags : `${found.flags}g`);
  const allowed = check.allow ? pattern(config, check.allow) : null;
  for (const text of texts(tool, input)) {
    for (const match of text.matchAll(every)) {
      if (!allowed || !allowed.test(match[0])) return true;
    }
  }
  return false;
}

/** Every check this call breaks. */
export function findings(config: Config, tool: string, input: Record<string, unknown>): Finding[] {
  const out: Finding[] = [];
  for (const rule of (config.rules.rules ?? []).filter((r) => r.enabled !== false)) {
    for (const check of rule.checks ?? []) {
      if (breaks(config, check, tool, input)) out.push({ rule: rule.id, what: rule.what, check });
    }
  }
  return out;
}

/** PreToolUse: the reason to stop this call, and the warnings to give. */
export function onTool(config: Config, tool: string, input: Record<string, unknown>): { stop: string | null; warn: string | null } {
  const found = findings(config, tool, input);
  const say = (f: Finding) => `${f.rule}: ${f.check.what ?? "the call matches what this rule forbids"} (the rule: ${f.what})`;
  const stops = found.filter((f) => f.check.action === "stop");
  const warns = found.filter((f) => f.check.action !== "stop");
  return {
    stop: stops.length
      ? `Sieve stopped this call: it breaks a core rule.\n${stops.map(say).join("\n")}\nDo it another way that keeps to the rule; if the rule is wrong here, ask the owner.`
      : null,
    warn: warns.length ? `Sieve: this call may break a rule.\n${warns.map(say).join("\n")}` : null,
  };
}
