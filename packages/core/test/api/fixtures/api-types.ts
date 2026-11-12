// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0022 REQ-0024 REQ-0068 TST-0016
// Compiled by types.test.ts, and it must compile without error. The server API carries both metadata types; the
// React-facing PublicUser carries publicMetadata only, so privateMetadata is not one of its keys and reading it is a
// compile error (the @ts-expect-error lines fail the build if it ever becomes reachable). The in-memory adapter is
// a storage the server API accepts.

import { createAuthApi, type AuthApi, type AuthApiUser, type PublicUser } from "../../../src/api/index.js";
import { createMemoryAdapter } from "../../../src/testing/index.js";

type PublicMeta = { plan: "free" | "pro"; seats: number };
type PrivateMeta = { stripeId: string };

type Assert<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

// The React-facing type: publicMetadata typed by the app, and no privateMetadata key at all.
export type PublicKeys = Assert<Equal<keyof PublicUser<PublicMeta>, "id" | "displayName" | "avatarUrl" | "createdAt" | "publicMetadata">>;
export type NoPrivateKey = Assert<"privateMetadata" extends keyof PublicUser<PublicMeta> ? false : true>;
export type NoPrivateKeyByDefault = Assert<"privateMetadata" extends keyof PublicUser ? false : true>;
export type PublicTyped = Assert<Equal<PublicUser<PublicMeta>["publicMetadata"], PublicMeta>>;

// The server API's user: both metadata objects, each typed by the app.
export type ServerPublic = Assert<Equal<AuthApiUser<PublicMeta, PrivateMeta>["publicMetadata"], PublicMeta>>;
export type ServerPrivate = Assert<Equal<AuthApiUser<PublicMeta, PrivateMeta>["privateMetadata"], PrivateMeta>>;

declare const reactUser: PublicUser<PublicMeta>;
export const plan: "free" | "pro" = reactUser.publicMetadata.plan;
// @ts-expect-error privateMetadata is not reachable from the React-facing type
export const leaked: unknown = reactUser.privateMetadata;
// @ts-expect-error nor through indexing
export const indexed: unknown = reactUser["privateMetadata"];

export async function serverSide(): Promise<void> {
  const api: AuthApi<PublicMeta, PrivateMeta> = createAuthApi<PublicMeta, PrivateMeta>(createMemoryAdapter());
  const user = await api.getUser("users:1");
  if (user === null) return;
  const both: [PublicMeta, PrivateMeta] = [user.publicMetadata, user.privateMetadata];
  void both;
  const page = await api.listUsers({ limit: 10 });
  const id: string | undefined = page.users[0]?.privateMetadata.stripeId;
  void id;
  await api.setPublicMetadata("users:1", { plan: "pro", seats: 2 });
  await api.setPrivateMetadata("users:1", { stripeId: "cus_1" });
  // @ts-expect-error the public setter takes the public shape only
  await api.setPublicMetadata("users:1", { stripeId: "cus_1" });
  // @ts-expect-error the private setter takes the private shape only
  await api.setPrivateMetadata("users:1", { plan: "pro", seats: 2 });
  // @ts-expect-error revokeSession takes no reason: the server API always revokes as admin
  await api.revokeSession("s", "self");
}
