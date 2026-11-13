// SPDX-License-Identifier: MIT
// trace: REQ-0119 ARC-0065 IMP-0076
// The HTTP glue (ARC-0065): a node:http request becomes a Fetch Request and the Fetch Response is written back. It
// holds no flow logic: what to answer is core's.
//
// The Request's URL is the configured public URL's origin followed by the request's path and query exactly as sent,
// so the routes see the address the browser used, whatever host the proxy in front connected to. Only a path-form
// target (one starting with /) is taken; anything else is refused with 400 before core sees it. Headers go across as
// received, every value of a repeated header included, and the body is streamed, so core's own per-route caps decide
// how much of it is read. The Response's status, every header, each Set-Cookie line on its own, and its body go back.

import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

/** Methods whose request has no body. */
const NO_BODY_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD"]);

/** The Fetch Request for a node:http request, or null when its target is not a path. */
export function toRequest(incoming: IncomingMessage, origin: string): Request | null {
  const target = incoming.url ?? "";
  if (!target.startsWith("/")) return null;
  const method = incoming.method ?? "GET";
  const headers = new Headers();
  const raw = incoming.rawHeaders;
  for (let i = 0; i + 1 < raw.length; i += 2) headers.append(raw[i] as string, raw[i + 1] as string);
  // Concatenated, never resolved against the origin, so a target such as //host/path stays a path of this origin.
  const url = `${origin}${target}`;
  if (NO_BODY_METHODS.has(method)) return new Request(url, { method, headers });
  return new Request(url, { method, headers, body: Readable.toWeb(incoming) as ReadableStream<Uint8Array>, duplex: "half" } as RequestInit);
}

/** Writes `response` to `outgoing`: status, headers with each Set-Cookie line kept apart, then the body. */
export async function writeResponse(response: Response, outgoing: ServerResponse): Promise<void> {
  outgoing.statusCode = response.status;
  const cookies = response.headers.getSetCookie();
  for (const [name, value] of response.headers) {
    if (name !== "set-cookie") outgoing.setHeader(name, value);
  }
  if (cookies.length > 0) outgoing.setHeader("set-cookie", cookies);
  if (response.body === null) {
    outgoing.end();
    return;
  }
  await pipeline(Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>), outgoing);
}

/** A bare 400 for a request the glue cannot turn into a Fetch Request. */
export function refuseTarget(outgoing: ServerResponse): void {
  outgoing.statusCode = 400;
  outgoing.setHeader("cache-control", "no-store");
  outgoing.end();
}
