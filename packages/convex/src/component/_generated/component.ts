/* eslint-disable */
/**
 * Generated `ComponentApi` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type { FunctionReference } from "convex/server";

/**
 * A utility for referencing a Convex component's exposed API.
 *
 * Useful when expecting a parameter like `components.myComponent`.
 * Usage:
 * ```ts
 * async function myFunction(ctx: QueryCtx, component: ComponentApi) {
 *   return ctx.runQuery(component.someFile.someQuery, { ...args });
 * }
 * ```
 */
export type ComponentApi<Name extends string | undefined = string | undefined> =
  {
    mutations: {
      acceptInvitation: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          policy: {
            adminUserIds: Array<string>;
            createLimit: { limit: number; windowSeconds: number };
            creation: "anyone" | "admins";
            creatorRole: string;
            roles: Record<string, Array<string>>;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          tokenHash: string;
          userId: string;
        },
        any,
        Name
      >;
      addMember: FunctionReference<
        "mutation",
        "internal",
        {
          actor:
            | { kind: "member"; userId: string }
            | { kind: "admin"; userId: string }
            | { kind: "app" };
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          organizationId: string;
          policy: {
            adminUserIds: Array<string>;
            createLimit: { limit: number; windowSeconds: number };
            creation: "anyone" | "admins";
            creatorRole: string;
            roles: Record<string, Array<string>>;
          };
          role: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userId: string;
        },
        any,
        Name
      >;
      addPasskey: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          maxAgeSeconds: number;
          registration: {
            algorithm: number;
            backedUp: boolean;
            backupEligible: boolean;
            credentialId: string;
            credentialIdHash: string;
            name: string;
            publicKey: string;
            signCount: number;
            transports: Array<string>;
          };
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      banUser: FunctionReference<
        "mutation",
        "internal",
        {
          actorUserId?: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userId: string;
        },
        any,
        Name
      >;
      changePassword: FunctionReference<
        "mutation",
        "internal",
        {
          hash: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          maxAgeSeconds: number;
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      changeUsername: FunctionReference<
        "mutation",
        "internal",
        {
          changer:
            | { maxAgeSeconds: number; sessionId: string }
            | { actorUserId: string | null; userId: string };
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          username: string | null;
        },
        any,
        Name
      >;
      checkResetCode: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          proof: {
            binding: string;
            challengeId: string;
            codeHash: string;
            kind: "code";
            purposes: Array<
              | "sign_in"
              | "sign_up"
              | "verify_address"
              | "reset_password"
              | "password_disabled"
              | "reverify"
              | "second_factor_enabled"
              | "second_factor_removed"
              | "second_factor_removed_by_admin"
              | "backup_code_used"
              | "authenticator_replaced"
              | "backup_codes_regenerated"
              | "sign_up_passkey"
            >;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          spend: boolean;
        },
        any,
        Name
      >;
      claimEmailChallenge: FunctionReference<
        "mutation",
        "internal",
        {
          challengeId: string;
          codeHash: string | null;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          linkHash: string | null;
          requiredCodeHash?: string | null;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          signUp: boolean;
        },
        any,
        Name
      >;
      completeAddEmail: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          proof: {
            binding: string;
            challengeId: string;
            codeHash: string;
            kind: "code";
            purposes: Array<
              | "sign_in"
              | "sign_up"
              | "verify_address"
              | "reset_password"
              | "password_disabled"
              | "reverify"
              | "second_factor_enabled"
              | "second_factor_removed"
              | "second_factor_removed_by_admin"
              | "backup_code_used"
              | "authenticator_replaced"
              | "backup_codes_regenerated"
              | "sign_up_passkey"
            >;
          };
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      completeEmailSignIn: FunctionReference<
        "mutation",
        "internal",
        {
          accountSubject: string | null;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          newNonceHash: string;
          newSessionId: string;
          pending?: {
            bindingHash: string;
            challengeId: string;
            redirect: string | null;
          } | null;
          proof:
            | {
                binding: string;
                challengeId: string;
                codeHash: string;
                kind: "code";
                purposes: Array<
                  | "sign_in"
                  | "sign_up"
                  | "verify_address"
                  | "reset_password"
                  | "password_disabled"
                  | "reverify"
                  | "second_factor_enabled"
                  | "second_factor_removed"
                  | "second_factor_removed_by_admin"
                  | "backup_code_used"
                  | "authenticator_replaced"
                  | "backup_codes_regenerated"
                  | "sign_up_passkey"
                >;
              }
            | {
                binding: string | null;
                kind: "link";
                linkHash: string;
                purposes: Array<
                  | "sign_in"
                  | "sign_up"
                  | "verify_address"
                  | "reset_password"
                  | "password_disabled"
                  | "reverify"
                  | "second_factor_enabled"
                  | "second_factor_removed"
                  | "second_factor_removed_by_admin"
                  | "backup_code_used"
                  | "authenticator_replaced"
                  | "backup_codes_regenerated"
                  | "sign_up_passkey"
                >;
              };
          replaced: {
            candidates: Array<{ generation: number; nonceHash: string }>;
            sessionId: string;
          } | null;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          signUp: boolean;
          userAgent: string;
          usernames?: boolean;
        },
        any,
        Name
      >;
      completePasskeySignUp: FunctionReference<
        "mutation",
        "internal",
        {
          binding: string;
          challengeId: string;
          emailLower: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          newNonceHash: string;
          newSessionId: string;
          registration: {
            algorithm: number;
            backedUp: boolean;
            backupEligible: boolean;
            credentialId: string;
            credentialIdHash: string;
            name: string;
            publicKey: string;
            signCount: number;
            transports: Array<string>;
          };
          replaced: {
            candidates: Array<{ generation: number; nonceHash: string }>;
            sessionId: string;
          } | null;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userAgent: string;
        },
        any,
        Name
      >;
      completePasswordReset: FunctionReference<
        "mutation",
        "internal",
        {
          accountSubject: string;
          hash: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          newNonceHash: string;
          newSessionId: string;
          pending?: {
            bindingHash: string;
            challengeId: string;
            redirect: string | null;
          } | null;
          proof: {
            binding: string;
            challengeId: string;
            codeHash: string;
            kind: "code";
            purposes: Array<
              | "sign_in"
              | "sign_up"
              | "verify_address"
              | "reset_password"
              | "password_disabled"
              | "reverify"
              | "second_factor_enabled"
              | "second_factor_removed"
              | "second_factor_removed_by_admin"
              | "backup_code_used"
              | "authenticator_replaced"
              | "backup_codes_regenerated"
              | "sign_up_passkey"
            >;
          };
          replaced: {
            candidates: Array<{ generation: number; nonceHash: string }>;
            sessionId: string;
          } | null;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userAgent: string;
        },
        any,
        Name
      >;
      completeSignIn: FunctionReference<
        "mutation",
        "internal",
        {
          accountSubject: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          newNonceHash: string;
          newSessionId: string;
          pending?: {
            bindingHash: string;
            challengeId: string;
            redirect: string | null;
          } | null;
          profile: {
            avatarUrl: string | null;
            displayName: string;
            email?: string;
            emailVerified?: boolean;
            login: string;
            provider: string;
            providerUserId: string;
          };
          replaced: {
            candidates: Array<{ generation: number; nonceHash: string }>;
            sessionId: string;
          } | null;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userAgent: string;
        },
        any,
        Name
      >;
      createInvitation: FunctionReference<
        "mutation",
        "internal",
        {
          actor:
            | { kind: "member"; userId: string }
            | { kind: "admin"; userId: string }
            | { kind: "app" };
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          input: {
            expiresInSeconds: number;
            invitedBy: string;
            organizationId: string;
            role: string;
            tokenHash: string;
          };
          policy: {
            adminUserIds: Array<string>;
            createLimit: { limit: number; windowSeconds: number };
            creation: "anyone" | "admins";
            creatorRole: string;
            roles: Record<string, Array<string>>;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      createOrganization: FunctionReference<
        "mutation",
        "internal",
        {
          actor:
            | { kind: "member"; userId: string }
            | { kind: "admin"; userId: string }
            | { kind: "app" };
          createdBy: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          input: { imageUrl: string | null; name: string; slug: string };
          policy: {
            adminUserIds: Array<string>;
            createLimit: { limit: number; windowSeconds: number };
            creation: "anyone" | "admins";
            creatorRole: string;
            roles: Record<string, Array<string>>;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      deleteOrganization: FunctionReference<
        "mutation",
        "internal",
        {
          actor:
            | { kind: "member"; userId: string }
            | { kind: "admin"; userId: string }
            | { kind: "app" };
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          organizationId: string;
          policy: {
            adminUserIds: Array<string>;
            createLimit: { limit: number; windowSeconds: number };
            creation: "anyone" | "admins";
            creatorRole: string;
            roles: Record<string, Array<string>>;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      deleteUserStart: FunctionReference<
        "mutation",
        "internal",
        {
          actorUserId?: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userId: string;
        },
        any,
        Name
      >;
      exchangeRefresh: FunctionReference<
        "mutation",
        "internal",
        {
          candidates: Array<{ generation: number; nonceHash: string }>;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          newNonceHash: string;
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      hitRateLimit: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          key: string;
          limit: number;
          peek?: boolean;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          windowSeconds: number;
        },
        any,
        Name
      >;
      issueAuthCode: FunctionReference<
        "mutation",
        "internal",
        {
          candidates: Array<{ generation: number; nonceHash: string }>;
          grant: {
            clientId: string;
            codeChallenge: string;
            codeHash: string;
            nonce: string;
            redirectUri: string;
          };
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      leaveOrganization: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          organizationId: string;
          policy: {
            adminUserIds: Array<string>;
            createLimit: { limit: number; windowSeconds: number };
            creation: "anyone" | "admins";
            creatorRole: string;
            roles: Record<string, Array<string>>;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userId: string;
        },
        any,
        Name
      >;
      linkAccount: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          maxAgeSeconds: number;
          profile: {
            avatarUrl: string | null;
            displayName: string;
            email?: string;
            emailVerified?: boolean;
            login: string;
            provider: string;
            providerUserId: string;
          };
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      passkeySignIn: FunctionReference<
        "mutation",
        "internal",
        {
          assertion: {
            backedUp: boolean;
            backupEligible: boolean;
            credentialIdHash: string;
            signCount: number;
            userHandle: string | null;
          };
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          newNonceHash: string;
          newSessionId: string;
          replaced: {
            candidates: Array<{ generation: number; nonceHash: string }>;
            sessionId: string;
          } | null;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userAgent: string;
        },
        any,
        Name
      >;
      passwordSignIn: FunctionReference<
        "mutation",
        "internal",
        {
          accountId: string;
          accountSubject: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          newNonceHash: string;
          newSessionId: string;
          pending?: {
            bindingHash: string;
            challengeId: string;
            redirect: string | null;
          } | null;
          rehash: string | null;
          replaced: {
            candidates: Array<{ generation: number; nonceHash: string }>;
            sessionId: string;
          } | null;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userAgent: string;
          verifiedHash: string;
        },
        any,
        Name
      >;
      recordEvent: FunctionReference<
        "mutation",
        "internal",
        {
          event: { type: "redirect_fallback" };
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      recordPasswordFailure: FunctionReference<
        "mutation",
        "internal",
        {
          buckets: Array<{ key: string; limit: number; windowSeconds: number }>;
          emailJob: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          password: { accountId: string; verifiedHash: string } | null;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      redeemAuthCode: FunctionReference<
        "mutation",
        "internal",
        {
          codeHash: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      removeMember: FunctionReference<
        "mutation",
        "internal",
        {
          actor:
            | { kind: "member"; userId: string }
            | { kind: "admin"; userId: string }
            | { kind: "app" };
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          organizationId: string;
          policy: {
            adminUserIds: Array<string>;
            createLimit: { limit: number; windowSeconds: number };
            creation: "anyone" | "admins";
            creatorRole: string;
            roles: Record<string, Array<string>>;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userId: string;
        },
        any,
        Name
      >;
      removePasskey: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          passkeyId: string;
          remover:
            | { maxAgeSeconds: number; sessionId: string }
            | { actorUserId: string; userId: string };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      renamePasskey: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          name: string;
          passkeyId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userId: string;
        },
        any,
        Name
      >;
      reverify: FunctionReference<
        "mutation",
        "internal",
        {
          account: { provider: string; providerUserId: string };
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      reverifyStart: FunctionReference<
        "mutation",
        "internal",
        {
          candidates: Array<{ generation: number; nonceHash: string }>;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      reverifyWithCode: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          proof: {
            binding: string;
            challengeId: string;
            codeHash: string;
            kind: "code";
            purposes: Array<
              | "sign_in"
              | "sign_up"
              | "verify_address"
              | "reset_password"
              | "password_disabled"
              | "reverify"
              | "second_factor_enabled"
              | "second_factor_removed"
              | "second_factor_removed_by_admin"
              | "backup_code_used"
              | "authenticator_replaced"
              | "backup_codes_regenerated"
              | "sign_up_passkey"
            >;
          };
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      reverifyWithPasskey: FunctionReference<
        "mutation",
        "internal",
        {
          assertion: {
            backedUp: boolean;
            backupEligible: boolean;
            credentialIdHash: string;
            signCount: number;
            userHandle: string | null;
          };
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      reverifyWithPassword: FunctionReference<
        "mutation",
        "internal",
        {
          accountId: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          verifiedHash: string;
        },
        any,
        Name
      >;
      reverifyWithSecondFactor: FunctionReference<
        "mutation",
        "internal",
        {
          emailJob: string | null;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          proof:
            | { matchedSealed: string; method: "authenticator"; reseal: { expected: { backupCodeHashes: Array<string>; pendingSecretSealed: string | null; secretSealed: string }; next: { backupCodeHashes: Array<string>; pendingSecretSealed: string | null; secretSealed: string } } | null; step: number }
            | { matchedSealedCode: string; method: "backup_code"; reseal: { expected: { backupCodeHashes: Array<string>; pendingSecretSealed: string | null; secretSealed: string }; next: { backupCodeHashes: Array<string>; pendingSecretSealed: string | null; secretSealed: string } } | null };
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      revokeAllSessions: FunctionReference<
        "mutation",
        "internal",
        {
          actorUserId?: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userId: string;
        },
        any,
        Name
      >;
      revokeInvitation: FunctionReference<
        "mutation",
        "internal",
        {
          actor:
            | { kind: "member"; userId: string }
            | { kind: "admin"; userId: string }
            | { kind: "app" };
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          invitationId: string;
          organizationId: string;
          policy: {
            adminUserIds: Array<string>;
            createLimit: { limit: number; windowSeconds: number };
            creation: "anyone" | "admins";
            creatorRole: string;
            roles: Record<string, Array<string>>;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      revokeSession: FunctionReference<
        "mutation",
        "internal",
        {
          actorUserId?: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          reason:
            | "sign_out"
            | "self"
            | "admin"
            | "revoke_all"
            | "ban"
            | "refresh_reuse"
            | "replaced"
            | "delete"
            | "sign_failed"
            | "credential_removed"
            | "credential_changed";
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      setActiveOrganization: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          organizationId: string | null;
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      setDisplayName: FunctionReference<
        "mutation",
        "internal",
        {
          displayName: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userId: string;
        },
        any,
        Name
      >;
      startSecondFactor: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          secretSealed: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          starter: { maxAgeSeconds: number; sessionId: string } | { userId: string };
        },
        any,
        Name
      >;
      confirmSecondFactor: FunctionReference<
        "mutation",
        "internal",
        {
          backupCodes: Array<string> | null;
          currentSealed: string;
          emailJob: string | null;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          matchedSealed: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          step: number;
          userId: string;
        },
        any,
        Name
      >;
      cancelSignInChallenge: FunctionReference<
        "mutation",
        "internal",
        {
          bindingHash: string;
          challengeId: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      completeSignInChallenge: FunctionReference<
        "mutation",
        "internal",
        {
          bindingHash: string;
          challengeId: string;
          emailJob: string | null;
          failureBuckets: Array<{ key: string; limit: number; windowSeconds: number }>;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          newNonceHash: string;
          newSessionId: string;
          proof:
            | { matchedSealed: string; method: "authenticator"; reseal: { expected: { backupCodeHashes: Array<string>; pendingSecretSealed: string | null; secretSealed: string }; next: { backupCodeHashes: Array<string>; pendingSecretSealed: string | null; secretSealed: string } } | null; step: number | null }
            | { matchedSealedCode: string | null; method: "backup_code"; notify: boolean; reseal: { expected: { backupCodeHashes: Array<string>; pendingSecretSealed: string | null; secretSealed: string }; next: { backupCodeHashes: Array<string>; pendingSecretSealed: string | null; secretSealed: string } } | null }
            | {
                assertion: {
                  backedUp: boolean;
                  backupEligible: boolean;
                  credentialIdHash: string;
                  signCount: number;
                  userHandle: string | null;
                } | null;
                method: "passkey";
              }
            | {
                backupCodeHashes: Array<string>;
                currentSealed: string;
                matchedSealed: string;
                method: "set_up";
                notify: boolean;
                step: number;
              };
          replaced: {
            candidates: Array<{ generation: number; nonceHash: string }>;
            sessionId: string;
          } | null;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userAgent: string;
        },
        any,
        Name
      >;
      acceptTotpStep: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          matchedSealed: string;
          reseal: { expected: { backupCodeHashes: Array<string>; pendingSecretSealed: string | null; secretSealed: string }; next: { backupCodeHashes: Array<string>; pendingSecretSealed: string | null; secretSealed: string } } | null;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          step: number;
          userId: string;
        },
        any,
        Name
      >;
      resealSecondFactor: FunctionReference<
        "mutation",
        "internal",
        {
          expected: { backupCodeHashes: Array<string>; pendingSecretSealed: string | null; secretSealed: string };
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          kind: string;
          next: { backupCodeHashes: Array<string>; pendingSecretSealed: string | null; secretSealed: string };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userId: string;
        },
        any,
        Name
      >;
      consumeBackupCode: FunctionReference<
        "mutation",
        "internal",
        {
          emailJob: string | null;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          matchedSealedCode: string;
          reseal: { expected: { backupCodeHashes: Array<string>; pendingSecretSealed: string | null; secretSealed: string }; next: { backupCodeHashes: Array<string>; pendingSecretSealed: string | null; secretSealed: string } } | null;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userId: string;
        },
        any,
        Name
      >;
      regenerateBackupCodes: FunctionReference<
        "mutation",
        "internal",
        {
          emailJob: string | null;
          hashes: Array<string>;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          maxAgeSeconds: number;
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      removeSecondFactor: FunctionReference<
        "mutation",
        "internal",
        {
          emailJob: string | null;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          remover: { maxAgeSeconds: number; sessionId: string } | { actorUserId: string | null; userId: string };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      setMemberRole: FunctionReference<
        "mutation",
        "internal",
        {
          actor:
            | { kind: "member"; userId: string }
            | { kind: "admin"; userId: string }
            | { kind: "app" };
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          organizationId: string;
          policy: {
            adminUserIds: Array<string>;
            createLimit: { limit: number; windowSeconds: number };
            creation: "anyone" | "admins";
            creatorRole: string;
            roles: Record<string, Array<string>>;
          };
          role: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userId: string;
        },
        any,
        Name
      >;
      setOrganizationPrivateMetadata: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          metadata: Record<string, any>;
          organizationId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      setOrganizationPublicMetadata: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          metadata: Record<string, any>;
          organizationId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      setPrivateMetadata: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          metadata: Record<string, any>;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userId: string;
        },
        any,
        Name
      >;
      setPublicMetadata: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          metadata: Record<string, any>;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userId: string;
        },
        any,
        Name
      >;
      signOut: FunctionReference<
        "mutation",
        "internal",
        {
          candidates: Array<{ generation: number; nonceHash: string }>;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      startAddEmail: FunctionReference<
        "mutation",
        "internal",
        {
          binding: string;
          emailJob: string;
          emailLower: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          maxAgeSeconds: number;
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      startEmailChallenge: FunctionReference<
        "mutation",
        "internal",
        {
          emailJob: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          input:
            | {
                binding: string;
                emailLower: string;
                purpose: "sign_in" | "reset_password" | "sign_up_passkey";
              }
            | {
                binding: string;
                emailLower: string;
                pendingPasswordHash: string;
                pendingUsername?: string;
                purpose: "sign_up";
              };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      startReverifyCode: FunctionReference<
        "mutation",
        "internal",
        {
          binding: string;
          emailJob: string;
          emailLower: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      unbanUser: FunctionReference<
        "mutation",
        "internal",
        {
          actorUserId?: string;
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userId: string;
        },
        any,
        Name
      >;
      unlinkAccount: FunctionReference<
        "mutation",
        "internal",
        {
          account: { provider: string; providerUserId: string };
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          sessionId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userId: string;
        },
        any,
        Name
      >;
      updateOrganization: FunctionReference<
        "mutation",
        "internal",
        {
          actor:
            | { kind: "member"; userId: string }
            | { kind: "admin"; userId: string }
            | { kind: "app" };
          changes: { imageUrl?: string | null; name?: string; slug?: string };
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          organizationId: string;
          policy: {
            adminUserIds: Array<string>;
            createLimit: { limit: number; windowSeconds: number };
            creation: "anyone" | "admins";
            creatorRole: string;
            roles: Record<string, Array<string>>;
          };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
      verifyPasskeySignUp: FunctionReference<
        "mutation",
        "internal",
        {
          hooks: {
            onSignIn?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                sessionId: string;
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserCreated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserDeleted?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
            onUserUpdated?: import("convex/server").FunctionHandle_future<
              "mutation",
              {
                user: {
                  _creationTime: number;
                  _id: string;
                  avatarUrl: string | null;
                  bannedAt?: number;
                  createdAt: number;
                  deletedAt?: number;
                  displayName: string;
                  email?: string;
                  lastActiveOrganizationId?: string;
                  passkeyUserHandle?: string;
                  privateMetadata: Record<string, any>;
                  publicMetadata: Record<string, any>;
                  revokedAllAt?: number;
                  updatedAt: number;
                  username?: string;
                };
              },
              any
            >;
          };
          proof:
            | { binding: string; challengeId: string; codeHash: string; kind: "code" }
            | {
                binding: string | null;
                challengeId: string | null;
                kind: "link";
                linkHash: string;
              }
            | { binding: string; challengeId: string; kind: "none" }
            | { binding: string; challengeId: string; kind: "ceremony_failed" };
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
          userHandle: string;
        },
        any,
        Name
      >;
    };
    queries: {
      adminGetUser: FunctionReference<
        "query",
        "internal",
        { userId: string },
        any,
        Name
      >;
      adminListEvents: FunctionReference<
        "query",
        "internal",
        { cursor: string | null; userId: string | null },
        any,
        Name
      >;
      adminListOrganizations: FunctionReference<
        "query",
        "internal",
        { cursor: string | null },
        any,
        Name
      >;
      adminListSessions: FunctionReference<
        "query",
        "internal",
        { userId: string },
        any,
        Name
      >;
      adminListUsers: FunctionReference<
        "query",
        "internal",
        {
          banned: boolean;
          cursor: string | null;
          search: {
            by: "id" | "login" | "email" | "username";
            text: string;
          } | null;
        },
        any,
        Name
      >;
      checkSession: FunctionReference<
        "query",
        "internal",
        { sessionId: string },
        any,
        Name
      >;
      getMembership: FunctionReference<
        "query",
        "internal",
        {
          organizationId: string;
          policy: {
            adminUserIds: Array<string>;
            createLimit: { limit: number; windowSeconds: number };
            creation: "anyone" | "admins";
            creatorRole: string;
            roles: Record<string, Array<string>>;
          };
          userId: string;
        },
        any,
        Name
      >;
      getOrganization: FunctionReference<
        "query",
        "internal",
        {
          actor:
            | { kind: "member"; userId: string }
            | { kind: "admin"; userId: string }
            | { kind: "app" };
          organizationId: string;
          policy: {
            adminUserIds: Array<string>;
            createLimit: { limit: number; windowSeconds: number };
            creation: "anyone" | "admins";
            creatorRole: string;
            roles: Record<string, Array<string>>;
          };
        },
        any,
        Name
      >;
      getPasskeyByCredentialHash: FunctionReference<
        "query",
        "internal",
        { credentialIdHash: string },
        any,
        Name
      >;
      getSelf: FunctionReference<
        "query",
        "internal",
        { sessionId: string },
        any,
        Name
      >;
      getUser: FunctionReference<
        "query",
        "internal",
        { userId: string },
        any,
        Name
      >;
      listInvitations: FunctionReference<
        "query",
        "internal",
        {
          actor:
            | { kind: "member"; userId: string }
            | { kind: "admin"; userId: string }
            | { kind: "app" };
          organizationId: string;
          policy: {
            adminUserIds: Array<string>;
            createLimit: { limit: number; windowSeconds: number };
            creation: "anyone" | "admins";
            creatorRole: string;
            roles: Record<string, Array<string>>;
          };
        },
        any,
        Name
      >;
      listMembers: FunctionReference<
        "query",
        "internal",
        {
          actor:
            | { kind: "member"; userId: string }
            | { kind: "admin"; userId: string }
            | { kind: "app" };
          cursor: string | null;
          organizationId: string;
          policy: {
            adminUserIds: Array<string>;
            createLimit: { limit: number; windowSeconds: number };
            creation: "anyone" | "admins";
            creatorRole: string;
            roles: Record<string, Array<string>>;
          };
        },
        any,
        Name
      >;
      listMyOrganizations: FunctionReference<
        "query",
        "internal",
        {
          policy: {
            adminUserIds: Array<string>;
            createLimit: { limit: number; windowSeconds: number };
            creation: "anyone" | "admins";
            creatorRole: string;
            roles: Record<string, Array<string>>;
          };
          userId: string;
        },
        any,
        Name
      >;
      listOrganizations: FunctionReference<
        "query",
        "internal",
        { cursor: string | null; limit: number },
        any,
        Name
      >;
      listPasskeys: FunctionReference<
        "query",
        "internal",
        { userId: string },
        any,
        Name
      >;
      listSessions: FunctionReference<
        "query",
        "internal",
        { sessionId: string },
        any,
        Name
      >;
      listUsers: FunctionReference<
        "query",
        "internal",
        { cursor: string | null; limit: number },
        any,
        Name
      >;
      previewInvitation: FunctionReference<
        "query",
        "internal",
        {
          policy: {
            adminUserIds: Array<string>;
            createLimit: { limit: number; windowSeconds: number };
            creation: "anyone" | "admins";
            creatorRole: string;
            roles: Record<string, Array<string>>;
          };
          tokenHash: string;
        },
        any,
        Name
      >;
      readPasskeySignUp: FunctionReference<
        "query",
        "internal",
        { binding: string; challengeId: string },
        any,
        Name
      >;
      readPassword: FunctionReference<
        "query",
        "internal",
        { emailLower: string },
        any,
        Name
      >;
      readSecondFactor: FunctionReference<
        "query",
        "internal",
        { userId: string },
        any,
        Name
      >;
      readSecondFactorPage: FunctionReference<
        "query",
        "internal",
        { after: string | null; limit: number },
        any,
        Name
      >;
      readUsernameSignIn: FunctionReference<
        "query",
        "internal",
        { username: string },
        any,
        Name
      >;
      readSignInChallenge: FunctionReference<
        "query",
        "internal",
        {
          bindingHash: string;
          challengeId: string;
          settings: {
            authEventsRetentionSeconds: number;
            refreshReuseGraceSeconds: number;
            secondFactor: {
              enabled: boolean;
              passkeys: boolean;
              required: boolean;
            };
            sessionLifetimeSeconds: number;
            sessionRefreshLimit: { limit: number; windowSeconds: number };
            signInAccountLimit: { limit: number; windowSeconds: number };
          };
        },
        any,
        Name
      >;
    };
  };
