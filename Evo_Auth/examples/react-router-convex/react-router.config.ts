// SPDX-License-Identifier: MIT
// React Router's framework config: server rendering on, as React Router's default. Evo Auth needs a server to hold the
// cookies, so SPA mode (ssr: false) is not supported.

import type { Config } from "@react-router/dev/config";

export default { ssr: true } satisfies Config;
