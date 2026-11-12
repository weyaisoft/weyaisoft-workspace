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

/** A stand-in for the real fetch that answers from a script of [url, status, location] hops and records each call. */
function scripted(hops: Record<string, [number, string | null]>) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const inner = vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push({ url, init });
    const [status, location] = hops[url] ?? [200, null];
    return new Response(status === 200 ? "final" : null, { status, headers: location === null ? {} : { location } });
  });
  return { calls, inner, guarded: guardFetch(inner as unknown as typeof fetch) };
}

describe("redirects", () => {
  it("refuses a redirect to a non-loopback host, naming it, and sends nothing to it", async () => {
    const { calls, guarded } = scripted({ "http://127.0.0.1:1/a": [302, "https://public.example.net/landing"] });
    const failure = await guarded("http://127.0.0.1:1/a").then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(FetchGuardError);
    expect((failure as FetchGuardError).host).toBe("public.example.net");
    expect(calls.map((call) => call.url)).toEqual(["http://127.0.0.1:1/a"]);
  });

  it("follows loopback-to-loopback redirects, relative and absolute, and returns the final response", async () => {
    const { calls, guarded } = scripted({
      "http://127.0.0.1:1/a": [302, "/b"],
      "http://127.0.0.1:1/b": [301, "http://localhost:2/c"],
    });
    const response = await guarded("http://127.0.0.1:1/a");
    expect(await response.text()).toBe("final");
    expect(calls.map((call) => call.url)).toEqual(["http://127.0.0.1:1/a", "http://127.0.0.1:1/b", "http://localhost:2/c"]);
    expect(calls.every((call) => call.init?.redirect === "manual")).toBe(true);
  });

  it("returns the 3xx untouched for redirect: manual, even to a public host", async () => {
    const { calls, guarded } = scripted({ "http://127.0.0.1:1/a": [302, "https://public.example.net/"] });
    const response = await guarded("http://127.0.0.1:1/a", { redirect: "manual" });
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://public.example.net/");
    expect(calls).toHaveLength(1);
  });

  it("rejects a redirect for redirect: error, as fetch does", async () => {
    const { guarded } = scripted({ "http://127.0.0.1:1/a": [302, "http://127.0.0.1:1/b"] });
    await expect(guarded("http://127.0.0.1:1/a", { redirect: "error" })).rejects.toBeInstanceOf(TypeError);
  });

  it("sends a 303 after a POST as a GET with no body", async () => {
    const { calls, guarded } = scripted({ "http://127.0.0.1:1/a": [303, "/b"] });
    await guarded("http://127.0.0.1:1/a", { method: "POST", body: "payload" });
    expect(calls[0]!.init).toMatchObject({ method: "POST", body: "payload" });
    expect(calls[1]!.url).toBe("http://127.0.0.1:1/b");
    expect(calls[1]!.init!.method).toBe("GET");
    expect(calls[1]!.init!.body).toBeUndefined();
  });

  it("keeps the method and body on a 307, and rejects a 307 whose body was a stream", async () => {
    const kept = scripted({ "http://127.0.0.1:1/a": [307, "/b"] });
    await kept.guarded("http://127.0.0.1:1/a", { method: "POST", body: "payload" });
    expect(kept.calls[1]!.init).toMatchObject({ method: "POST", body: "payload" });

    const stream = scripted({ "http://127.0.0.1:1/a": [307, "/b"] });
    const body = new ReadableStream({ start: (controller) => controller.close() });
    await expect(
      stream.guarded("http://127.0.0.1:1/a", { method: "POST", body, duplex: "half" } as RequestInit),
    ).rejects.toBeInstanceOf(TypeError);
    expect(stream.calls).toHaveLength(1);
  });

  it.each([301, 302])("sends a POST followed through a %i as a GET with no body", async (status) => {
    const { calls, guarded } = scripted({ "http://127.0.0.1:1/a": [status, "/b"] });
    await guarded("http://127.0.0.1:1/a", { method: "POST", body: "payload" });
    expect(calls[0]!.init).toMatchObject({ method: "POST", body: "payload" });
    expect(calls[1]!.url).toBe("http://127.0.0.1:1/b");
    expect(calls[1]!.init!.method).toBe("GET");
    expect(calls[1]!.init!.body).toBeUndefined();
  });

  it("keeps the method and body on a 308", async () => {
    const { calls, guarded } = scripted({ "http://127.0.0.1:1/a": [308, "/b"] });
    await guarded("http://127.0.0.1:1/a", { method: "PUT", body: "payload" });
    expect(calls[1]!.url).toBe("http://127.0.0.1:1/b");
    expect(calls[1]!.init).toMatchObject({ method: "PUT", body: "payload" });
  });

  it("passes the caller's headers on to later hops, from init and from a Request", async () => {
    const fromInit = scripted({ "http://127.0.0.1:1/a": [302, "/b"] });
    await fromInit.guarded("http://127.0.0.1:1/a", { headers: { "x-test": "from-init" } });
    expect(new Headers(fromInit.calls[1]!.init!.headers).get("x-test")).toBe("from-init");

    const fromRequest = scripted({ "http://127.0.0.1:1/a": [302, "/b"] });
    await fromRequest.guarded(new Request("http://127.0.0.1:1/a", { headers: { "x-test": "from-request" } }));
    expect(new Headers(fromRequest.calls[1]!.init!.headers).get("x-test")).toBe("from-request");
  });

  it("passes the caller's signal on to later hops, from init and from a Request, so aborting it reaches them", async () => {
    const fromInit = scripted({ "http://127.0.0.1:1/a": [302, "/b"] });
    const controller = new AbortController();
    await fromInit.guarded("http://127.0.0.1:1/a", { signal: controller.signal });
    const laterSignal = fromInit.calls[1]!.init!.signal as AbortSignal;
    expect(laterSignal.aborted).toBe(false);
    controller.abort();
    expect(laterSignal.aborted).toBe(true);

    const fromRequest = scripted({ "http://127.0.0.1:1/a": [302, "/b"] });
    const other = new AbortController();
    await fromRequest.guarded(new Request("http://127.0.0.1:1/a", { signal: other.signal }));
    const requestSignal = fromRequest.calls[1]!.init!.signal as AbortSignal;
    expect(requestSignal.aborted).toBe(false);
    other.abort();
    expect(requestSignal.aborted).toBe(true);
  });

  it("honours a redirect mode set on a Request rather than in init", async () => {
    const manual = scripted({ "http://127.0.0.1:1/a": [302, "/b"] });
    const response = await manual.guarded(new Request("http://127.0.0.1:1/a", { redirect: "manual" }));
    expect(response.status).toBe(302);
    expect(manual.calls).toHaveLength(1);

    const error = scripted({ "http://127.0.0.1:1/a": [302, "/b"] });
    await expect(error.guarded(new Request("http://127.0.0.1:1/a", { redirect: "error" }))).rejects.toBeInstanceOf(TypeError);
    expect(error.calls).toHaveLength(1);
  });

  it("refuses a chain of two hops at the second, when the second is public", async () => {
    const { calls, guarded } = scripted({
      "http://127.0.0.1:1/a": [302, "http://127.0.0.1:1/b"],
      "http://127.0.0.1:1/b": [302, "https://public.example.net/"],
    });
    await expect(guarded("http://127.0.0.1:1/a")).rejects.toMatchObject({ host: "public.example.net" });
    expect(calls.map((call) => call.url)).toEqual(["http://127.0.0.1:1/a", "http://127.0.0.1:1/b"]);
  });

  it("stops after 20 redirects", async () => {
    const { calls, guarded } = scripted({ "http://127.0.0.1:1/a": [302, "http://127.0.0.1:1/a"] });
    await expect(guarded("http://127.0.0.1:1/a")).rejects.toThrow("too many redirects");
    expect(calls).toHaveLength(21);
  });

  it("refuses the fake GitHub's own redirect to a public redirect_uri, through the installed guard", async () => {
    const github = createFakeGithub();
    const { loginBase } = await github.start();
    try {
      const params = new URLSearchParams({
        client_id: github.clientId,
        redirect_uri: "https://app.example.com/auth/callback",
        state: "s",
        code_challenge: "c",
        code_challenge_method: "S256",
      });
      await expect(fetch(`${loginBase}/login/oauth/authorize?${params}`)).rejects.toMatchObject({ host: "app.example.com" });
      expect((await fetch(`${loginBase}/login/oauth/authorize?${params}`, { redirect: "manual" })).status).toBe(302);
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
    expect(inner).toHaveBeenCalledWith("http://localhost:1234/x", { method: "POST", redirect: "manual" });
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
