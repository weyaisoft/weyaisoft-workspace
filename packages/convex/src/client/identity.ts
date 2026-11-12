// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0051 REQ-0072 ARC-0015 IMP-0040
// getEvoIdentity (REQ-0026, ARC-0015): the signed-in user as an app function sees them, from ctx.auth, which Convex
// fills after verifying the access token against authConfigProvider's entry. Convex hands the token's claims through
// as written: subject (sub), name, picture and the custom sid. At runtime the field is picture, not the pictureUrl the
// Convex types declare (docs/spikes/convex.md, Q6), so picture is read.

import type { UserIdentity } from "convex/server";

/** The signed-in user: the user id, the session id, the name and the picture URL (null when the token has none). */
export interface EvoIdentity {
  readonly userId: string;
  readonly sessionId: string;
  readonly name: string;
  readonly picture: string | null;
}

/** What getEvoIdentity reads from a Convex function's ctx. */
export interface IdentityCtx {
  readonly auth: { getUserIdentity(): Promise<UserIdentity | null> };
}

/**
 * The identity of the caller, or null when the request carries no verified token. An identity without the sub, sid or
 * name claim this package's tokens always carry is refused naming the claim, because another provider issued it.
 */
export async function getEvoIdentity(ctx: IdentityCtx): Promise<EvoIdentity | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) return null;
  const { subject, sid, name, picture } = identity;
  const claim = (value: unknown, claimName: string): string => {
    if (typeof value !== "string" || value === "") {
      throw new Error(`getEvoIdentity: the identity has no ${claimName} claim, so evo-auth did not issue its token`);
    }
    return value;
  };
  return Object.freeze({
    userId: claim(subject, "sub"),
    sessionId: claim(sid, "sid"),
    name: claim(name, "name"),
    picture: typeof picture === "string" ? picture : null,
  });
}
