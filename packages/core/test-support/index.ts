// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 ARC-0025 IMP-0022
// Core's test support (ARC-0025). Test files import from here by relative path. Never shipped: nothing under src
// imports it and it is not in the package's files.

export {
  FAKE_GITHUB_CLIENT_ID,
  createFakeGithub,
  type AuthorizeRequest,
  type FakeGithub,
  type FakeGithubFailureKinds,
  type FakeGithubOptions,
  type FakeGithubProfile,
  type FakeGithubStep,
  type FakeGithubUrls,
} from "./fake-github.js";
export {
  FAKE_OIDC_CLIENT_ID,
  FAKE_OIDC_REDIRECT_TARGET_PATH,
  FAKE_OIDC_TOKEN_PATH,
  createFakeOidc,
  type FakeOidc,
  type FakeOidcAlg,
  type FakeOidcAuthorizeRequest,
  type FakeOidcFailureKinds,
  type FakeOidcOptions,
  type FakeOidcStep,
  type FakeOidcUrls,
  type FakeOidcUser,
  type IdTokenFault,
} from "./fake-oidc.js";
export { FetchGuardError, guardFetch, installFetchGuard, isLoopbackHost } from "./fetch-guard.js";
export { DEFAULT_CLOCK_START, clockFunction, createMemoryClock, type MemoryClock } from "./clock.js";
export { type FailingSigner, createFailingSigner } from "./failing-signer.js";
export { type TestConfig, type TestConfigOptions, createTestConfig } from "./test-config.js";
