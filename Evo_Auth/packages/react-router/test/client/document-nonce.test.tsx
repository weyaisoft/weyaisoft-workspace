// SPDX-License-Identifier: MIT
// documentNonce (React Router issue 15603): a <link rel="stylesheet"> server-rendered with the request's nonce, its
// attribute emptied as the browser's nonce hiding leaves it (the value only in the element's nonce property), hydrated
// by the real react-dom. Rendered with nonce={undefined}, as React Router's <Links> renders it in the browser, React
// reports the mismatch; rendered with documentNonce(), read from a script the server rendered with the same nonce, it
// reports none. The tests share the page's document, and documentNonce keeps a value per document, so they run in order:
// the one with no nonce first.

import { act, createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { documentNonce } from "../../src/client.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NONCE = "bm9uY2UtZm9yLXRoZS10ZXN0";

/** What the browser leaves of a nonce once the element is in a page with a policy: an empty attribute, the value in the property. */
function hideNonce(element: Element, nonce: string): void {
  element.setAttribute("nonce", "");
  Object.defineProperty(element, "nonce", { configurable: true, value: nonce });
}

function addScript(nonce: string): HTMLScriptElement {
  const script = document.createElement("script");
  hideNonce(script, nonce);
  document.head.appendChild(script);
  return script;
}

/** Hydrates a server-rendered stylesheet link with the nonce the browser's render gives it; returns what React reported. */
async function hydrateLink(clientNonce: () => string | undefined): Promise<string[]> {
  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = renderToString(createElement("link", { rel: "stylesheet", href: "/app.css", nonce: NONCE }));
  hideNonce(container.querySelector("link")!, NONCE);
  const reports: string[] = [];
  const consoleError = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    reports.push(args.map(String).join(" "));
  });
  function Page() {
    return createElement("link", { rel: "stylesheet", href: "/app.css", nonce: clientNonce() });
  }
  const root = await act(async () => hydrateRoot(container, createElement(Page), { onRecoverableError: (error) => reports.push(String(error)) }));
  await act(async () => root.unmount());
  consoleError.mockRestore();
  container.remove();
  return reports;
}

afterEach(() => {
  for (const script of document.head.querySelectorAll("script")) script.remove();
});

describe("documentNonce", () => {
  it("is undefined when no script in the page carries a nonce", () => {
    expect(documentNonce()).toBeUndefined();
  });

  it("is needed: a link hydrated with no nonce, as <Links> renders it in the browser, is reported as a mismatch", async () => {
    addScript(NONCE);
    const reports = await hydrateLink(() => undefined);
    expect(reports.join("\n")).toMatch(/didn't match[\s\S]*nonce/);
  });

  it("gives the hydrating render the nonce the server rendered, from a script's nonce property, and React reports nothing", async () => {
    addScript(NONCE);
    const reports = await hydrateLink(documentNonce);
    expect(reports).toEqual([]);
    expect(documentNonce()).toBe(NONCE);
  });

  it("keeps the value once the scripts have left the page, as they do after hydration", () => {
    expect(document.querySelector("script[nonce]")).toBeNull();
    expect(documentNonce()).toBe(NONCE);
  });
});
