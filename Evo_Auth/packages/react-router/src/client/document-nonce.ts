// SPDX-License-Identifier: MIT
// documentNonce: the nonce for <Links nonce> in the browser. On the server, <ServerRouter nonce> hands React Router the
// request's nonce and <Links> puts it on every <link> and the development server's critical-CSS tag. In the browser,
// <HydratedRouter> hands it nothing, so the hydrating <Links> renders nonce={undefined} where the server rendered the
// nonce, and React reports a hydration mismatch (React Router issue 15603). React compares a nonce through the element's
// nonce property, not its attribute, because the browser empties the attribute once the element is in a page served with
// a Content-Security-Policy (the HTML standard's nonce hiding). This reads the property the same way, from the scripts
// React Router rendered with the nonce, so the browser's <Links> renders what the server did. Nothing is written
// anywhere: the value stays in the elements the server sent, out of reach of markup and selectors.
//
// The value is kept per document: once the page has hydrated, <Scripts> renders nothing and its scripts leave the page,
// and the links of a later navigation still get the same nonce.

const kept = new WeakMap<Document, string>();

/** The nonce this document's scripts carry, for `<Links nonce>`; undefined on the server, where `<Links>` takes it from `<ServerRouter nonce>`. */
export function documentNonce(): string | undefined {
  if (typeof document === "undefined") return undefined;
  const known = kept.get(document);
  if (known !== undefined) return known;
  for (const script of document.querySelectorAll<HTMLScriptElement>("script[nonce]")) {
    const nonce = script.nonce;
    if (typeof nonce === "string" && nonce !== "") {
      kept.set(document, nonce);
      return nonce;
    }
  }
  return undefined;
}
