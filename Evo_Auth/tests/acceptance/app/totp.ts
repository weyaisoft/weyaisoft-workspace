// The test's authenticator app (TST-0196): computes RFC 6238 codes (HMAC-SHA1, 6 digits, 30-second steps) from the
// base32 key the set-up screen shows under "Can't scan?", as a person's phone would. The server accepts a code for the
// current step or one either side, and refuses a step at or before the last one it accepted, so each code this hands out
// is for a later step than the one before; when that step is not yet in the server's window it waits for it.

import { createHmac } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const PERIOD_SECONDS = 30;

/** The bytes of an unpadded base32 text. */
export function base32Bytes(text: string): Buffer {
  const clean = text.replace(/\s+/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) throw new Error("the key is not base32");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  return Buffer.from(out);
}

/** The 6-digit code of a key at a step (RFC 4226 dynamic truncation). */
export function codeAt(key: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = (mac[mac.length - 1] as number) & 0x0f;
  const number = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(number).padStart(6, "0");
}

const stepNow = (): number => Math.floor(Date.now() / 1000 / PERIOD_SECONDS);

/** One authenticator: a key, and the last step it handed a code out for. */
export class Authenticator {
  readonly #key: Buffer;
  #last = -1;

  constructor(base32: string) {
    this.#key = base32Bytes(base32);
  }

  /** A code for a step after the last one used, waiting while that step is more than one ahead of now. */
  async next(): Promise<string> {
    const step = Math.max(stepNow(), this.#last + 1);
    while (step > stepNow() + 1) await new Promise((resolve) => setTimeout(resolve, 1_000));
    this.#last = step;
    return codeAt(this.#key, step);
  }
}
