// SPDX-License-Identifier: MIT
// The provider's way for its own screens to hand it an access token a route answered (review 16 section 17 point 7):
// the reverify routes rotate the session's refresh token and answer the new access token, which carries the new
// confirmation time, so the screen gives it to the token manager instead of asking for a second refresh. Internal to
// this package: not exported from its entry points.

import { createContext } from "react";

/** Adopts an answered access token for the session this tab holds; false when it is not taken. */
export type AcceptAnsweredToken = (accessToken: unknown) => boolean;

export const TokenAnswerContext = createContext<AcceptAnsweredToken | null>(null);
TokenAnswerContext.displayName = "EvoTokenAnswer";
