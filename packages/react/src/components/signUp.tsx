// SPDX-License-Identifier: MIT
// SignUp (ARC-0104, REQ-0170, PRD/mockups/REQ-0170.html, states B1 to B9): an address and a password, the password's
// rules as the person types, the reason a password is refused, then the code step that verifies the address and signs
// the person in. It renders once the provider has loaded and nobody is signed in, and only while publicConfig says
// emailAuth.signUp is on with emailAuth.password or passkeySignUp; otherwise nothing, as neither sign-up is mounted then.
//
// With passkeySignUp on (ARC-0130, REQ-0194) the card starts at S1, an address and "Continue with a passkey"; S2 is the
// shared code step with its own words, S3 and S4 name the passkey and wait for the browser (passkeySignUp.tsx). With
// passwords on too, "Use a password instead" and "Use a passkey instead" switch between the two, keeping the address.
//
// The server answers a sign-up the same way for every address it takes: an address that already has an account gets an
// email saying so instead of a code, and the screen moves to the code step either way.
//
// The password: held in the form's state while the form is shown. While the code step is shown it is kept in a ref, so
// "Send a new code" can ask again (the sign-up route is the only one that sends a sign-up code, and it takes the
// password); the ref is cleared when the person goes back to the form, when the step finishes and when the component
// unmounts. It is never logged, stored or put in an address.
//
// Usernames (review 18 section 7 and section 12 points 7 and 11; ARC-0141): while publicConfig.usernames is on, the
// password form has "Username (optional)" between the address and the password, with the rule's hint. A blank field
// sends no username. The card trims and lower-cases what was typed and checks the rule before asking, so a name the rule
// refuses is answered under the field and nothing is sent; the reserved list is the server's, and its refusal shows in
// the same place. No answer before the code says whether a name is taken: the code step, the link's page or the second
// step shows state U1 when the completion says so. The passkey form has no field.

import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";

import { ROOT_CLASS, usePartClass, useVariablesRef } from "../appearance/index.js";
import { navigation } from "../controls/navigate.js";
import { isRelativeRedirect } from "../controls/redirect.js";
import { forgetAddress, looksLikeAddress, rememberAddress } from "../email/address.js";
import { type PasswordRefusal, type SignUpUsernameRefusal, signUpWithPassword } from "../email/password.js";
import { isUsername, normalizeUsername } from "../email/username.js";
import { formatMessage, useLocalization } from "../localization/index.js";
import { type PasskeySignUpRefusal, provePasskeySignUpCode, startPasskeySignUp } from "../passkeys/api.js";
import { useAuthContext } from "../provider/index.js";
import { EmailIcon } from "./emailIcons.js";
import { type CodeCheck, EmailCodeStep, Refusal } from "./emailSignIn.js";
import { Icon } from "./icons.js";
import { PasskeyNameStep } from "./passkeySignUp.js";
import { PasswordError, PasswordInput, PasswordRules, lengthOf, localRefusal, usePasswordPolicy } from "./passwordField.js";
import { waitMinutes } from "./secondFactorParts.js";

export interface SignUpProps {
  /** Where to land once the account is made. Default: the page the user is on. */
  readonly redirect?: string;
  /** Where "Sign in" goes. Default: publicConfig.signInUrl. */
  readonly signInUrl?: string;
}

/** The sign-up card on a page of its own. */
export function SignUp({ redirect, signInUrl }: SignUpProps): ReactNode {
  const { isLoaded, isSignedIn, publicConfig } = useAuthContext();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  if (!isLoaded || isSignedIn || !signUpOffered(publicConfig)) return null;
  const back = redirect !== undefined && isRelativeRedirect(redirect) ? redirect : null;
  const target = signInUrl ?? publicConfig.signInUrl;
  return <SignUpCard back={back} mounted={mounted} onSignIn={() => navigation.assign(target)} />;
}

/** Whether a sign-up is offered: (password || passkeySignUp) && signUp (review 17 section 12 point 9). */
export function signUpOffered(config: { readonly emailAuth: { readonly password: boolean; readonly signUp: boolean }; readonly passkeySignUp: boolean }): boolean {
  return (config.emailAuth.password || config.passkeySignUp) && config.emailAuth.signUp;
}

export interface SignUpCardProps {
  /** Where a finished sign-up goes, or null for the page the user is on. */
  readonly back: string | null;
  readonly mounted: { readonly current: boolean };
  /** "Sign in" at the foot of the card. */
  readonly onSignIn: () => void;
  /** name: open at S3, after the landing of a passkey sign-up's link has proved the address. */
  readonly start?: "name";
}

/** Where passkey sign-up stands: S2, the code, or S3, the passkey's name; null for S1. */
type PasskeyStep = { readonly kind: "code"; readonly address: string } | { readonly kind: "name" };

/** The card itself, which SignIn also shows in place when it has no sign-up page to send the person to. */
export function SignUpCard({ back, mounted, onSignIn, start }: SignUpCardProps): ReactNode {
  const { publicConfig } = useAuthContext();
  const passkeyOn = publicConfig.passkeySignUp;
  const passwordOn = publicConfig.emailAuth.password;
  const usernamesOn = publicConfig.usernames && passwordOn;
  const [method, setMethod] = useState<"passkey" | "password">(passkeyOn ? "passkey" : "password");
  const [passkeyStep, setPasskeyStep] = useState<PasskeyStep | null>(start === "name" ? { kind: "name" } : null);
  const part = usePartClass();
  const text = useLocalization();
  const policy = usePasswordPolicy();
  const rootRef = useVariablesRef();
  const titleId = useId();
  const emailId = useId();
  const passwordId = useId();
  const rulesId = useId();
  const errorId = useId();
  const usernameId = useId();
  const emailRef = useRef<HTMLInputElement | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const usernameRef = useRef<HTMLInputElement | null>(null);
  const [address, setAddress] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [usernameRefusal, setUsernameRefusal] = useState<SignUpUsernameRefusal | null>(null);
  // The name sent with the sign-up (lower-cased), for "Send a new code" and for U1; null when none was chosen.
  const [chosen, setChosen] = useState<string | null>(null);
  const [addressError, setAddressError] = useState(false);
  const [refusal, setRefusal] = useState<PasswordRefusal | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [codeFor, setCodeFor] = useState<string | null>(null);
  // The password while the code step is shown, for "Send a new code" only.
  const pending = useRef<string | null>(null);

  useEffect(
    () => () => {
      pending.current = null;
    },
    [],
  );

  // The wait of a refused request, as the second-step screens put it: whole minutes, at least one.
  const waitLine = (refusal: PasskeySignUpRefusal): string => formatMessage(text.passkeySignUpWait, { minutes: String(waitMinutes(refusal.retryAfterSeconds ?? 60)) });

  const submitPasskey = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (sending) return;
    const typed = address.trim();
    if (!looksLikeAddress(typed)) {
      setAddressError(true);
      emailRef.current?.focus();
      return;
    }
    setAddressError(false);
    setProblem(null);
    setSending(true);
    const result = await startPasskeySignUp(publicConfig.basePath, typed);
    if (!mounted.current) return;
    setSending(false);
    if (result.ok) {
      rememberAddress(typed);
      setPasskeyStep({ kind: "code", address: typed });
      return;
    }
    if (result.error === "email_address") {
      setAddressError(true);
      emailRef.current?.focus();
    } else setProblem(result.error === "rate_limited" ? waitLine(result) : text.emailSendFailed);
  };

  // S2's Continue: the code proves the address, and the card goes on to S3.
  const checkCode = async (code: string): Promise<CodeCheck> => {
    const result = await provePasskeySignUpCode(publicConfig.basePath, code);
    if (result.ok) {
      if (mounted.current) setPasskeyStep({ kind: "name" });
      return "accepted";
    }
    switch (result.error) {
      case "wrong_code":
        return "wrong";
      case "too_many_attempts":
        return "void";
      case "expired":
        return "expired";
      case "rate_limited":
        return { refusal: waitLine(result) };
      default:
        return { refusal: text.signInFailed };
    }
  };

  const restartPasskey = (): void => {
    forgetAddress();
    setPasskeyStep(null);
  };

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (sending) return;
    const typed = address.trim();
    if (!looksLikeAddress(typed)) {
      setAddressError(true);
      emailRef.current?.focus();
      return;
    }
    setAddressError(false);
    setProblem(null);
    // A blank field sends no username; anything else is trimmed, lower-cased and checked against the rule first.
    const name = usernamesOn && username.trim() !== "" ? normalizeUsername(username.trim()) : null;
    if (name !== null && !isUsername(name)) {
      setUsernameRefusal("username_invalid");
      usernameRef.current?.focus();
      return;
    }
    setUsernameRefusal(null);
    const local = localRefusal(password, policy.minLength);
    if (local !== null) {
      setRefusal(local);
      passwordRef.current?.focus();
      return;
    }
    setRefusal(null);
    setSending(true);
    const result = await signUpWithPassword(publicConfig.basePath, typed, password, name ?? undefined);
    if (!mounted.current) return;
    setSending(false);
    if (result.ok) {
      rememberAddress(typed, name ?? undefined);
      pending.current = password;
      setPassword("");
      setChosen(name);
      setCodeFor(typed);
      return;
    }
    if (result.error === "email_address") {
      setAddressError(true);
      emailRef.current?.focus();
    } else if (result.error === "username_invalid" || result.error === "username_reserved") {
      setUsernameRefusal(result.error);
      usernameRef.current?.focus();
    } else if (result.error === "password_too_short" || result.error === "password_too_long" || result.error === "password_breached") {
      setRefusal(result.error);
      passwordRef.current?.focus();
    } else setProblem(result.error === "rate_limited" ? text.emailRateLimited : text.emailSendFailed);
  };

  if (passkeyStep?.kind === "name") {
    return <PasskeyNameStep basePath={publicConfig.basePath} back={back} mounted={mounted} onRestart={restartPasskey} onSignIn={onSignIn} />;
  }
  if (passkeyStep?.kind === "code") {
    const sentTo = passkeyStep.address;
    return (
      <EmailCodeStep
        basePath={publicConfig.basePath}
        address={sentTo}
        back={back}
        linkOn={publicConfig.emailAuth.link}
        mounted={mounted}
        mode="passkey-sign-up"
        check={checkCode}
        resend={async () => {
          // A new start for the address: its new row voids the old one, and a new code and link are sent.
          const again = await startPasskeySignUp(publicConfig.basePath, sentTo);
          if (again.ok) return null;
          return again.error === "rate_limited" ? waitLine(again) : text.emailSendFailed;
        }}
        onBack={restartPasskey}
      />
    );
  }

  if (codeFor !== null) {
    return (
      <EmailCodeStep
        basePath={publicConfig.basePath}
        address={codeFor}
        back={back}
        linkOn={publicConfig.emailAuth.link}
        mounted={mounted}
        mode="sign-up"
        {...(chosen === null ? {} : { chosenUsername: chosen })}
        resend={async () => {
          const kept = pending.current;
          if (kept === null) return text.emailSendFailed;
          const again = await signUpWithPassword(publicConfig.basePath, codeFor, kept, chosen ?? undefined);
          if (again.ok) return null;
          return again.error === "rate_limited" ? text.emailRateLimited : text.emailSendFailed;
        }}
        onBack={() => {
          pending.current = null;
          forgetAddress();
          setCodeFor(null);
        }}
      />
    );
  }

  const appName = publicConfig.appName;
  const switchLine = (label: string, to: "passkey" | "password"): ReactNode => (
    <p data-evo-alt-line="">
      <button
        type="button"
        data-evo-text-button=""
        aria-disabled={sending ? true : undefined}
        onClick={() => {
          if (sending) return;
          setAddressError(false);
          setProblem(null);
          setRefusal(null);
          setUsernameRefusal(null);
          setMethod(to);
        }}
      >
        {label}
      </button>
    </p>
  );
  const signInLine = (
    <p data-evo-alt-line="">
      {text.signInPrompt}{" "}
      <button type="button" data-evo-text-button="" onClick={onSignIn}>
        {text.signInLink}
      </button>
    </p>
  );

  if (passkeyOn && (method === "passkey" || !passwordOn)) {
    const lede = passwordOn
      ? appName === null
        ? text.passkeySignUpLedeEitherNoApp
        : formatMessage(text.passkeySignUpLedeEither, { app: appName })
      : appName === null
        ? text.passkeySignUpLedeNoApp
        : formatMessage(text.passkeySignUpLede, { app: appName });
    return (
      <div ref={rootRef} className={`${ROOT_CLASS} ${part("card")}`} role="group" aria-labelledby={titleId}>
        <div className={part("header")} data-evo-tight="">
          <h2 id={titleId} className={part("title")}>
            {text.signUpTitle}
          </h2>
        </div>
        <p data-evo-lede="">{lede}</p>
        <Refusal text={problem} />
        <form data-evo-passkey-form="" noValidate onSubmit={(event) => void submitPasskey(event)}>
          <div className={part("field")}>
            <label className={part("fieldLabel")} htmlFor={emailId}>
              {text.emailLabel}
            </label>
            <span data-evo-input-icon="">
              <EmailIcon name="mail" />
              <input
                ref={emailRef}
                id={emailId}
                className={part("input")}
                type="email"
                name="email"
                autoComplete="username"
                inputMode="email"
                spellCheck={false}
                placeholder={text.emailPlaceholder}
                value={address}
                readOnly={sending}
                aria-invalid={addressError ? true : undefined}
                aria-describedby={addressError ? `${emailId}-help` : undefined}
                onChange={(event) => {
                  setAddress(event.target.value);
                  if (addressError) setAddressError(false);
                }}
              />
            </span>
            {addressError ? (
              <p className={part("fieldHelp")} id={`${emailId}-help`} data-evo-error="">
                <Icon name="alertCircle" size={13} />
                <span>{text.emailInvalid}</span>
              </p>
            ) : null}
          </div>
          <button type="submit" className={part("button")} data-evo-kind="primary" data-evo-size="lg" aria-disabled={sending ? true : undefined} aria-busy={sending ? true : undefined}>
            {sending ? <Icon name="spinner" size={14} /> : <Icon name="passkey" size={14} />}
            {sending ? text.emailSendingCode : text.continueWithPasskey}
          </button>
        </form>
        <p data-evo-hint="">
          <Icon name="passkey" />
          <span>{text.passkeySignUpHint}</span>
        </p>
        {passwordOn ? switchLine(text.usePasswordInstead, "password") : null}
        {signInLine}
      </div>
    );
  }

  const length = lengthOf(password);
  return (
    <div ref={rootRef} className={`${ROOT_CLASS} ${part("card")}`} role="group" aria-labelledby={titleId}>
      <div className={part("header")} data-evo-tight="">
        <h2 id={titleId} className={part("title")}>
          {text.signUpTitle}
        </h2>
      </div>
      <p data-evo-lede="">{appName === null ? text.signUpLedeNoApp : formatMessage(text.signUpLede, { app: appName })}</p>
      <Refusal text={problem} />
      <form data-evo-password-form="" noValidate onSubmit={(event) => void submit(event)}>
        <div className={part("field")}>
          <label className={part("fieldLabel")} htmlFor={emailId}>
            {text.emailLabel}
          </label>
          <span data-evo-input-icon="">
            <EmailIcon name="mail" />
            <input
              ref={emailRef}
              id={emailId}
              className={part("input")}
              type="email"
              name="email"
              autoComplete="username"
              inputMode="email"
              spellCheck={false}
              placeholder={text.emailPlaceholder}
              value={address}
              readOnly={sending}
              aria-invalid={addressError ? true : undefined}
              aria-describedby={addressError ? `${emailId}-help` : undefined}
              onChange={(event) => {
                setAddress(event.target.value);
                if (addressError) setAddressError(false);
              }}
            />
          </span>
          {addressError ? (
            <p className={part("fieldHelp")} id={`${emailId}-help`} data-evo-error="">
              <Icon name="alertCircle" size={13} />
              <span>{text.emailInvalid}</span>
            </p>
          ) : null}
        </div>
        {usernamesOn ? (
          <div className={part("field")}>
            <label className={part("fieldLabel")} htmlFor={usernameId}>
              {text.usernameOptionalLabel}
            </label>
            <span data-evo-input-icon="">
              <Icon name="user" />
              <input
                ref={usernameRef}
                id={usernameId}
                className={part("input")}
                type="text"
                name="new-username"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={username}
                readOnly={sending}
                aria-invalid={usernameRefusal !== null ? true : undefined}
                aria-describedby={`${usernameId}-help`}
                onChange={(event) => {
                  setUsername(event.target.value);
                  if (usernameRefusal !== null) setUsernameRefusal(null);
                }}
              />
            </span>
            {usernameRefusal !== null ? (
              <p className={part("fieldHelp")} id={`${usernameId}-help`} data-evo-error="" role="alert">
                <Icon name="alertCircle" size={13} />
                <span>{usernameRefusal === "username_reserved" ? text.usernameReserved : text.usernameInvalid}</span>
              </p>
            ) : (
              <p className={part("fieldHelp")} id={`${usernameId}-help`}>
                <span>{text.usernameHint}</span>
              </p>
            )}
          </div>
        ) : null}
        <div className={part("field")}>
          <label className={part("fieldLabel")} htmlFor={passwordId}>
            {text.passwordLabel}
          </label>
          <PasswordInput
            id={passwordId}
            inputRef={passwordRef}
            value={password}
            onChange={(next) => {
              setPassword(next);
              setRefusal(null);
            }}
            autoComplete="new-password"
            invalid={refusal !== null}
            readOnly={sending}
            describedBy={refusal === null ? rulesId : `${rulesId} ${errorId}`}
          />
          <PasswordRules id={rulesId} length={length} policy={policy} refusal={refusal} />
          <PasswordError id={errorId} refusal={refusal} length={length} policy={policy} />
        </div>
        <button type="submit" className={part("button")} data-evo-kind="primary" data-evo-size="lg" aria-disabled={sending ? true : undefined} aria-busy={sending ? true : undefined}>
          {sending ? <Icon name="spinner" size={14} /> : null}
          {sending ? text.creatingAccount : text.createAccount}
        </button>
      </form>
      {passkeyOn ? switchLine(text.usePasskeyInstead, "passkey") : null}
      {signInLine}
    </div>
  );
}
