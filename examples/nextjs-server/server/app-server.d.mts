// SPDX-License-Identifier: MIT
// The types of server/app-server.mjs, for the example's TypeScript and its tests.

import type { IncomingMessage, Server, ServerResponse } from "node:http";

type NodeHandler = (req: IncomingMessage, res: ServerResponse) => unknown;

export function withSocketAddress(handle: NodeHandler): NodeHandler;

export interface StartAppServerOptions {
  /** The next package's default export, or a stand-in with prepare() and getRequestHandler(). */
  readonly next: (options: Record<string, unknown>) => { prepare(): Promise<unknown>; getRequestHandler(): NodeHandler };
  readonly dev: boolean;
  readonly webpack?: boolean;
  readonly hostname?: string;
  readonly host?: string;
  readonly port?: number;
}

export function startAppServer(options: StartAppServerOptions): Promise<Server>;
