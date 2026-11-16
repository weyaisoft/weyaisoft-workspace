// SPDX-License-Identifier: MIT
// SignIn's password screens (ARC-0104, REQ-0170, PRD/mockups/REQ-0170.html): the password step after the address
// (states A1 to A5) and the reset by an emailed code (C1 to C5). SignIn owns the address field and hands over to these.
//
// The password step: the address it is for, the password with "Forgot password?" on its label row, Sign in, and two
// compact controls under a rule, "Use a different address" and, with code or link sign-in on, "Email me a code". Every
// refused sign-in gets the one answer the server gives (a wrong password, an unknown address, a password not set or
// turned off), with the way to a reset in its sentence, since a reset is the way back for a turned-off password.
//
// The reset: the address, then the code and the new password on one step, then "Password saved" with the browser signed
// in and every other session of the user ended. The server says the same whatever the address, so the step does too. A
// wrong code and a refused password each use one of the code's five tries; the fifth voids the code.
//
// Passwords: held in this screen's own state only while it is shown, cleared once it succeeds, never logged, stored or
// put in an address. The address field keeps autocomplete="username" so a password manager files the pair.
//
// Usernames (review 18 sections 7 and 12 point 8): the card's field leads here with a name as well as an address. The
// step then signs in by POST /username/sign-in, shows the name in the who-row, hides "Email me a code" and hands a
// password manager the name. While usernames are on, the refusal is "That username, email address or password isn't
// right." for a name and an address alike, with "Forgot password?" still beside the field. "Forgot password?" from a
// name opens the reset with the field empty, under "Enter the email address for your account."

import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";

import { usePartClass } from "../appearance/index.js";
import { navigation } from "../controls/navigate.js";
import { currentRedirect } from "../controls/redirect.js";
import { EMAIL_LIFETIME_MS, looksLikeAddress } from "../email/address.js";
import { type PasswordRefusal, completePasswordReset, requestPasswordReset, signInWithPassword, signInWithUsername } from "../email/password.js";
import { formatMessage, useLocalization } from "../localization/index.js";
import type { PendingStep } from "../secondFactor/api.js";
import { EmailIcon } from "./emailIcons.js";
import { CODE_LENGTH, CODE_TRIES, CardFrame, CodeField, Refusal, StepFoot, withAddress } from "./emailSignIn.js";
import { Icon } from "./icons.js";
import { useSecondStepHandoff } from "./stepHandoff.js";
import { PasswordError, PasswordInput, PasswordRules, lengthOf, localRefusal, usePasswordPolicy } from "./passwordField.js";

/** The address or username the step is for: the landing's who-row, at the top of the card. */
function WhoRow({ address, username = false }: { readonly address: string; readonly username?: boolean }): ReactNode {
  return (
    <div data-evo-who="">
      <span data-evo-who-mark="" aria-hidden="true">
        {username ? <Icon name="user" size={14} /> : <EmailIcon name="mail" size={14} />}
      </span>
      <b>{address}</b>
    </div>
  );
}

export interface PasswordStepProps {
  readonly basePath: string;
  /** The address typed on the card, or the username when `username` is true. */
  readonly address: string;
  /** The card's field held a username: the step signs in by name (ARC-0136). */
  readonly username?: boolean;
  /** Usernames are on: the refusal names a username as well as an address. */
  readonly usernames?: boolean;
  /** Where a finished sign-in goes, or null for the page the user is on. */
  readonly back: string | null;
  /** The footer's second control: "Email me a code" with codes on, "Email me a link" with only links on, or none. */
  readonly other: "code" | "link" | null;
  readonly mounted: { readonly current: boolean };
  readonly onBack: () => void;
  readonly onForgot: () => void;
  /** Asks for a code or link for the same address; resolves with the refusal to show, or null once the card moved on. */
  readonly onEmailMe: () => Promise<string | null>;
}

type StepRefusal = "refused" | "limited" | "failed" | "other";

/** The password step: one generic refusal for every cause, and the way to a reset beside the field and in the refusal. */
export function PasswordStep({ basePath, address, username = false, usernames = false, back, other, mounted, onBack, onForgot, onEmailMe }: PasswordStepProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const fieldId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [password, setPassword] = useState("");
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<StepRefusal | null>(null);
  const [otherRefusal, setOtherRefusal] = useState<string | null>(null);
  const handoff = useSecondStepHandoff();
  const held = checking || sending;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (held) return;
    if (password === "") {
      inputRef.current?.focus();
      return;
    }
    setChecking(true);
    setRefusal(null);
    setOtherRefusal(null);
    const result = username ? await signInWithUsername(basePath, address, password) : await signInWithPassword(basePath, address, password);
    if (!mounted.current) return;
    if (result.ok) {
      setPassword("");
      if (result.secondFactor !== undefined) {
        handoff(result.secondFactor);
        return;
      }
      // The button keeps waiting until the browser leaves.
      navigation.assign(back ?? currentRedirect() ?? "/");
      return;
    }
    setChecking(false);
    setRefusal(result.error === "rate_limited" ? "limited" : result.error === "failed" ? "failed" : "refused");
    inputRef.current?.focus();
  };

  const emailMe = async (): Promise<void> => {
    if (held) return;
    setSending(true);
    setRefusal(null);
    const problem = await onEmailMe();
    if (!mounted.current) return;
    setSending(false);
    setOtherRefusal(problem);
  };

  // The way to a reset sits in the sentence where {reset} is, or after it when a translation leaves the placeholder out.
  const at = text.passwordRefused.indexOf("{reset}");
  const before = at < 0 ? `${text.passwordRefused} ` : text.passwordRefused.slice(0, at);
  const after = at < 0 ? "" : text.passwordRefused.slice(at + "{reset}".length);
  const refusalLine =
    otherRefusal !== null ? (
      <Refusal text={otherRefusal} />
    ) : refusal === "refused" && usernames ? (
      <Refusal text={text.usernameSignInRefused} />
    ) : refusal === "refused" ? (
      <p role="alert" className={part("message")} data-evo-refusal="">
        <Icon name="alertCircle" />
        <span>
          {before}
          <button type="button" data-evo-inline-link="" onClick={onForgot}>
            {text.passwordRefusedReset}
          </button>
          {after}
        </span>
      </p>
    ) : (
      <Refusal text={refusal === "limited" ? text.passwordRateLimited : refusal === "failed" ? text.signInFailed : null} />
    );

  return (
    <CardFrame titleId={titleId}>
      <div className={part("header")}>
        <h2 id={titleId} className={part("title")}>
          {text.passwordStepTitle}
        </h2>
      </div>
      <WhoRow address={address} username={username} />
      {refusalLine}
      <form data-evo-password-form="" noValidate onSubmit={(event) => void submit(event)}>
        {username ? (
          <input type="text" name="username" autoComplete="username" value={address} readOnly hidden />
        ) : (
          <input type="email" name="email" autoComplete="username" value={address} readOnly hidden />
        )}
        <div className={part("field")}>
          <div data-evo-label-row="">
            <label className={part("fieldLabel")} htmlFor={fieldId}>
              {text.passwordLabel}
            </label>
            <button type="button" data-evo-text-button="" onClick={onForgot}>
              {text.forgotPassword}
            </button>
          </div>
          <PasswordInput id={fieldId} inputRef={inputRef} value={password} onChange={setPassword} autoComplete="current-password" invalid={refusal === "refused"} readOnly={checking} />
        </div>
        <button type="submit" className={part("button")} data-evo-kind="primary" data-evo-size="lg" aria-disabled={held ? true : undefined} aria-busy={checking ? true : undefined}>
          {checking ? <Icon name="spinner" size={14} /> : null}
          {checking ? text.emailSigningIn : text.emailSignIn}
        </button>
      </form>
      <StepFoot
        backText={usernames ? text.usernameDifferentEntry : text.emailDifferentAddress}
        onBack={onBack}
        right={
          other === null ? null : (
            <button type="button" data-evo-text-button="" aria-disabled={held ? true : undefined} aria-busy={sending ? true : undefined} onClick={() => void emailMe()}>
              {sending ? <Icon name="spinner" size={14} /> : <EmailIcon name="mail" size={14} />}
              {other === "code" ? text.emailMeCode : text.emailMeLink}
            </button>
          )
        }
      />
    </CardFrame>
  );
}

export interface PasswordResetProps {
  readonly basePath: string;
  /** The address the person typed on the card, offered again in the field; empty after a username. */
  readonly address: string;
  /** The password step was reached with a username: the first step asks for the account's address. */
  readonly fromUsername?: boolean;
  /** Where "Continue" goes once the password is saved, or null for the page the user is on. */
  readonly back: string | null;
  readonly appName: string | null;
  readonly mounted: { readonly current: boolean };
  /** Back to the sign-in card. */
  readonly onLeave: () => void;
}

type ResetPhase = "ask" | "code" | "done";
type CodeState = "typing" | "saving" | "wrong" | "void" | "expired";

/** The reset: ask for the address, then the code and the new password, then the saved state. */
export function PasswordReset({ basePath, address: initial, fromUsername = false, back, appName, mounted, onLeave }: PasswordResetProps): ReactNode {
  const [phase, setPhase] = useState<ResetPhase>("ask");
  const [address, setAddress] = useState(initial);
  const handoff = useSecondStepHandoff();
  if (phase === "done") return <ResetDone back={back} appName={appName} />;
  if (phase === "code") {
    return <ResetCode basePath={basePath} address={address} appName={appName} mounted={mounted} onDifferent={() => setPhase("ask")} onSaved={(pending) => (pending === undefined ? setPhase("done") : handoff(pending, true))} />;
  }
  return (
    <ResetAsk
      basePath={basePath}
      initial={address}
      fromUsername={fromUsername}
      mounted={mounted}
      onLeave={onLeave}
      onSent={(typed) => {
        setAddress(typed);
        setPhase("code");
      }}
    />
  );
}

function ResetAsk({
  basePath,
  initial,
  fromUsername,
  mounted,
  onLeave,
  onSent,
}: {
  readonly basePath: string;
  readonly initial: string;
  readonly fromUsername: boolean;
  readonly mounted: { readonly current: boolean };
  readonly onLeave: () => void;
  readonly onSent: (address: string) => void;
}): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const fieldId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [address, setAddress] = useState(initial);
  const [invalid, setInvalid] = useState(false);
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (sending) return;
    const typed = address.trim();
    if (!looksLikeAddress(typed)) {
      setInvalid(true);
      inputRef.current?.focus();
      return;
    }
    setInvalid(false);
    setRefusal(null);
    setSending(true);
    const result = await requestPasswordReset(basePath, typed);
    if (!mounted.current) return;
    setSending(false);
    if (result.ok) {
      onSent(typed);
      return;
    }
    if (result.error === "email_address") {
      setInvalid(true);
      inputRef.current?.focus();
    } else setRefusal(result.error === "rate_limited" ? text.emailRateLimited : text.emailSendFailed);
  };

  return (
    <CardFrame titleId={titleId}>
      <div className={part("header")} data-evo-tight="">
        <h2 id={titleId} className={part("title")}>
          {text.resetTitle}
        </h2>
      </div>
      <p data-evo-lede="">{fromUsername ? text.resetLedeUsername : text.resetLede}</p>
      <Refusal text={refusal} />
      <form data-evo-password-form="" noValidate onSubmit={(event) => void submit(event)}>
        <div className={part("field")}>
          <label className={part("fieldLabel")} htmlFor={fieldId}>
            {text.emailLabel}
          </label>
          <span data-evo-input-icon="">
            <EmailIcon name="mail" />
            <input
              ref={inputRef}
              id={fieldId}
              className={part("input")}
              type="email"
              name="email"
              autoComplete="username"
              inputMode="email"
              spellCheck={false}
              placeholder={text.emailPlaceholder}
              value={address}
              readOnly={sending}
              aria-invalid={invalid ? true : undefined}
              aria-describedby={invalid ? `${fieldId}-help` : undefined}
              onChange={(event) => {
                setAddress(event.target.value);
                if (invalid) setInvalid(false);
              }}
            />
          </span>
          {invalid ? (
            <p className={part("fieldHelp")} id={`${fieldId}-help`} data-evo-error="">
              <Icon name="alertCircle" size={13} />
              <span>{text.emailInvalid}</span>
            </p>
          ) : null}
        </div>
        <button type="submit" className={part("button")} data-evo-kind="primary" data-evo-size="lg" aria-disabled={sending ? true : undefined} aria-busy={sending ? true : undefined}>
          {sending ? <Icon name="spinner" size={14} /> : null}
          {sending ? text.emailSendingCode : text.resetSend}
        </button>
      </form>
      <StepFoot backText={text.resetBack} onBack={onLeave} />
    </CardFrame>
  );
}

function ResetCode({
  basePath,
  address,
  appName,
  mounted,
  onDifferent,
  onSaved,
}: {
  readonly basePath: string;
  readonly address: string;
  readonly appName: string | null;
  readonly mounted: { readonly current: boolean };
  readonly onDifferent: () => void;
  readonly onSaved: (pending?: PendingStep) => void;
}): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const policy = usePasswordPolicy();
  const titleId = useId();
  const codeLabelId = useId();
  const codeErrorId = useId();
  const passwordId = useId();
  const rulesId = useId();
  const passwordErrorId = useId();
  const codeRef = useRef<HTMLInputElement | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const [digits, setDigits] = useState("");
  const [password, setPassword] = useState("");
  const [state, setState] = useState<CodeState>("typing");
  const [passwordRefusal, setPasswordRefusal] = useState<PasswordRefusal | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState(() => Date.now());
  const [resent, setResent] = useState(false);
  const [resending, setResending] = useState(false);
  const tries = useRef(0);
  const dead = state === "void" || state === "expired";
  const saving = state === "saving";

  useEffect(() => {
    codeRef.current?.focus();
  }, []);

  // A code is dead ten minutes after it was sent, whatever is typed.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (mounted.current) setState((now) => (now === "saving" || now === "void" ? now : "expired"));
    }, Math.max(0, sentAt + EMAIL_LIFETIME_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [sentAt, mounted]);

  // A try the server counted: the fifth voids the code, and a late one is dead anyway.
  const counted = (): CodeState => {
    tries.current += 1;
    return Date.now() >= sentAt + EMAIL_LIFETIME_MS ? "expired" : tries.current >= CODE_TRIES ? "void" : "typing";
  };

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (saving || dead) return;
    if (digits.length !== CODE_LENGTH) {
      codeRef.current?.focus();
      return;
    }
    const local = localRefusal(password, policy.minLength);
    if (local !== null) {
      setPasswordRefusal(local);
      passwordRef.current?.focus();
      return;
    }
    setState("saving");
    setRefusal(null);
    setPasswordRefusal(null);
    const result = await completePasswordReset(basePath, digits, password);
    if (!mounted.current) return;
    if (result.ok) {
      setPassword("");
      setDigits("");
      onSaved(result.secondFactor);
      return;
    }
    if (result.error === "refused") {
      setDigits("");
      const next = counted();
      setState(next === "typing" ? "wrong" : next);
      codeRef.current?.focus();
    } else if (result.error === "password_too_short" || result.error === "password_too_long" || result.error === "password_breached") {
      setPasswordRefusal(result.error);
      setState(counted());
      passwordRef.current?.focus();
    } else {
      setState("typing");
      setRefusal(result.error === "rate_limited" ? text.passwordRateLimited : text.passwordChangeFailed);
    }
  };

  const sendAgain = async (): Promise<void> => {
    if (resending || saving) return;
    setResending(true);
    const result = await requestPasswordReset(basePath, address);
    if (!mounted.current) return;
    setResending(false);
    if (!result.ok) {
      setRefusal(result.error === "rate_limited" ? text.emailRateLimited : text.emailSendFailed);
      return;
    }
    tries.current = 0;
    setRefusal(null);
    setSentAt(Date.now());
    setResent(true);
    setDigits("");
    setState("typing");
    codeRef.current?.focus();
  };

  const length = lengthOf(password);
  const lede = formatMessage(appName === null ? text.resetCodeSentNoApp : text.resetCodeSent, { app: appName ?? "" });
  const deadLine = state === "void" ? text.emailCodeVoid : state === "expired" ? text.emailCodeExpired : refusal;
  return (
    <CardFrame titleId={titleId}>
      <div className={part("header")} data-evo-tight="">
        <h2 id={titleId} className={part("title")}>
          {text.resetChooseTitle}
        </h2>
      </div>
      <p data-evo-lede="">{withAddress(lede, address)}</p>
      <Refusal text={deadLine} icon={state === "expired" ? "clock" : "alert"} />
      <form data-evo-password-form="" noValidate onSubmit={(event) => void submit(event)}>
        <input type="email" name="email" autoComplete="username" value={address} readOnly hidden />
        <div className={part("field")}>
          <label className={part("fieldLabel")} id={codeLabelId} htmlFor={`${codeLabelId}-input`}>
            {text.emailCodeLabel}
          </label>
          <CodeField
            labelId={codeLabelId}
            inputRef={codeRef}
            digits={digits}
            onDigits={(next) => {
              setDigits(next);
              if (state === "wrong" && next !== "") setState("typing");
            }}
            state={state === "wrong" ? "wrong" : dead || saving ? "held" : undefined}
            describedBy={state === "wrong" ? codeErrorId : undefined}
          />
          {state === "wrong" ? (
            <p className={part("fieldHelp")} id={codeErrorId} data-evo-error="" role="alert">
              <Icon name="alertCircle" size={13} />
              <span>{text.emailCodeWrong}</span>
            </p>
          ) : null}
        </div>
        <div className={part("field")}>
          <label className={part("fieldLabel")} htmlFor={passwordId}>
            {text.newPasswordLabel}
          </label>
          <PasswordInput
            id={passwordId}
            inputRef={passwordRef}
            value={password}
            onChange={(next) => {
              setPassword(next);
              setPasswordRefusal(null);
            }}
            autoComplete="new-password"
            invalid={passwordRefusal !== null}
            readOnly={dead || saving}
            describedBy={passwordRefusal === null ? rulesId : `${rulesId} ${passwordErrorId}`}
          />
          <PasswordRules id={rulesId} length={length} policy={policy} refusal={passwordRefusal} />
          <PasswordError id={passwordErrorId} refusal={passwordRefusal} length={length} policy={policy} />
        </div>
        {dead ? (
          <button type="button" className={part("button")} data-evo-kind="primary" data-evo-size="lg" aria-disabled={resending ? true : undefined} aria-busy={resending ? true : undefined} onClick={() => void sendAgain()}>
            {resending ? <Icon name="spinner" size={14} /> : <EmailIcon name="mail" size={14} />}
            {resending ? text.emailSendingCode : text.emailResendCode}
          </button>
        ) : (
          <button type="submit" className={part("button")} data-evo-kind="primary" data-evo-size="lg" aria-disabled={saving ? true : undefined} aria-busy={saving ? true : undefined}>
            {saving ? <Icon name="spinner" size={14} /> : null}
            {saving ? text.savingPassword : text.savePassword}
          </button>
        )}
      </form>
      <StepFoot
        backText={text.emailDifferentAddress}
        onBack={onDifferent}
        right={
          dead ? null : resent && !resending && refusal === null ? (
            <span role="status" data-evo-sent-note="">
              <Icon name="check" size={14} />
              {text.emailCodeResent}
            </span>
          ) : (
            <button type="button" data-evo-text-button="" aria-disabled={resending || saving ? true : undefined} onClick={() => void sendAgain()}>
              {text.emailResendCode}
            </button>
          )
        }
      />
    </CardFrame>
  );
}

function ResetDone({ back, appName }: { readonly back: string | null; readonly appName: string | null }): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    buttonRef.current?.focus();
  }, []);

  return (
    <CardFrame titleId={titleId} landing>
      <span data-evo-halo="success" aria-hidden="true">
        <Icon name="checkCircle" size={20} />
      </span>
      <h2 id={titleId} className={part("title")}>
        {text.resetDoneTitle}
      </h2>
      <p>{appName === null ? text.resetDoneBodyNoApp : formatMessage(text.resetDoneBody, { app: appName })}</p>
      <ul data-evo-sent-facts="">
        <li>
          <Icon name="laptop" />
          <span>{text.resetDoneOthers}</span>
        </li>
      </ul>
      <button ref={buttonRef} type="button" className={part("button")} data-evo-kind="primary" data-evo-size="lg" onClick={() => navigation.assign(back ?? currentRedirect() ?? "/")}>
        {appName === null ? text.resetContinueNoApp : formatMessage(text.resetContinue, { app: appName })}
      </button>
    </CardFrame>
  );
}
