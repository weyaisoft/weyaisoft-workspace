#!/usr/bin/env node
/**
 * Sieve's one hook entry point. Claude Code runs it for each event with the event's JSON on stdin; hooks.json says
 * which parts run for which event. It never blocks by failing: a part that breaks is logged and reported to the owner
 * as a system message, and nothing it would have decided is applied.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadConfig, type Config } from "./config.js";
import * as readback from "./parts/readback.js";
import { lastReply } from "./transcript.js";
import { sessionFolder, stateRoot } from "./state.js";

export type HookInput = { hook_event_name?: string; session_id?: string; transcript_path?: string; cwd?: string } & Record<
  string,
  unknown
>;
export type HookOutput = Record<string, unknown>;

interface Part {
  onPrompt?: (c: Config, folder: string, input: HookInput) => string;
  onTool?: (c: Config, folder: string, input: HookInput) => string | null;
}

const PARTS: Record<string, Part> = {
  readback: {
    onPrompt: (c, folder, input) =>
      readback.onPrompt(c, folder, lastReply(String(input.transcript_path ?? "")), String(input.prompt ?? ""), new Date().toISOString()),
    onTool: (c, folder, input) =>
      readback.onTool(c, folder, String(input.tool_name ?? ""), (input.tool_input ?? {}) as Record<string, unknown>),
  },
};

/** The parts hooks.json may name. */
export const PART_NAMES: string[] = Object.keys(PARTS);

export function handle(input: HookInput, env: NodeJS.ProcessEnv = process.env): HookOutput {
  const event = String(input.hook_event_name ?? "");
  // SIEVE_PROJECT names the project when the session starts elsewhere (a T3 worktree starts one folder above it).
  const project = env.SIEVE_PROJECT || env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  let config: Config;
  try {
    config = loadConfig(project, env);
  } catch (error) {
    return { systemMessage: `Sieve could not run: ${(error as Error).message}` };
  }
  const root = stateRoot(project, config.settings.state_dir, env);
  const folder = sessionFolder(root, String(input.session_id ?? ""));
  const texts: string[] = [];
  const problems: string[] = [];
  for (const name of config.hooks.parts[event] ?? []) {
    const part = PARTS[name];
    try {
      if (!part) throw new Error(`hooks.json names a part "${name}" that Sieve doesn't have`);
      if (event === "PreToolUse" && part.onTool) {
        const reason = part.onTool(config, folder, input);
        if (reason) {
          return { hookSpecificOutput: { hookEventName: event, permissionDecision: "deny", permissionDecisionReason: reason } };
        }
      } else if (event === "UserPromptSubmit" && part.onPrompt) {
        const text = part.onPrompt(config, folder, input);
        if (text) texts.push(text);
      }
    } catch (error) {
      problems.push(`${name}: ${(error as Error).message}`);
      try {
        mkdirSync(root, { recursive: true });
        appendFileSync(join(root, "errors.log"), `${new Date().toISOString()} ${event} ${name}: ${(error as Error).stack}\n`);
      } catch {
        // nowhere to log: the system message below still says it
      }
    }
  }
  const out: HookOutput = {};
  if (texts.length) out.hookSpecificOutput = { hookEventName: event, additionalContext: texts.join("\n\n") };
  if (problems.length) out.systemMessage = `Sieve part failed (nothing it would have decided was applied): ${problems.join("; ")}`;
  return out;
}

function main(): void {
  let input: HookInput = {};
  try {
    input = JSON.parse(readFileSync(0, "utf8") || "{}") as HookInput;
  } catch (error) {
    process.stdout.write(JSON.stringify({ systemMessage: `Sieve got input it couldn't read: ${(error as Error).message}` }));
    return;
  }
  const out = handle(input);
  if (Object.keys(out).length) process.stdout.write(JSON.stringify(out));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
