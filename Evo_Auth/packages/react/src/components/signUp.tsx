// SPDX-License-Identifier: MIT
// SignUp (ARC-0104, REQ-0170, PRD/mockups/REQ-0170.html, states B1 to B9): an address and a password, the password's
// rules as the person types, the reason a password is refused, then the code step that verifies the address and signs
// the person in. It renders once the provider has loaded and nobody is signed in, and only while publicConfig says both
// emailAuth.password and emailAuth.signUp are on; otherwise nothing, as /email/sign-up is not mounted then.
//
// The server answers a sign-up the same way for every address it takes: an address that already has an account gets an
// email saying so instead of a code, and the screen moves to the code step either way.
//
// The password: held in the form's state while the form is shown. While the code step is shown it is kept in a ref, so
// "Send a new code" can ask again (the sign-up route is the only one that sends a sign-up code, and it takes the
// password); the ref is cleared when the person goes back to the form, when the step finishes and when the component
// unmounts. It is never logged, stored or put in an address.

import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";

import { ROOT_CLASS, usePartClass, useVariablesRef } from "../appearance/index.js";
import { navigation } from "../controls/navigate.js";
import { isRelativeRedirect } from "../controls/redirect.js";
import { forgetAddress, looksLikeAddress, rememberAddress } from "../email/address.js";
import { type PasswordRefusal, signUpWithPassword } from "../email/password.js";
import { formatMessage, useLocalization } from "../localization/index.js";
import { useAuthContext } from "../provider/index.js";
import { EmailIcon } from "./emailIcons.js";
import { EmailCodeStep, Refusal } from "./emailSignIn.js";
import { Icon } from "./icons.js";
import { PasswordError, PasswordInput, PasswordRules, lengthOf, localRefusal, usePasswordPolicy } from "./passwordField.js";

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
  if (!isLoaded || isSignedIn || !publicConfig.emailAuth.password || !publicConfig.emailAuth.signUp) return null;
  const back = redirect !== undefined && isRelativeRedirect(redirect) ? redirect : null;
  const target = signInUrl ?? publicConfig.signInUrl;
  return <SignUpCard back={back} mounted={mounted} onSignIn={() => navigation.assign(target)} />;
}

export interface SignUpCardProps {
  /** Where a finished sign-up goes, or null for the page the user is on. */
  readonly back: string | null;
  readonly mounted: { readonly current: boolean };
  /** "Sign in" at the foot of the card. */
  readonly onSignIn: () => void;
}

/** The card itself, which SignIn also shows in place when it has no sign-up page to send the person to. */
export function SignUpCard({ back, mounted, onSignIn }: SignUpCardProps): ReactNode {
  const { publicConfig } = useAuthContext();
  const part = usePartClass();
  const text = useLocalization();
  const policy = usePasswordPolicy();
  const rootRef = useVariablesRef();
  const titleId = useId();
  const emailId = useId();
  const passwordId = useId();
  const rulesId = useId();
  const errorId = useId();
  const emailRef = useRef<HTMLInputElement | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const [address, setAddress] = useState("");
  const [password, setPassword] = useState("");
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
    const local = localRefusal(password, policy.minLength);
    if (local !== null) {
      setRefusal(local);
      passwordRef.current?.focus();
      return;
    }
    setRefusal(null);
    setSending(true);
    const result = await signUpWithPassword(publicConfig.basePath, typed, password);
    if (!mounted.current) return;
    setSending(false);
    if (result.ok) {
      rememberAddress(typed);
      pending.current = password;
      setPassword("");
      setCodeFor(typed);
      return;
    }
    if (result.error === "email_address") {
      setAddressError(true);
      emailRef.current?.focus();
    } else if (result.error === "password_too_short" || result.error === "password_too_long" || result.error === "password_breached") {
      setRefusal(result.error);
      passwordRef.current?.focus();
    } else setProblem(result.error === "rate_limited" ? text.emailRateLimited : text.emailSendFailed);
  };

  if (codeFor !== null) {
    return (
      <EmailCodeStep
        basePath={publicConfig.basePath}
        address={codeFor}
        back={back}
        linkOn={publicConfig.emailAuth.link}
        mounted={mounted}
        mode="sign-up"
        resend={async () => {
          const kept = pending.current;
          if (kept === null) return text.emailSendFailed;
          const again = await signUpWithPassword(publicConfig.basePath, codeFor, kept);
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

  const length = lengthOf(password);
  const appName = publicConfig.appName;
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
      <p data-evo-alt-line="">
        {text.signInPrompt}{" "}
        <button type="button" data-evo-text-button="" onClick={onSignIn}>
          {text.signInLink}
        </button>
      </p>
    </div>
  );
}
