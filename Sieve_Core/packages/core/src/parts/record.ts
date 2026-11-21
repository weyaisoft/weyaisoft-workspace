/**
 * The after-tool record (part 1 of the buckets and hook moments; owner, 2026-11-20). After each tool call, what the
 * agent actually did and what it returned, or how it failed, goes into the session's actions.jsonl: the raw source
 * for the Actions and Results & Evidence buckets (docs/design/buckets.md, 6 and 7), each result tied to its call.
 * File tools are recorded by the file they touched, never its contents; everything else is kept whole;
 * anything that looks like a secret (rules.json, systems.secret_value) is redacted before it is written.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { pattern, type Config } from "../config.js";

const FILE_TOOLS = new Set(["Read", "Write", "Edit", "MultiEdit", "NotebookEdit"]);

/** Text as it is recorded: whole (no cap without proof; owner, 2026-11-21), with Windows line ends made plain. */
export function plainText(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

/** Anything that looks like a secret becomes <redacted>; without the pattern, nothing is written at all. */
export function redact(config: Config, text: string): string {
  const secret = pattern(config, "systems.secret_value");
  return text.replace(new RegExp(secret.source, secret.flags.includes("g") ? secret.flags : `${secret.flags}g`), "<redacted>");
}

/** What the call was asked, in brief: the file for file tools, the command for Bash, the main field otherwise. */
export function brief(tool: string, input: Record<string, unknown>): string {
  if (FILE_TOOLS.has(tool)) return String(input.file_path ?? input.notebook_path ?? "");
  if (tool === "Bash" || tool === "PowerShell") return String(input.command ?? "");
  for (const key of ["pattern", "query", "url", "prompt", "description"]) if (typeof input[key] === "string") return input[key] as string;
  return JSON.stringify(input);
}

/** What the call returned, in brief. File tools return file contents, which are not kept. */
function returned(tool: string, response: unknown): string {
  if (FILE_TOOLS.has(tool)) return "";
  if (typeof response === "string") return response;
  if (response && typeof response === "object") {
    const r = response as Record<string, unknown>;
    if (typeof r.stdout === "string" || typeof r.stderr === "string") {
      return [r.stdout, r.stderr ? `stderr: ${String(r.stderr)}` : "", r.interrupted ? "(interrupted)" : ""].filter(Boolean).join("\n");
    }
    if (Array.isArray(r.content)) return r.content.map((c) => (c && typeof c === "object" && "text" in c ? String((c as { text: unknown }).text) : "")).join("\n");
  }
  return JSON.stringify(response ?? "");
}

/** PostToolUse and PostToolUseFailure: one line in the session's actions.jsonl. */
export function onAfterTool(config: Config, folder: string, input: Record<string, unknown>, ok: boolean, now: string): void {
  if (!config.settings.record?.enabled) return;
  const tool = String(input.tool_name ?? "");
  const args = (input.tool_input ?? {}) as Record<string, unknown>;
  const line: Record<string, unknown> = { at: now, id: input.tool_use_id ?? null, tool, ok };
  // A sub-agent's calls come to the same session's record; say whose they are.
  if (typeof input.agent_id === "string" && input.agent_id) line.agent = { id: input.agent_id, type: input.agent_type ?? null };
  if (typeof args.description === "string" && args.description) line.action = plainText(redact(config, args.description));
  line.input = plainText(redact(config, brief(tool, args)));
  if (ok) {
    const result = returned(tool, input.tool_response);
    if (result) line.result = plainText(redact(config, result));
  } else {
    line.error = plainText(redact(config, String(input.error ?? "failed")));
  }
  mkdirSync(folder, { recursive: true });
  appendFileSync(join(folder, "actions.jsonl"), `${JSON.stringify(line)}\n`);
}
