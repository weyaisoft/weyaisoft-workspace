// SPDX-License-Identifier: MIT
// The icon rule (review 14 section 15.1): what a provider's icon member may hold. validateConfig applies it to every
// provider, whichever way it was made, and copies an accepted icon into a new frozen object. Not exported from the
// package: the rule is documented on ProviderIcon.

import type { ProviderIcon } from "./types.js";

/** The longest icon value, the whole data URI counted, in characters (the rule allows ASCII only, so also in bytes). */
export const ICON_MAX_LENGTH = 8192;

/** The two image types an icon may be, each followed by its parameters or the data. */
const ICON_TYPE = /^data:image\/(?:svg\+xml|png)[;,]/;
/** Printable ASCII with no space: a URI as written, so a value is the same text in an attribute and as a source. */
const URI_TEXT = /^[\x21-\x7e]+$/;

const TYPE_RULE = "must be a data:image/svg+xml or data:image/png URI";

/** Why one icon value is refused, or undefined when it is accepted. The reason never quotes the value. */
function iconValueProblem(value: unknown): string | undefined {
  if (typeof value !== "string") return TYPE_RULE;
  if (/^https?:/i.test(value)) return `${TYPE_RULE}, not a web address: the image travels inside the page, which loads none`;
  if (!ICON_TYPE.test(value)) return TYPE_RULE;
  if (value.length > ICON_MAX_LENGTH) return `is over 8 KB: at most ${ICON_MAX_LENGTH} characters, the whole URI counted`;
  if (!URI_TEXT.test(value) || !value.includes(",")) {
    return "must be a data URI with its data after a comma and no space, control or non-ASCII character (percent-encode it, or use base64)";
  }
  return undefined;
}

export type IconCheck =
  | { readonly ok: true; readonly icon: ProviderIcon }
  | { readonly ok: false; readonly member: string; readonly problem: string };

/**
 * Checks a provider's icon member: a plain object whose own data members are light and, optionally, dark, each passing
 * the value rule, and shape, "mark", "square" or "full". Returns a new frozen copy, or the first fault with the member it is on
 * (".icon", ".icon.light", ".icon.dark" or ".icon.shape"). A member given as undefined counts as absent.
 */
export function checkIcon(value: unknown): IconCheck {
  const form = { ok: false, member: ".icon", problem: "must be an object with light and, optionally, dark and shape" } as const;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return form;
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return form;
  const read: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if ((key !== "light" && key !== "dark" && key !== "shape") || descriptor === undefined || !("value" in descriptor)) return form;
    read[key] = descriptor.value;
  }
  const lightProblem = iconValueProblem(read["light"]);
  if (lightProblem !== undefined) return { ok: false, member: ".icon.light", problem: lightProblem };
  const icon: { light: string; dark?: string; shape?: "mark" | "square" | "full" } = { light: read["light"] as string };
  if (read["dark"] !== undefined) {
    const darkProblem = iconValueProblem(read["dark"]);
    if (darkProblem !== undefined) return { ok: false, member: ".icon.dark", problem: darkProblem };
    icon.dark = read["dark"] as string;
  }
  const shape = read["shape"];
  if (shape !== undefined) {
    if (shape !== "mark" && shape !== "square" && shape !== "full") return { ok: false, member: ".icon.shape", problem: 'must be "mark", "square" or "full"' };
    icon.shape = shape;
  }
  return { ok: true, icon: Object.freeze(icon) };
}
