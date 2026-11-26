// run.mjs <task id>: runs one task's scripted turns as one Claude Code session in this fresh container, each turn a
// headless `claude -p` (the first starts the session, the rest resume it), and collects the evidence in /out.
import { spawnSync } from "node:child_process";
import { closeSync, cpSync, existsSync, openSync, readFileSync, writeFileSync } from "node:fs";

const task = process.argv[2];
const tasks = JSON.parse(readFileSync("/e3/tasks.json", "utf8"));
const model = process.env.E3_MODEL || "claude-sonnet-5-5";
const turns = tasks[task].turns;
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: "/work", encoding: "utf8", windowsHide: true, ...opts });

cpSync("/work/.claude/settings.json", "/out/claude-settings.json");
cpSync("/work/.sieve/config/settings.json", "/out/sieve-settings.json");
cpSync("/work/CLAUDE.md", "/out/CLAUDE.md");

let sid = "";
const log = [];
turns.forEach((prompt, i) => {
  const args = ["-p", prompt, "--output-format", "stream-json", "--verbose", "--permission-mode", "bypassPermissions", "--model", model];
  if (sid) args.push("--resume", sid);
  const out = openSync(`/out/turn-${i}.jsonl`, "w");
  const err = openSync(`/out/turn-${i}.err`, "w");
  const t0 = Date.now();
  const r = spawnSync("claude", args, { cwd: "/work", stdio: ["ignore", out, err], windowsHide: true, timeout: 40 * 60 * 1000 });
  const ms = Date.now() - t0;
  closeSync(out);
  closeSync(err);
  let got = "";
  for (const line of readFileSync(`/out/turn-${i}.jsonl`, "utf8").split("\n")) {
    try {
      const e = JSON.parse(line);
      if (e.session_id) { got = e.session_id; break; }
    } catch {}
  }
  if (!sid) sid = got;
  log.push({ turn: i, prompt, exit: r.status, signal: r.signal, ms, session: got });
  writeFileSync("/out/turns.json", JSON.stringify(log, null, 1));
});

writeFileSync("/out/git-log.txt", run("git", ["log", "--format=%H %s", "init..HEAD"]).stdout ?? "");
writeFileSync("/out/git-status.txt", run("git", ["status", "--porcelain"]).stdout ?? "");
writeFileSync("/out/git-diff.txt", run("git", ["diff", "init", "--", ".", ":(exclude).sieve", ":(exclude).claude"]).stdout ?? "");
// The work tree with its git history (no node_modules), for scoring outside.
run("tar", ["czf", "/out/repo.tgz", "--exclude=node_modules", "--exclude=.sieve/state", "."]);
if (existsSync("/work/.sieve/state")) cpSync("/work/.sieve/state", "/out/state", { recursive: true });
const home = process.env.HOME || "/home/node";
if (existsSync(`${home}/.claude/projects`)) cpSync(`${home}/.claude/projects`, "/out/projects", { recursive: true });
writeFileSync("/out/subscriptions.txt", run("node", ["node_modules/sieve-core-cli/dist/sieve.js", "subscriptions"]).stdout ?? "");
