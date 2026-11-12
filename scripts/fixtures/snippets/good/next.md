<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0057 REQ-0084 REQ-0085 REQ-0086 ARC-0025 ARC-0038 IMP-0049 TST-0069 TST-0070 TST-0071 -->
# Mount on Next

Next gives a route handler no connection address, so Next mounts the proxy: `createAuthProxy` relays each request to the auth endpoints at `target` and sends the client address and the proxy secret with it. Put this in `app/auth/[...path]/route.ts`. `EVO_AUTH_PROXY_SECRET` must be set here and on the auth deployment.

```ts mount=next
import { createAuthProxy, fromEnv, github, validateConfig } from "@evo-auth/core";

// It must return the address your platform vouches for, never a forwarded header a client can set.
declare function clientAddress(request: Request): string;

const proxy = createAuthProxy(
  validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] }),
  { target: "https://auth.example.com", clientAddress },
  fromEnv(process.env, "proxy"),
);

export const GET = proxy;
export const POST = proxy;
```
