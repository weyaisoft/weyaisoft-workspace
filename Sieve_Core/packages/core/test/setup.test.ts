// `sieve setup` fills systems.json: it finds what it can on this machine and the others named, then lists the
// questions left for the owner, each one skippable; model and effort for each role are chosen with the owner
// (owner, 2026-11-21). It records where keys are kept, never their values.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { answer, detect, openQuestions, skip, type Probe } from "../src/setup.js";
import { loadConfig } from "../src/config.js";
import { checkConfig } from "../src/check.js";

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
    expect(calls[1]!.args.slice(0, 2)).toEqual(["-o", "BatchMode=yes"]);
    expect(calls[1]!.args.join(" ")).not.toContain("ConnectTimeout");
    const script = Buffer.from(calls[0]!.args.at(-1)!, "base64").toString("utf16le");
    expect(script).toContain("'HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*'");
    expect(script).toContain('"$HOME\\.ssh\\config"');
  });

  it("keeps the owner's answers when it runs again", async () => {
    await detect(project, env, probe());
    await answer(project, env, "roles.judge.model", "claude-haiku-5-5");
    await skip(project, env, "machines.devbox.purpose");
    await detect(project, env, probe());
    expect(saved().roles.judge.model).toBe("claude-haiku-5-5");
    expect(saved().skipped).toContain("machines.devbox.purpose");
  });
});

describe("sieve setup asks the rest, one question at a time, each skippable", () => {
  it("asks which machines to describe and each role's model, and never about plans or tiers (owner, 2026-11-21)", async () => {
    await detect(project, env, probe());
    const paths = openQuestions(loadConfig(project, env)).map((q) => q.path);
    expect(paths).toContain("remotes");
    expect(paths).not.toContain("subscriptions");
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
    await answer(project, env, "machines.devbox.gpus", '[{"name":"Card","vram_gb":8}]');
    await answer(project, env, "machines.devbox.purpose", "development");
    expect(saved().machines.devbox.gpus).toEqual([{ name: "Card", vram_gb: 8 }]);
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

  // No cap without proof (owner, 2026-11-21): setup's probes set no time limit of their own. The one-token answer stays:
  // it is there so a check that only asks "does this model answer?" costs next to nothing.
  it("asks the cliproxy without a time limit of its own, and with a one-token answer", async () => {
    const seen: { timeoutMs?: number; max?: unknown }[] = [];
    const inner = post({ "claude-haiku-5-5": ["low"] });
    await detect(project, env, probe({ post: async (url, headers, body, timeoutMs) => {
      seen.push({ timeoutMs, max: (body as { max_tokens?: unknown }).max_tokens });
      return inner(url, headers, body, timeoutMs);
    } }));
    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) expect(s).toEqual({ timeoutMs: Infinity, max: 1 });
    const scripts = calls.map((c) => Buffer.from(c.args.at(-1) ?? "", "base64").toString("utf16le") + c.args.join(" ")).join("\n");
    expect(scripts).not.toMatch(/TimeoutSec|curl -s -m/);
  });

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

describe("sieve setup reads the cliproxy's management interface (owner, 2026-11-21)", () => {
  // Subscription or API per model, and whether it's available; never a plan, tier or account.
  const MGMT = "not-a-real-management-key";
  const management: Record<string, unknown> = {
    "/v8/management/credentials": {
      files: [
        { name: "claude-a-me@example.com.json", label: "me@example.com", provider: "claude", status: "active", unavailable: false, disabled: false },
        { name: "claude-b.json", label: "other@example.com", provider: "claude", status: "error", unavailable: true, disabled: false },
        { name: "codex-a.json", provider: "codex", status: "active", unavailable: false, disabled: false },
      ],
    },
    "/v8/management/credentials/models?name=claude-a-me%40example.com.json": { models: [{ id: "claude-haiku-5-5" }, { id: "claude-sonnet-5-5" }] },
    "/v8/management/credentials/models?name=claude-b.json": { models: [{ id: "claude-opus-5-5" }] },
    "/v8/management/credentials/models?name=codex-a.json": { models: [{ id: "gpt-6-luna" }] },
    "/v8/management/config/api-keys": { "openai-compatibility": [{ name: "abliteration", models: [{ name: "abliterated-model" }] }] },
  };
  const withManagement = (): Probe =>
    probe({
      async get(url, headers) {
        if (url.startsWith("http://127.0.0.1:8317/v8/management")) {
          if (headers.authorization !== `Bearer ${MGMT}`) return { status: 401, body: { error: "bad key" } };
          const body = management[url.slice("http://127.0.0.1:8317".length)];
          return body ? { status: 200, body } : { status: 404, body: null };
        }
        if (url !== "http://127.0.0.1:8317/v1/models" || headers["X-Api-Key"] !== KEY) return url === "http://127.0.0.1:8317/v1/models" ? { status: 401, body: null } : null;
        const ids = [["claude-haiku-5-5", "anthropic"], ["claude-sonnet-5-5", "anthropic"], ["claude-opus-5-5", "anthropic"], ["gpt-6-luna", "openai"], ["abliterated-model", "abliteration"]];
        return { status: 200, body: { data: ids.map(([id, owned_by]) => ({ id, owned_by })) } };
      },
    });
  function managementKey(): void {
    writeFileSync(join(home, "local-access.json"), JSON.stringify({ "management-key": MGMT }));
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    writeFileSync(
      repoFile(),
      JSON.stringify({
        keys: { mgmt: { machine: "devbox", file: "~/local-access.json", field: "management-key", read_with: "json" } },
        proxies: { devbox: { machine: "devbox", url: "http://127.0.0.1:8317", key: null, management_key: "mgmt" } },
      }),
    );
  }

  it("records each model as subscription or API, and how many of its sign-ins are available", async () => {
    managementKey();
    await detect(project, env, withManagement());
    const p = saved().providers;
    expect(p.anthropic.models["claude-haiku-5-5"]).toMatchObject({ billing: "subscription", sign_ins: { available: 1, total: 1 } });
    expect(p.openai.models["gpt-6-luna"]).toMatchObject({ billing: "subscription" });
    expect(p.abliteration.models["abliterated-model"]).toMatchObject({ billing: "api", api_group: "abliteration" });
    expect(p.anthropic.models["claude-haiku-5-5"].unavailable).toBeUndefined();
  });

  it("marks a model unavailable when every sign-in that serves it is unavailable", async () => {
    managementKey();
    await detect(project, env, withManagement());
    expect(saved().providers.anthropic.models["claude-opus-5-5"].unavailable).toBe("every sign-in that serves it is unavailable (0 of 1)");
    expect(openQuestions(loadConfig(project, env)).find((q) => q.path === "roles.batch.model")!.options).not.toContain("claude-opus-5-5");
  });

  it("stores no account, sign-in name or plan, and keeps the management key where it is", async () => {
    managementKey();
    await detect(project, env, withManagement());
    const text = readFileSync(repoFile(), "utf8");
    for (const word of ["example.com", "claude-a", "codex-a.json", MGMT, "plan", "tier"]) expect(text).not.toContain(word);
    expect(saved().proxies.devbox.management_key).toBe("mgmt");
  });

  it("asks where the management key is kept when it doesn't know, and says what it would learn", async () => {
    await detect(project, env, probe());
    const q = openQuestions(loadConfig(project, env)).find((q) => q.path === "proxies.devbox.management_key")!;
    expect(q.question).toContain("management key");
    expect(q.why).toContain("subscription or API");
  });

  it("has sieve check warn when a job's model is paid per use", async () => {
    managementKey();
    await detect(project, env, withManagement());
    await answer(project, env, "roles.batch.model", "abliterated-model");
    expect(checkConfig(project, env).warnings.join("\n")).toContain('roles.batch: "abliterated-model" is paid per use (API), not a subscription');
  });

  it("records a cliproxy reached through a tunnel to another machine's, and asks it no management key", async () => {
    await detect(project, env, probe());
    const result = answer(project, env, "proxies.linux-host", '{"machine":"linux-host","url":"http://127.0.0.1:18317","key":null,"tunnel_to":"devbox"}');
    expect(result.problems).toEqual([]);
    const p = loadConfig(project, env).systems.proxies["linux-host"]!;
    expect(p.tunnel_to).toBe("devbox");
    expect(openQuestions(loadConfig(project, env)).map((q) => q.path)).not.toContain("proxies.linux-host.management_key");
    expect(answer(project, env, "proxies.linux-host.tunnel_to", "nowhere").problems.join("\n")).toContain('names a machine "nowhere"');
  });
});
