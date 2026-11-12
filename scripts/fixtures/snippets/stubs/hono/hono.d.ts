// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0057 REQ-0084 REQ-0085 REQ-0086 ARC-0025 ARC-0038 IMP-0049 TST-0069 TST-0070 TST-0071
// The parts of Hono that the Hono snippet uses: the router and, from Hono's connection-information helper, getConnInfo
// with its result. Hono documents `address` as optional.
declare module "hono" {
  export interface Context {
    readonly req: { readonly raw: Request };
  }
  export class Hono {
    all(path: string, handler: (context: Context) => Response | Promise<Response>): this;
  }
}

declare module "@hono/node-server/conninfo" {
  import type { Context } from "hono";

  export interface AddressInfo {
    address?: string;
    addressType?: "IPv4" | "IPv6" | "unknown";
    port?: number;
  }
  export interface ConnInfo {
    remote: AddressInfo;
  }
  export function getConnInfo(context: Context): ConnInfo;
}
