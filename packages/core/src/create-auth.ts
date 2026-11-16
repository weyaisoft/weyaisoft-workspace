// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0015 REQ-0017 REQ-0018 REQ-0033 REQ-0044 REQ-0057 REQ-0081 REQ-0090 ARC-0010 ARC-0026 IMP-0013
// createAuth (ARC-0004): called once, with the config validateConfig returned, the auth-role secrets object and an
// optional { logger, clock }. It does everything that needs no storage, once: it refuses a config the validator did
// not return and a configured provider whose credentials the environment lacks, builds the cookie jar, the token
// verifier over the public set and the JWKS body, and arranges the keys derived from the master secret. Storage
// arrives only with each request, as the handler's second argument. createAuth returns { handler } and
// sendEmailChallenge, the email job a host runs when a scheduled sendEmailChallenge job comes due (review 15 section 5).

import { type AuthConfig, isValidatedConfig } from "./config/index.js";
import { createCookies } from "./cookies/index.js";
import {
  deriveClientAddressKey,
  deriveEmailChallengeKey,
  deriveSignInChallengeKey,
  deriveOAuthFlowKey,
  deriveRefreshMacKey,
  deriveSecondFactorSecretKey,
} from "./crypto/keys.js";
import { type EmailJob, createEmailJob } from "./email/job.js";
import { type AuthHandler, type DerivedKeys, createHandler } from "./handler/index.js";
import { jwksBody, publicSetOf } from "./keys/index.js";
import { type Logger, createLogger } from "./log/index.js";
import { isEvoHubProvider } from "./providers/oidc.js";
import {
  type AuthSecrets,
  SecretsError,
  type SecretsIssue,
  bindHubClients,
  isAuthSecrets,
  providerCredentialNamesOf,
  unsetCredentialIssues,
} from "./secrets/index.js";
import { createAccessTokenVerifier } from "./tokens/index.js";

/** The optional third argument of createAuth. Neither member is a setting. */
export interface AuthExtras {
  /** Receives event names and reason codes only (ARC-0026). Console by default. */
  readonly logger?: Logger;
  /**
   * The time in milliseconds since the epoch, Date.now by default. It must be the clock the storage adapter's
   * transactions read, to within clockSkewSeconds.
   */
  readonly clock?: () => number;
}

/** What createAuth returns. */
export interface Auth {
  /** The one entry for the auth endpoints: handler(request, { storage, connectionAddress? }). */
  readonly handler: AuthHandler;
  /**
   * The email job (review 15 section 5): sendEmailChallenge(challengeId, { storage, sendEmail? }) decides whether the
   * challenge's address gets a message and, if so, makes the code and the link, writes their hashes and sends it. The
   * host runs it when a scheduled sendEmailChallenge job comes due, never from a request.
   */
  readonly sendEmailChallenge: EmailJob;
}

const CONFIG_REFUSED = "createAuth: config must be the object validateConfig returned";

function readExtras(extras: unknown): { logger: Logger; clock: () => number } {
  if (extras === undefined) return { logger: createLogger(), clock: Date.now };
  if (extras === null || typeof extras !== "object") throw new TypeError("createAuth: the third argument must be an object such as { logger, clock }");
  const { logger, clock } = extras as { readonly logger?: unknown; readonly clock?: unknown };
  if (logger !== undefined && typeof logger !== "function") throw new TypeError("createAuth: extras.logger must be a function");
  if (clock !== undefined && typeof clock !== "function") throw new TypeError("createAuth: extras.clock must be a function");
  return {
    // The given logger sits behind createLogger's checks, so it sees only checked names and cannot throw out.
    logger: logger === undefined ? createLogger() : createLogger(logger as Logger),
    clock: clock === undefined ? Date.now : (clock as () => number),
  };
}

/**
 * Asks the secrets object for every configured provider's credentials (ARC-0043), so they are read once, here, and
 * refuses in one SecretsError every provider whose two variables are both unset (naming both) or only half usable
 * (naming the missing or empty one), never a value. fromEnv has no config, so this is where the pair is required. A
 * provider the evoHub() preset made is asked nothing: it has no variables, and the handler gives it the app's origin
 * as its client id (ARC-0054). isEvoHubProvider decides that by function identity, never by the id. The credentials
 * are read through the object the handler reads them through, so a provider apple() made is asked for its own
 * variables (EVO_AUTH_APPLE_CLIENT_ID and EVO_AUTH_APPLE_PRIVATE_KEY).
 */
function requireProviderCredentials(config: AuthConfig, secrets: AuthSecrets): void {
  const issues: SecretsIssue[] = [];
  const bound = bindHubClients(secrets, config.providers, config.publicUrl);
  for (const provider of config.providers) {
    if (isEvoHubProvider(provider)) continue;
    try {
      if (bound.providerCredentials(provider.id) === null) issues.push(...unsetCredentialIssues(provider.id, providerCredentialNamesOf(provider)));
    } catch (error) {
      if (!(error instanceof SecretsError)) throw error;
      issues.push(...error.issues);
    }
  }
  if (issues.length > 0) throw new SecretsError(issues);
}

/**
 * Builds the auth endpoints. Checks, in this order and all at the call: config is an object validateConfig returned
 * (one generic TypeError, before any member of it is read); secrets is the auth-role object fromEnv made (a
 * SecretsError naming EVO_AUTH_SECRET); the optional third argument; every enabled provider's credentials (a
 * SecretsError naming the provider and its two variables); with emailAuth.password on, the password pepper (a
 * SecretsError naming EVO_AUTH_PASSWORD_PEPPER); with secondFactor.enabled on, the second-factor key (a SecretsError
 * naming EVO_AUTH_SECOND_FACTOR_KEY). A public set that does not read is refused here too.
 *
 * The refresh MAC key, the oauth cookie key and the client-address key are derived from the decoded master secret on
 * the first request, once, and every request shares that one promise. If the derivation fails, the request that met
 * it answers unavailable and the promise is dropped, so the next request derives again.
 */
export function createAuth(config: AuthConfig, secrets: AuthSecrets, extras?: AuthExtras): Auth {
  if (!isValidatedConfig(config)) throw new TypeError(CONFIG_REFUSED);
  if (!isAuthSecrets(secrets)) {
    throw new SecretsError([{ variable: "EVO_AUTH_SECRET", problem: 'createAuth needs the object fromEnv(env, "auth") returns' }]);
  }
  const { logger, clock } = readExtras(extras);
  requireProviderCredentials(config, secrets);
  // Passwords need their pepper (ARC-0098, ARC-0100): refused at start-up, naming the variable, never a value.
  const pepper = config.emailAuth.password ? secrets.passwordPepper() : null;
  if (config.emailAuth.password && pepper === null) {
    throw new SecretsError([{ variable: "EVO_AUTH_PASSWORD_PEPPER", problem: "is not set; emailAuth.password is true, so the password pepper must be set" }]);
  }

  // Two-step sign-in needs its own key (ARC-0111): refused at start-up, naming the variable, never a value. While
  // secondFactor.enabled is off nothing reads it.
  const secondFactorKey = config.secondFactor.enabled ? secrets.secondFactorKey() : null;
  if (config.secondFactor.enabled && secondFactorKey === null) {
    throw new SecretsError([
      { variable: "EVO_AUTH_SECOND_FACTOR_KEY", problem: "is not set; secondFactor.enabled is true, so the second-factor key must be set" },
    ]);
  }
  secondFactorKey?.fill(0);

  const publicSet = publicSetOf(secrets);
  // The email-challenge key is made only while an email setting is on (ARC-0095), or while two-step sign-in is, whose
  // notices go through the email job (ARC-0119).
  const emailRoutes = config.emailAuth.code || config.emailAuth.link || config.emailAuth.password || config.secondFactor.enabled;
  let derived: Promise<DerivedKeys> | undefined;
  const keys = (): Promise<DerivedKeys> => {
    if (derived !== undefined) return derived;
    const pending = (async (): Promise<DerivedKeys> => {
      const master = secrets.masterSecret();
      // The second factor's key comes from EVO_AUTH_SECOND_FACTOR_KEY, never from the master secret (ARC-0111), and, while
      // the key is rotated, a second one from EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS (ARC-0144); neither is read while
      // secondFactor.enabled is off.
      const factor = config.secondFactor.enabled ? secrets.secondFactorKey() : null;
      const previous = config.secondFactor.enabled ? secrets.secondFactorPreviousKey() : null;
      try {
        const [macKey, flowKey, addressKey, emailKey, secondFactorSecretKey, secondFactorPreviousKey, signInKey] = await Promise.all([
          deriveRefreshMacKey(master),
          deriveOAuthFlowKey(master),
          deriveClientAddressKey(master),
          emailRoutes ? deriveEmailChallengeKey(master) : undefined,
          factor === null ? undefined : deriveSecondFactorSecretKey(factor),
          factor === null || previous === null ? undefined : deriveSecondFactorSecretKey(previous),
          // The pending sign-in cookie's key, from the master secret (review 16 section 13 point 10).
          config.secondFactor.enabled ? deriveSignInChallengeKey(master) : undefined,
        ]);
        return Object.freeze({
          macKey,
          flowKey,
          addressKey,
          ...(emailKey === undefined ? {} : { emailKey }),
          ...(secondFactorSecretKey === undefined ? {} : { secondFactorSecretKey }),
          ...(secondFactorPreviousKey === undefined ? {} : { secondFactorPreviousKey }),
          ...(signInKey === undefined ? {} : { signInKey }),
        });
      } finally {
        master.fill(0);
        factor?.fill(0);
        previous?.fill(0);
      }
    })();
    derived = pending;
    pending.catch(() => {
      if (derived === pending) derived = undefined;
    });
    return pending;
  };

  const handler = createHandler(
    Object.freeze({
      config,
      secrets,
      logger,
      clock,
      cookies: createCookies(config),
      verifier: createAccessTokenVerifier(config, publicSet, { clock }),
      proxySecret: secrets.proxySecret(),
      jwks: jwksBody(publicSet),
      keys,
      pepper,
    }),
  );
  const sendEmailChallenge = createEmailJob({ config, logger, clock, emailKey: async () => (await keys()).emailKey ?? null });
  return Object.freeze({ handler, sendEmailChallenge });
}
