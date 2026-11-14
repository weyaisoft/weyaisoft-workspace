// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0043 REQ-0047 REQ-0090 ARC-0018 IMP-0018 TST-0017
// Must fail to compile, so the accepting fixture is not vacuous: core's type with one more field (here publicUrl) is
// neither the same key set as React's nor something React's type can be assigned to.

import type { PublicConfig as CorePublicConfig } from "@evo-auth/core";

import type { PublicConfig as ReactPublicConfig } from "../../../src/provider/types.js";

type SameKeys<A extends PropertyKey, B extends PropertyKey> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

type CoreWithAnExtraField = CorePublicConfig & { readonly publicUrl: string };

export const sameKeys: SameKeys<keyof CoreWithAnExtraField, keyof ReactPublicConfig> = true;

export function reactToCore(value: ReactPublicConfig): CoreWithAnExtraField {
  return value;
}
