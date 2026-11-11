// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0003 TST-0030
// TST-0030, the fetch guard: it is on for every core test (the setup file in vitest.config.ts), throws for a
// non-loopback host given as a string, a URL or a Request, and lets a loopback call through.

import { afterEach, describe, expect, it, vi } from "vitest";

import { FetchGuardError, createFakeGithub, guardFetch, installFetchGuard, isLoopbackHost } from "./index.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the installed guard", () => {
  it("is on for this test file without any call from the test", async () => {
    await expect(fetch("https://example.com/")).rejects.toBeInstanceOf(FetchGuardError);
  });

  it("refuses a non-loopback host given as a string, a URL or a Request, and names the host", async () => {
    const inputs: [string, Parameters<typeof fetch>[0]][] = [
      ["a string", "https://provider.example.net/path?q=1"],
      ["a URL", new URL("https://provider.example.net/path")],
      ["a Request", new Request("https://provider.example.net/path", { method: "POST", body: "x" })],
    ];
    for (const [label, input] of inputs) {
      const failure = await fetch(input).then(
        () => null,
        (error: unknown) => error,
      );
      expect(failure, label).toBeInstanceOf(FetchGuardError);
      expect((failure as FetchGuardError).message, label).toContain("provider.example.net");
      expect((failure as FetchGuardError).host, label).toBe("provider.example.net");
    }
  });

  it("refuses a non-loopback IP, an address near loopback and an argument that is not an absolute URL", async () => {
    for (const input of ["http://10.0.0.1/", "http://128.0.0.1/", "http://[::2]/", "http://localhost.example.com/", "/relative", "not a url"]) {
      await expect(fetch(input), input).rejects.toBeInstanceOf(FetchGuardError);
    }
  });

  it("lets loopback calls through to the real fetch", async () => {
    const github = createFakeGithub();
    const { apiBase } = await github.start();
    try {
      expect((await fetch(`${apiBase}/user`)).status).toBe(401);
      expect((await fetch(new URL(`${apiBase}/user`))).status).toBe(401);
      expect((await fetch(new Request(`${apiBase}/user`))).status).toBe(401);
    } finally {
      await github.stop();
    }
  });
});

describe("guardFetch and installFetchGuard", () => {
  it("calls the wrapped fetch only for loopback hosts, with the arguments unchanged", async () => {
    const inner = vi.fn(async () => new Response("ok"));
    const guarded = guardFetch(inner as unknown as typeof fetch);
    const init = { method: "POST" };
    await guarded("http://localhost:1234/x", init);
    expect(inner).toHaveBeenCalledWith("http://localhost:1234/x", init);
    await expect(guarded("https://example.org/")).rejects.toBeInstanceOf(FetchGuardError);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it("installs once: a second call does not wrap the guard again", () => {
    const before = globalThis.fetch;
    installFetchGuard();
    expect(globalThis.fetch).toBe(before);
  });

  it("knows the loopback ranges", () => {
    for (const host of ["localhost", "127.0.0.1", "127.255.255.254", "[::1]"]) expect(isLoopbackHost(host), host).toBe(true);
    for (const host of ["example.com", "126.0.0.1", "127.0.0.256", "[::2]", "0.0.0.0", "127.0.0.1.example.com"]) {
      expect(isLoopbackHost(host), host).toBe(false);
    }
  });
});
