// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// The fixture's router: the auth endpoints twice, once per config (registerRoutes as an app calls it), and the probe
// HTTP actions under /probe.

import { httpRouter } from "convex/server";
import { registerRoutes } from "../../../../dist/client/index.js";
import { devConfig, strictConfig } from "../shared/configs.js";
import { components } from "./_generated/api.js";
import { cookiesProbe, cryptoProbe, envKeysProbe, fetchProbe, hubTokensProbe, stateProbe, tokenProbe } from "./probeHttp.js";

const http = httpRouter();

registerRoutes(http, components.evoauth, { config: devConfig });
registerRoutes(http, components.evoauth, { config: strictConfig });

http.route({ path: "/probe/crypto", method: "POST", handler: cryptoProbe });
http.route({ path: "/probe/token", method: "POST", handler: tokenProbe });
http.route({ path: "/probe/fetch", method: "GET", handler: fetchProbe });
http.route({ path: "/probe/cookies", method: "GET", handler: cookiesProbe });
http.route({ path: "/probe/state", method: "GET", handler: stateProbe });
http.route({ path: "/probe/env-keys", method: "GET", handler: envKeysProbe });
http.route({ path: "/probe/hub-tokens", method: "POST", handler: hubTokensProbe });

export default http;
