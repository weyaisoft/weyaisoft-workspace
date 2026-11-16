// SPDX-License-Identifier: MIT
// The development mailbox's store (REQ-0158): the messages the Evo Auth server's sender posted (shared/dev-mailbox.ts),
// kept in this server's memory, newest first, at most 50. It keeps messages only on the development server (`pnpm dev`);
// a production build takes none and lists none. A restart of the app server empties it.
//
// The route takes a message only as the Evo Auth server sends it: a POST of JSON with no Origin header. A browser always
// sends Origin with a cross-site POST, and JSON needs a preflight this route never answers, so another site open in the
// same browser cannot put a message here.

/** One message as the sender was handed it, with when it arrived. */
export interface StoredMessage {
  readonly id: string;
  readonly type: string;
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly code?: string;
  readonly url?: string;
  readonly expiresAt?: number;
  readonly sentAt: number;
}

const KEPT = 50;
const MAX_BODY = 256 * 1024;

const development = (): boolean => process.env.NODE_ENV === "development";

// On globalThis, so the development server's reload of this module keeps what arrived before it.
const holder = globalThis as { __evoExampleMailbox?: StoredMessage[] };
const messages: StoredMessage[] = (holder.__evoExampleMailbox ??= []);

const isText = (value: unknown): value is string => typeof value === "string";

function read(body: unknown): Omit<StoredMessage, "id" | "sentAt"> | null {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const { type, to, subject, text, html, code, url, expiresAt } = body as Record<string, unknown>;
  if (!isText(type) || !isText(to) || !isText(subject) || !isText(text) || !isText(html)) return null;
  if ((code !== undefined && !isText(code)) || (url !== undefined && !isText(url)) || (expiresAt !== undefined && typeof expiresAt !== "number")) return null;
  return { type, to, subject, text, html, ...(code === undefined ? {} : { code }), ...(url === undefined ? {} : { url }), ...(expiresAt === undefined ? {} : { expiresAt }) };
}

/** POST /dev/mailbox: keeps one message and answers 204, or 404 outside development and 400 for anything else. */
export async function receiveMessage(request: Request): Promise<Response> {
  if (!development()) return new Response(null, { status: 404 });
  if (request.headers.get("origin") !== null || !(request.headers.get("content-type") ?? "").startsWith("application/json")) return new Response(null, { status: 400 });
  const raw = await request.text();
  if (raw.length > MAX_BODY) return new Response(null, { status: 400 });
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return new Response(null, { status: 400 });
  }
  const message = read(parsed);
  if (message === null) return new Response(null, { status: 400 });
  messages.unshift({ id: crypto.randomUUID(), sentAt: Date.now(), ...message });
  messages.length = Math.min(messages.length, KEPT);
  return new Response(null, { status: 204 });
}

// Loopback names a request's Host may carry, with or without a port, and the loopback addresses the custom server puts
// in x-forwarded-for. A tunnel or another proxy in front of the development server makes every request arrive from
// 127.0.0.1, so the peer address proves nothing on its own: the Host header and a Forwarded header such a hop adds are
// what tell a request typed on this machine from one passed on. The custom server overwrites x-forwarded-for with the
// peer's address on every request, so that header is only required to be a loopback address.
const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/;
const LOOPBACK_ADDRESS = /^(?:127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/;

/** Whether a request was typed on this machine: a loopback Host, no Forwarded header and a loopback peer, if named. */
function fromThisMachine(headers: Headers): boolean {
  const peer = headers.get("x-forwarded-for");
  return LOOPBACK_HOST.test(headers.get("host") ?? "") && !headers.has("forwarded") && (peer === null || LOOPBACK_ADDRESS.test(peer));
}

/**
 * The kept messages, newest first, for a request made on this machine in development; null for any other request, and
 * outside development. The messages hold live codes and sign-in links, so a request through a tunnel gets none.
 */
export function listMessages(headers: Headers): readonly StoredMessage[] | null {
  return development() && fromThisMachine(headers) ? [...messages] : null;
}
