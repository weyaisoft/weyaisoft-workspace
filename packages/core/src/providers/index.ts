// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0013 REQ-0014 REQ-0059 ARC-0009 IMP-0011
// The provider module (ARC-0009, ARC-0040, ARC-0054, ARC-0072): the interface, the GitHub provider, oauth2(), oidc()
// and its presets: evoHub(), google(), and microsoft(), apple(), gitlab(), slack(), twitch() and linkedin() (ARC-0107).

export { github, githubAt, type GithubOptions, type GithubOrigins } from "./github.js";
export { apple, type AppleOptions } from "./apple.js";
export { gitlab, type GitlabOptions } from "./gitlab.js";
export { google, type GoogleOptions } from "./google.js";
export { linkedin } from "./linkedin.js";
export { microsoft, type MicrosoftOptions } from "./microsoft.js";
export { slack } from "./slack.js";
export { twitch } from "./twitch.js";
export { oauth2, type OAuth2Options, type OAuth2ProfileMapping, type OAuth2TokenAuth } from "./oauth2.js";
export {
  type EvoHubOptions,
  evoHub,
  isEvoHubProvider,
  oidc,
  oidcSettingsOf,
  type OidcOptions,
  type OidcProfileMapping,
  type OidcSettings,
  type OidcTokenAuth,
} from "./oidc.js";
export { discord } from "./discord.js";
export { facebook } from "./facebook.js";
export { spotify } from "./spotify.js";
export { x } from "./x.js";
export type {
  AuthorizationUrlInput,
  ExchangeCodeInput,
  ExchangeCodeResult,
  FetchProfileContext,
  FetchProfileResult,
  OAuth2Provider,
  OidcProvider,
  Provider,
  ProviderFailure,
  ProviderIcon,
  ProviderProfile,
  ProviderTokens,
} from "./types.js";
