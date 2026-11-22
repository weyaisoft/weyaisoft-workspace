/**
 * The on-stop check (part 6 of the buckets and hook moments; owner, 2026-11-20). After each turn, in the background
 * Stop hook and after the reading pass, Sieve looks at what the turn did and reports, never blocks (an old fault sent
 * a correct answer back by blocking at Stop):
 *
 * - changes made while a read-back was waiting for the owner's yes: file edits, and shell commands that weren't
 *   read-only, that succeeded after the read-back was asked for. Each is reported once and filed under Problems &
 *   Corrections.
 * - work the agent said it would do this turn that is still outstanding, when its last reply asks the owner nothing
 *   (a reply that asks or waits for the owner has a reason to stop).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { pattern, type Config } from "../config.js";
import { loadBucket, type BucketItem } from "../reading.js";
import { load, save } from "../state.js";
import { approvedItems, changesFiles, prose, type ReadbackState } from "./readback.js";

interface Seen {
  /** Lines of actions.jsonl already looked at. */
  actions: number;
  /** When the check last ran: commitments filed after it are this turn's. */
  lastAt: string;
}

interface Action {
  at?: string;
  tool?: string;
  ok?: boolean;
  input?: string;
  /** Set when a sub-agent made the call (record.ts). */
  agent?: unknown;
}

const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/**
 * Whether a call was the agent's own change to the project: not a sub-agent's, and for file tools, a file inside the
 * project (a file written in scratch or temp changes nothing the owner approved). Found live, 2026-11-21: the report
 * came back turn after turn while sub-agents wrote their own files in scratch. Shell commands carry no single path,
 * so they still count.
 */
function ownProjectChange(project: string, a: Action): boolean {
  if (a.agent) return false;
  if (!FILE_TOOLS.has(String(a.tool ?? ""))) return true;
  const path = String(a.input ?? "");
  if (!path) return true;
  const inside = relative(resolve(project), resolve(project, path));
  return inside !== "" && !inside.startsWith("..") && !isAbsolute(inside);
}

function actions(folder: string): Action[] {
  try {
    return readFileSync(join(folder, "actions.jsonl"), "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => {
        try {
          return JSON.parse(l) as Action;
        } catch {
          return {};
        }
      });
  } catch {
    return [];
  }
}

/** Whether the agent's last reply asks the owner something or waits for their say. */
function waitsForOwner(config: Config, reply: string): boolean {
  const text = prose(reply);
  return (
    pattern(config, "readback.mark").test(reply) || pattern(config, "readback.asks").test(text) || pattern(config, "readback.awaits").test(text)
  );
}

function list(lines: string[]): string {
  return lines.map((l) => `- ${l}`).join("\n");
}

/** Stop: what the owner should know about this turn, or "". */
export function onStop(config: Config, project: string, root: string, folder: string, session: string, reply: string, now: string): string {
  const seen = load<Seen>(join(folder, "stopcheck.json"), { actions: 0, lastAt: "" });
  const said: string[] = [];

  const all = actions(folder);
  const fresh = all.slice(Math.min(seen.actions, all.length));
  const readback = load<ReadbackState>(join(folder, "readback.json"), { pending: null, confirmed: [] });
  if (readback.pending && config.settings.readback.enabled) {
    const since = readback.pending.at;
    const readOnly = config.rules.lists["readback.read_only"];
    const ps = config.rules.lists["readback.read_only_powershell"];
    const changed = fresh.filter(
      (a) => a.ok === true && (a.at ?? "") >= since && changesFiles(String(a.tool ?? ""), { command: a.input ?? "" }, readOnly, ps),
    );
    if (changed.length) {
      const lines = changed.map((a) => `${a.tool} ${String(a.input ?? "")}`);
      said.push(`Sieve: changes were made while a read-back was waiting for the owner's yes:\n${list(lines)}`);
      fileProblem(root, session, now, `The agent changed files while a read-back was waiting for the owner's yes (${lines.join("; ")})`);
    }
  }

  // Several items approved (owner, 2026-11-21): the report says which item each change was for.
  const last = readback.confirmed.at(-1);
  if (last && config.settings.readback.enabled) {
    const items = approvedItems(config, last.readback);
    const readOnly = config.rules.lists["readback.read_only"];
    // Found live, 2026-11-22: read-only PowerShell commands counted as changes, so the note fired on turns that changed nothing.
    const ps = config.rules.lists["readback.read_only_powershell"];
    const changed = fresh.some(
      (a) =>
        a.ok === true &&
        (a.at ?? "") >= last.at &&
        ownProjectChange(project, a) &&
        changesFiles(String(a.tool ?? ""), { command: a.input ?? "" }, readOnly, ps),
    );
    if (items > 1 && changed && !pattern(config, "readback.names_item").test(reply)) {
      said.push(`Sieve: the agent changed files under ${items} approved items without saying which item each change was for. Say it in your next reply.`);
    }
  }

  if (!waitsForOwner(config, reply)) {
    const promised = loadBucket(root, "commitments_tasks").filter(
      // Whose task it is (who), not who said it; items filed before who existed fall back to who said it.
      (i) => i.status === "outstanding" && (i.who ?? i.source.role) === "agent" && i.source.session === session && i.source.at > seen.lastAt,
    );
    if (promised.length) {
      said.push(`Sieve: the agent stopped with work it said it would do still outstanding:\n${list(promised.map((i) => `${i.text} [${i.id}]`))}`);
    }
  }

  save(join(folder, "stopcheck.json"), { actions: all.length, lastAt: now });
  return said.join("\n\n");
}

function fileProblem(root: string, session: string, now: string, text: string): void {
  const path = join(root, "buckets", "problems_corrections.json");
  const items = loadBucket(root, "problems_corrections");
  const id = `p-${createHash("sha1").update(`${text}\n${session}\n${now}`).digest("hex").slice(0, 8)}`;
  const item: BucketItem = { id, text, status: "", source: { session, role: "sieve", at: now }, history: [{ at: now, status: "", session }] };
  save(path, { items: [...items, item] });
}
