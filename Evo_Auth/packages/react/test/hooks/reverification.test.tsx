// TST-0192, the hook's half: useReverification (ARC-0121) calls the app's action once when it passes; on the Node helper's
// refusal or the Convex helper's error it asks the confirm-identity dialog's host to open with the app's text and, once
// the person confirmed, calls the action one more time, returning that second result as it is. The host settles only
// once the held token carries the new confirmation time (the answered token, or a refresh: review 16 section 17 point
// 7), so the hook refreshes nothing itself. With no host mounted, or a dialog closed without a confirmation, the first
// refusal comes back unchanged. The host itself is tested with the screens (test/components/reverificationHost).

import { type ReactNode, act, createElement } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useReverification } from "../../src/index.js";
import { type ReverificationHost, type ReverificationRequest, ReverificationHostContext } from "../../src/hooks/useReverification.js";
import { AuthContext } from "../../src/provider/index.js";
import { makeContext } from "./harness.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REFUSED = Object.freeze({ ok: false, error: "reverification_required", maxAgeSeconds: 300 });
const MARKUP_TITLE = "<b>Delete</b> the <script>workspace</script>";

const roots: Root[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
});

/** Mounts the hook under a signed-in context and, unless null, a host that records each request and answers `confirm`. */
async function mount<Result>(
  fn: () => Promise<Result>,
  options: Parameters<typeof useReverification>[1],
  confirm: boolean | null,
): Promise<{ wrapped: () => Promise<Result>; requests: ReverificationRequest[]; tokenCalls: unknown[] }> {
  const context = makeContext();
  const requests: ReverificationRequest[] = [];
  const host: ReverificationHost = async (request) => {
    requests.push(request);
    return confirm === true;
  };
  let wrapped: (() => Promise<Result>) | undefined;
  let failure: unknown;
  function Probe(): ReactNode {
    try {
      wrapped = useReverification(fn, options);
    } catch (error) {
      failure = error;
    }
    return null;
  }
  const tree = confirm === null ? createElement(Probe) : createElement(ReverificationHostContext.Provider, { value: host }, createElement(Probe));
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  await act(async () => root.render(createElement(AuthContext.Provider, { value: context.value }, tree)));
  if (failure !== undefined) throw failure;
  if (wrapped === undefined) throw new Error("test: the hook did not run");
  return { wrapped, requests, tokenCalls: context.tokenCalls };
}

class FakeConvexError extends Error {
  constructor(readonly data: unknown) {
    super("ConvexError");
  }
}

describe("TST-0192: useReverification", () => {
  it("calls the action once when it passes, opening nothing and refreshing nothing", async () => {
    const fn = vi.fn(async () => ({ ok: true, value: 42 }));
    const { wrapped, requests, tokenCalls } = await mount(fn, {}, true);
    expect(await wrapped()).toEqual({ ok: true, value: 42 });
    expect([fn.mock.calls.length, requests.length, tokenCalls.length]).toEqual([1, 0, 0]);
  });

  it("on the refusal opens the dialog with the app's text and calls the action once more, leaving the token to the host", async () => {
    const fn = vi.fn<() => Promise<unknown>>().mockResolvedValueOnce(REFUSED).mockResolvedValueOnce({ ok: true, value: "done" });
    const { wrapped, requests, tokenCalls } = await mount(fn, { title: MARKUP_TITLE, description: "Needed for this." }, true);
    expect(await wrapped()).toEqual({ ok: true, value: "done" });
    expect(fn).toHaveBeenCalledTimes(2);
    // The title reaches the dialog exactly as the app wrote it, markup included, for the dialog to show as text.
    expect(requests).toEqual([{ title: MARKUP_TITLE, description: "Needed for this." }]);
    expect(tokenCalls).toEqual([]);
  });

  it("returns a second refusal as it is, calling the action no third time", async () => {
    const fn = vi.fn(async () => REFUSED);
    const { wrapped, requests } = await mount(fn, undefined, true);
    expect(await wrapped()).toBe(REFUSED);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(requests).toEqual([{}]);
  });

  it("treats the Convex helper's error alike, and rethrows the second throw as it is", async () => {
    const first = new FakeConvexError({ code: "reverification_required", maxAgeSeconds: 300 });
    const second = new FakeConvexError({ code: "reverification_required", maxAgeSeconds: 300 });
    const fn = vi.fn<() => Promise<unknown>>().mockRejectedValueOnce(first).mockRejectedValueOnce(second);
    const { wrapped, requests } = await mount(fn, { title: "Confirm" }, true);
    await expect(wrapped()).rejects.toBe(second);
    expect([fn.mock.calls.length, requests.length]).toEqual([2, 1]);
  });

  it("passes any other answer or error straight through, with no dialog", async () => {
    const other = new FakeConvexError({ code: "forbidden" });
    const fn = vi.fn<() => Promise<unknown>>().mockResolvedValueOnce({ ok: false, error: "not_found" }).mockRejectedValueOnce(other);
    const { wrapped, requests } = await mount(fn, {}, true);
    expect(await wrapped()).toEqual({ ok: false, error: "not_found" });
    await expect(wrapped()).rejects.toBe(other);
    expect(requests).toEqual([]);
  });

  it("returns the first refusal when the dialog closes without a confirmation, or when no host is mounted", async () => {
    for (const confirm of [false, null]) {
      const fn = vi.fn(async () => REFUSED);
      const { wrapped, tokenCalls } = await mount(fn, {}, confirm);
      expect(await wrapped()).toBe(REFUSED);
      expect([fn.mock.calls.length, tokenCalls.length]).toEqual([1, 0]);
    }
  });

  it("refuses a title or description that is not a string, by name", async () => {
    await expect(mount(async () => null, { title: 42 as never }, true)).rejects.toThrow("useReverification: options.title must be a string or left out");
  });
});
