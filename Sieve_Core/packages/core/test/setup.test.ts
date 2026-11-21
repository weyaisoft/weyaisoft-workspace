// `sieve setup` fills systems.json: it finds what it can on this machine and the others named, then lists the
// questions left for the owner, each one skippable; model and effort for each role are chosen with the owner
// (owner, 2026-11-21). It records where keys are kept, never their values.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { answer, detect, openQuestions, skip, type Probe } from "../src/setup.js";
import { loadConfig } from "../src/config.js";

const KEY = "cpa-test-0000000000000000000000000000";
let project: string;
let home: string;
let env: NodeJS.ProcessEnv;
let calls: { command: string; args: string[] }[];

const WINDOWS = ["hostname=DEVBOX", "os=Microsoft Windows 11 Pro 10.0.26300", "cpu=AMD Ryzen 9 7950X 16-Core Processor", "cores=32", "ram_kb=67108864", "gpu=NVIDIA-SMI has failed because you do not have sufficient permissions.", "gpu=NVIDIA GeForce RTX 4090, 24564", "user=dev", "shell=powershell"].join("\n");
const UBUNTU = ["hostname=linuxbox", "os=Ubuntu 24.04.1 LTS 6.8.0-49-generic", "cpu=Intel(R) Core(TM) i9-14900K", "cores=32", "ram_kb=131072000", "gpu=NVIDIA GeForce RTX 5090, 32607", "gpu=NVIDIA GeForce RTX 3090, 24576", "user=me", "shell=bash", "ssh=Host windows-host", "ssh=    HostName 100.64.0.69", "ssh=    User dev", "proxy=18317:401"].join("\n");

function probe(overrides: Partial<Probe> = {}): Probe {
  return {
    home,
    platform: "win32",
    run(command, args) {
      calls.push({ command, args });
      if (command === "powershell") return WINDOWS;
      if (command === "ssh" && args.includes("linux-host") && !args.some((a) => a.startsWith("powershell"))) return UBUNTU;
      return null;
    },
    async get(url, headers) {
      if (url !== "http://127.0.0.1:8317/v1/models") return null;
      if (headers["X-Api-Key"] !== KEY) return { status: 401, body: { error: "Missing API key" } };
      const ids = [["claude-haiku-5-5", "anthropic"], ["claude-sonnet-5-5", "anthropic"], ["claude-opus-5-5", "anthropic"], ["gpt-6-luna", "openai"], ["gpt-image-2", "openai"]];
      return { status: 200, body: { data: ids.map(([id, owned_by]) => ({ id, owned_by })) } };
    },
    ...overrides,
  };
}

const repoFile = () => join(project, ".sieve", "config", "systems.json");
const saved = () => JSON.parse(readFileSync(repoFile(), "utf8"));

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-setup-"));
  home = join(project, "home-dir");
  env = { SIEVE_HOME: join(project, "sieve-home") };
  calls = [];
  mkdirSync(join(home, ".claude"), { recursive: true });
  mkdirSync(join(home, ".ssh"), { recursive: true });
  writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:8317", ANTHROPIC_CUSTOM_HEADERS: `X-Api-Key: ${KEY}` } }));
  writeFileSync(join(home, ".ssh", "config"), "Host linux-host\n    HostName 100.64.0.26\n    User me\nHost linux-lan\n    HostName 192.0.2.213\n");
  writeFileSync(join(project, ".env"), `GITHUB_TOKEN=${KEY}\n# note\nOTHER_SECRET=x\n`);
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("sieve setup finds what it can", () => {
  it("describes this machine: OS, CPU, memory and GPUs", async () => {
    await detect(project, env, probe());
    const machine = saved().machines.devbox;
    expect(machine).toMatchObject({ hostname: "DEVBOX", os: "Microsoft Windows 11 Pro 10.0.26300", cpu: "AMD Ryzen 9 7950X 16-Core Processor", cores: 32, ram_gb: 64, shell: "powershell" });
    expect(machine.gpus).toEqual([{ name: "NVIDIA GeForce RTX 4090", vram_gb: 24 }]);
  });

  it("never records a GPU tool's error message as a GPU", async () => {
    await detect(project, env, probe());
    expect(saved().machines.devbox.gpus.map((g: { name: string }) => g.name)).toEqual(["NVIDIA GeForce RTX 4090"]);
  });

  it("describes the other machines named, over SSH, and how each reaches the other", async () => {
    await detect(project, env, probe(), { remotes: ["linux-host"] });
    const s = saved();
    expect(s.machines["linux-host"]).toMatchObject({ hostname: "linuxbox", ram_gb: 125, gpus: [{ name: "NVIDIA GeForce RTX 5090", vram_gb: 32 }, { name: "NVIDIA GeForce RTX 3090", vram_gb: 24 }] });
    expect(s.connections["devbox->linux-host"]).toMatchObject({ from: "devbox", ssh: "linux-host", address: "100.64.0.26", network: "tailscale" });
    expect(s.connections["devbox->linux-lan"]).toMatchObject({ network: "lan" });
    expect(s.connections["linux-host->windows-host"]).toMatchObject({ from: "linux-host", address: "100.64.0.69", network: "tailscale" });
    expect(s.proxies["linux-host"]).toMatchObject({ machine: "linux-host", url: "http://127.0.0.1:18317", key: null });
  });

  it("says a machine it couldn't reach, without failing", async () => {
    const result = await detect(project, env, probe(), { remotes: ["nowhere"] });
    expect(result.notes.join("\n")).toContain("nowhere: not reachable over SSH");
    expect(saved().machines.nowhere).toBeUndefined();
  });

  it("finds the local cliproxy and its models, reading the key in memory and storing only where it is kept", async () => {
    await detect(project, env, probe());
    const text = readFileSync(repoFile(), "utf8");
    expect(text).not.toContain(KEY);
    const s = saved();
    expect(s.proxies.devbox).toMatchObject({ machine: "devbox", url: "http://127.0.0.1:8317", key: "devbox-claude-proxy-header" });
    expect(s.keys["devbox-claude-proxy-header"]).toMatchObject({ machine: "devbox", file: "~/.claude/settings.json", field: "env.ANTHROPIC_CUSTOM_HEADERS#X-Api-Key", read_with: "json-header" });
    expect(Object.keys(s.providers.anthropic.models)).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"]);
    expect(s.providers.openai.models["gpt-6-luna"]).toEqual({});
  });

  it("records the names of the project's .env variables, never their values", async () => {
    await detect(project, env, probe());
    const s = saved();
    expect(s.keys["devbox-env-GITHUB_TOKEN"]).toMatchObject({ file: join(project, ".env"), field: "GITHUB_TOKEN", read_with: "dotenv" });
    expect(s.keys["devbox-env-OTHER_SECRET"]).toBeTruthy();
    expect(readFileSync(repoFile(), "utf8")).not.toContain(KEY);
  });

  it("runs every command it starts on Windows through the hidden runner, never a shell string", async () => {
    await detect(project, env, probe(), { remotes: ["linux-host"] });
    expect(calls.map((c) => c.command)).toEqual(["powershell", "ssh"]);
    expect(calls[1]!.args.slice(0, 4)).toEqual(["-o", "BatchMode=yes", "-o", "ConnectTimeout=8"]);
    const script = Buffer.from(calls[0]!.args.at(-1)!, "base64").toString("utf16le");
    expect(script).toContain("'HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*'");
    expect(script).toContain('"$HOME\\.ssh\\config"');
  });

  it("keeps the owner's answers when it runs again", async () => {
    await detect(project, env, probe());
    await answer(project, env, "roles.judge.model", "claude-haiku-5-5");
    await skip(project, env, "subscriptions");
    await detect(project, env, probe());
    expect(saved().roles.judge.model).toBe("claude-haiku-5-5");
    expect(saved().skipped).toContain("subscriptions");
  });
});

describe("sieve setup asks the rest, one question at a time, each skippable", () => {
  it("asks which machines to describe, which subscriptions are behind the cliproxy, and each role's model", async () => {
    await detect(project, env, probe());
    const paths = openQuestions(loadConfig(project, env)).map((q) => q.path);
    expect(paths).toContain("remotes");
    expect(paths).toContain("subscriptions");
    for (const role of ["default", "judge", "batch", "summarise"]) expect(paths).toContain(`roles.${role}.model`);
  });

  it("suggests a model the cliproxy offers, with an effort and a reason, and lists only text models", async () => {
    await detect(project, env, probe());
    const judge = openQuestions(loadConfig(project, env)).find((q) => q.path === "roles.judge.model")!;
    expect(judge.suggestion).toBe("claude-sonnet-5-5");
    expect(judge.why).toContain("fast");
    expect(judge.options).toContain("gpt-6-luna");
    expect(judge.options).not.toContain("gpt-image-2");
  });

  it("after a model is chosen, asks its effort from the levels it offers, then its fallbacks", async () => {
    await detect(project, env, probe());
    await answer(project, env, "roles.batch.model", "claude-sonnet-5-5");
    let questions = openQuestions(loadConfig(project, env));
    const effort = questions.find((q) => q.path === "roles.batch.effort")!;
    expect(effort.options).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(effort.suggestion).toBe("medium");
    await answer(project, env, "roles.batch.effort", "medium");
    questions = openQuestions(loadConfig(project, env));
    const fallbacks = questions.find((q) => q.path === "roles.batch.fallbacks")!;
    expect(fallbacks.suggestion).toBe('[{"model":"claude-opus-5-5","effort":"medium"}]');
  });

  it("refuses an answer that sieve check would fail, and writes nothing", async () => {
    await detect(project, env, probe());
    const before = readFileSync(repoFile(), "utf8");
    const result = await answer(project, env, "roles.judge.model", "claude-nope");
    expect(result.problems.join("\n")).toContain('model "claude-nope" is not one the cliproxy offers');
    expect(readFileSync(repoFile(), "utf8")).toBe(before);
  });

  it("takes a JSON answer as JSON and anything else as text", async () => {
    await detect(project, env, probe());
    await answer(project, env, "subscriptions", '{"claude":{"provider":"anthropic","plan":"Max"}}');
    await answer(project, env, "machines.devbox.purpose", "development");
    expect(saved().subscriptions.claude.plan).toBe("Max");
    expect(saved().machines.devbox.purpose).toBe("development");
  });

  it("drops a skipped question, and everything under a skipped path", async () => {
    await detect(project, env, probe());
    await skip(project, env, "roles.batch");
    const paths = openQuestions(loadConfig(project, env)).map((q) => q.path);
    expect(paths.some((p) => p.startsWith("roles.batch"))).toBe(false);
    expect(paths).toContain("roles.judge.model");
  });

  it("asks to confirm the effort levels it assumed for a family of models", async () => {
    await detect(project, env, probe());
    const confirm = openQuestions(loadConfig(project, env)).find((q) => q.path === "known_efforts.claude-5.confirmed")!;
    expect(confirm.question).toContain("low, medium, high, xhigh, max");
    await answer(project, env, "known_efforts.claude-5.confirmed", "true");
    expect(openQuestions(loadConfig(project, env)).map((q) => q.path)).not.toContain("known_efforts.claude-5.confirmed");
  });

  it("writes into this repository's layer only", async () => {
    await detect(project, env, probe());
    expect(existsSync(repoFile())).toBe(true);
    expect(existsSync(join(project, "sieve-home", "config", "systems.json"))).toBe(false);
  });
});

describe("sieve setup asks the cliproxy itself what each model can do", () => {
  // The cliproxy names a model's valid effort levels when given one it doesn't know, without calling the provider.
  const post =
    (levels: Record<string, string[]>, broken: string[] = []): Probe["post"] =>
    async (_url, _headers, body) => {
      const b = body as { model: string; reasoning_effort?: string };
      if (b.reasoning_effort === "sieve-probe") {
        const known = levels[b.model];
        return known
          ? { status: 400, body: { error: { message: `level "sieve-probe" not supported, valid levels: ${known.join(", ")}` } } }
          : { status: 200, body: { choices: [{ message: { content: "x" } }] } };
      }
      if (broken.includes(b.model)) return { status: 503, body: { error: { message: "auth_unavailable: no auth available" } } };
      return { status: 200, body: { choices: [{ message: { content: "x" } }] } };
    };

  it("records each model's effort levels as the cliproxy states them", async () => {
    await detect(project, env, probe({ post: post({ "claude-haiku-5-5": ["low", "medium", "high", "xhigh", "max"], "gpt-6-luna": ["low", "medium", "high"] }) }));
    const models = saved().providers;
    expect(models.anthropic.models["claude-haiku-5-5"]).toMatchObject({ efforts: ["low", "medium", "high", "xhigh", "max"], efforts_from: "cliproxy" });
    expect(models.openai.models["gpt-6-luna"].efforts).toEqual(["low", "medium", "high"]);
    expect(models.anthropic.models["claude-opus-5-5"].efforts).toBeUndefined();
  });

  it("doesn't ask to confirm effort levels the cliproxy has stated for every model of a family", async () => {
    const all = ["low", "medium", "high", "xhigh", "max"];
    await detect(project, env, probe({ post: post({ "claude-haiku-5-5": all, "claude-sonnet-5-5": all, "claude-opus-5-5": all, "gpt-6-luna": all }) }));
    const paths = openQuestions(loadConfig(project, env)).map((q) => q.path);
    expect(paths.filter((p) => p.startsWith("known_efforts"))).toEqual([]);
  });

  it("marks a model it suggests as unavailable when the cliproxy can't run it, and stops offering it", async () => {
    await detect(project, env, probe({ post: post({}, ["claude-sonnet-5-5"]) }));
    expect(saved().providers.anthropic.models["claude-sonnet-5-5"].unavailable).toContain("auth_unavailable");
    const judge = openQuestions(loadConfig(project, env)).find((q) => q.path === "roles.judge.model")!;
    expect(judge.options).not.toContain("claude-sonnet-5-5");
    expect(judge.suggestion).not.toBe("claude-sonnet-5-5");
    const refused = answer(project, env, "roles.judge.model", "claude-sonnet-5-5");
    expect(refused.problems.join("\n")).toContain("the cliproxy can't run it");
  });
});
