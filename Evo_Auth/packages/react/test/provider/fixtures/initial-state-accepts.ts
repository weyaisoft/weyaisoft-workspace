// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0043 REQ-0047 REQ-0090 TST-0017
// Must compile: a hand-written copy of the three states core's getAuth returns (packages/core/src/server/index.ts),
// each assignable to the provider's initialState, so the app passes getAuth's result straight through.

import type { InitialState } from "../../../src/provider/types.js";

interface PageHeaders {
  readonly "Cache-Control": "private, no-store";
  readonly Vary: "Cookie";
}

interface AuthUser {
  readonly id: string;
  readonly name: string;
  readonly picture: string | null;
}

interface SignedInState {
  readonly state: "signed-in";
  readonly headers: PageHeaders;
  readonly accessToken: string;
  readonly expiresAt: number;
  readonly user: AuthUser;
}

interface SignedOutState {
  readonly state: "signed-out";
  readonly headers: PageHeaders;
  readonly reason: "origin" | null;
}

interface HandshakeState {
  readonly state: "handshake";
  readonly headers: PageHeaders;
  readonly status: 307;
  readonly location: string;
}

type AuthState = SignedInState | SignedOutState | HandshakeState;

type Accepts<T extends InitialState> = T;

export type SignedInAccepted = Accepts<SignedInState>;
export type SignedOutAccepted = Accepts<SignedOutState>;
export type HandshakeAccepted = Accepts<HandshakeState>;
export type UnionAccepted = Accepts<AuthState>;

export function pass(state: AuthState): InitialState {
  return state;
}
