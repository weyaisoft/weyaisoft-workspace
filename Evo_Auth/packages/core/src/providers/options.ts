// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 REQ-0093 REQ-0097 ARC-0040 IMP-0059
// The option checks oauth2() and oidc() share (ARC-0040, REQ-0092): each factory checks its own options at the call,
// and every fault is a TypeError that names the factory and the option, never its value. Also the claim-path reader
// both use to map a profile. Not exported from the package.

import { PROVIDER_ID_PATTERN } from "../config/definition.js";
import { checkEndpoint, isRecord } from "./request.js";

/** RFC 6749 section 3.3: a scope token is one or more of %x21, %x23-5B and %x5D-7E, so it holds no space. */
const SCOPE_TOKEN = /^[\x21\x23-\x5b\x5d-\x7e]+$/;
const CLAIM_PATH = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;
/** An option key is named in an error only when it looks like one; anything else is described, not printed. */
const NAMEABLE_KEY = /^[A-Za-z][A-Za-z0-9]{0,63}$/;

function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit < 0x20 || unit === 0x7f) return true;
  }
  return false;
}

/** The checks one factory makes, each fault naming that factory. */
export interface OptionChecks {
  fault(option: string, rule: string): TypeError;
  /** A plain object's own data members, read once into a record with no prototype; throws for anything else. */
  readPlain(option: string, value: unknown, allowed: readonly string[]): Record<string, unknown>;
  id(value: unknown): string;
  label(value: unknown): string;
  endpoint(option: string, value: unknown): string;
  /** The scope list, or `fallback` when the option is absent. */
  scopes(value: unknown, fallback: readonly string[]): readonly string[];
  claimPath(option: string, value: unknown): readonly string[];
  /**
   * The claim path of emailVerified. The constant true is refused by name: a provider's blanket word that every email
   * is verified is not taken (ARC-0040).
   */
  emailVerifiedPath(option: string, value: unknown): readonly string[];
}

/** The option checks for the factory called `caller`, as its errors name it: "oauth2" or "oidc". */
export function optionChecks(caller: string): OptionChecks {
  const fault = (option: string, rule: string): TypeError => new TypeError(`${caller}(): ${option} ${rule}`);
  const claimPath = (option: string, value: unknown): readonly string[] => {
    if (typeof value !== "string" || !CLAIM_PATH.test(value)) {
      throw fault(option, "must be a claim path: identifiers (a letter or _, then letters, digits or _) joined by dots");
    }
    return value.split(".");
  };
  return {
    fault,
    readPlain(option, value, allowed) {
      if (!isRecord(value)) throw fault(option, "must be an object");
      const proto: unknown = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) throw fault(option, "must be a plain object");
      const record = Object.create(null) as Record<string, unknown>;
      for (const key of Object.keys(value)) {
        if (!allowed.includes(key)) {
          throw fault(option, NAMEABLE_KEY.test(key) ? `has ${key}, which is not an option` : "has a member that is not an option");
        }
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (descriptor === undefined || !("value" in descriptor)) throw fault(`${option}.${key}`, "must be a data property");
        record[key] = descriptor.value;
      }
      return record;
    },
    id(value) {
      if (typeof value !== "string" || !PROVIDER_ID_PATTERN.test(value)) {
        throw fault("id", "must be a lower-case letter followed by 1 to 31 lower-case letters or digits");
      }
      return value;
    },
    label(value) {
      if (typeof value !== "string" || value === "" || hasControl(value)) throw fault("label", "must be non-empty text with no control character");
      return value;
    },
    endpoint(option, value) {
      if (!checkEndpoint(value).ok) {
        throw fault(option, "must be an absolute https URL, or http on a loopback host, with no user name, password, query or fragment");
      }
      return value as string;
    },
    scopes(value, fallback) {
      if (value === undefined) return fallback;
      if (!Array.isArray(value)) throw fault("scopes", "must be a list of scope names");
      const scopes: string[] = [];
      for (let i = 0; i < value.length; i += 1) {
        const scope: unknown = Object.prototype.hasOwnProperty.call(value, i) ? value[i] : undefined;
        if (typeof scope !== "string" || !SCOPE_TOKEN.test(scope)) {
          throw fault(`scopes[${i}]`, "must be a scope name: one or more printable characters with no space, quote or backslash");
        }
        scopes.push(scope);
      }
      return scopes;
    },
    claimPath,
    emailVerifiedPath(option, value) {
      if (value === true) throw fault(option, "must be a claim path, not the constant true");
      return claimPath(option, value);
    },
  };
}

/** The value at a claim path, read through own members only; undefined when any step is missing or not an object. */
export function readClaim(body: Readonly<Record<string, unknown>>, path: readonly string[]): unknown {
  let node: unknown = body;
  for (const segment of path) {
    if (!isRecord(node) || !Object.prototype.hasOwnProperty.call(node, segment)) return undefined;
    node = node[segment];
  }
  return node;
}

/** application/x-www-form-urlencoded, which RFC 6749 section 2.3.1 applies to the client id and secret before Basic. */
export const formEncode = (value: string): string => new URLSearchParams([["", value]]).toString().slice(1);

/** The HTTP Basic header of client_secret_basic (RFC 6749 section 2.3.1). */
export const basicAuthorization = (clientId: string, clientSecret: string): string =>
  `Basic ${btoa(`${formEncode(clientId)}:${formEncode(clientSecret)}`)}`;
