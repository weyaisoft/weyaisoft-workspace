// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0051 REQ-0072 TST-0049
// Must compile clean. evoUserValidator infers exactly core's UserDoc, the stored user document a hook receives: the
// same keys, the same optional keys, and each assignable to the other. It is not the server API's AuthApiUser, whose
// id is `id`: the @ts-expect-error below is needed, and an unneeded one is itself a compile error.

import type { Infer } from "convex/values";
import type { AuthApiUser } from "@evo-auth/core";
import type { UserDoc } from "@evo-auth/core/storage";
import { evoSessionIdValidator, evoUserValidator } from "../../../src/client/index.js";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type OptionalKeys<T> = { [K in keyof T]-?: object extends Pick<T, K> ? K : never }[keyof T];

type HookUser = Infer<typeof evoUserValidator>;

export const sameKeys: Equal<keyof HookUser, keyof UserDoc> = true;
export const sameOptionalKeys: Equal<OptionalKeys<HookUser>, OptionalKeys<UserDoc>> = true;
export const toCore = (user: HookUser): UserDoc => user;
export const fromCore = (user: UserDoc): HookUser => user;

export const sessionId: Equal<Infer<typeof evoSessionIdValidator>, string> = true;

// @ts-expect-error The server API's user has id where the stored document has _id and _creationTime.
export const notTheApiView: Equal<keyof HookUser, keyof AuthApiUser> = true;
