// SPDX-License-Identifier: MIT
// SignIn's email screens (ARC-0104, REQ-0163, PRD/mockups/REQ-0163.html): the step after the address, and the page a
// sign-in link opens. SignIn owns the address field on its card and hands over to these once a message is on its way.
//
// The code step (states B1 to B6, and B8 with only the code on): the address the code went to, six cells over one real
// input, Sign in, and two compact controls, "Use a different address" and "Send a new code". The server answers every
// failed code the same way, so the step tells a wrong code from a dead one by what it knows itself: the fifth refusal
// has voided the challenge (the server's limit of five tries), and a code is dead ten minutes after it was sent.
//
// The link-only step (B7): no code input, "we sent you a link", where and how long it works, and the same two controls.
//
// The link's page (C1 to C4): loading the page with evo_email_link shows a button and sends nothing; only the press
// sends the token, in the body of POST /email/verify-link, so a mail scanner that opens the link uses nothing up. SignIn
// takes the token out of the address bar on load (takeEmailLinkToken) and keeps it in memory only: it is never logged,
// stored or put in a URL the page goes to. A link opened in a browser that did not ask is refused by the server with
// its own reason, and the page says to open it where the address was entered.
//
// The address the person typed is kept in this browser's localStorage for the ten minutes a code or link lives, so the
// link's page, usually opened in a new tab, can name it (email/address.ts says when it is removed). Nothing else of the
// flow is kept.
//
// Passkey sign-up (ARC-0130) reuses the code step as its S2, with its own words and its own check of the code, and the
// link page's other-browser and dead-link cards for its landing.

import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";

import { ROOT_CLASS, usePartClass, useVariablesRef } from "../appearance/index.js";
import { navigation } from "../controls/navigate.js";
import { currentRedirect } from "../controls/redirect.js";
import { EMAIL_LIFETIME_MS, forgetAddress, recalledAddress, recalledUsername, rememberAddress } from "../email/address.js";
import { requestEmailSignIn, verifyEmailCode, verifyEmailLink } from "../email/api.js";
import { formatMessage, useLocalization } from "../localization/index.js";
import { searchWithoutMarker } from "../provider/browser.js";
import type { PendingStep } from "../secondFactor/api.js";
import { EmailIcon } from "./emailIcons.js";
import { useSecondStepHandoff } from "./stepHandoff.js";
import { Icon } from "./icons.js";
import { UsernameTakenStep } from "./usernameTaken.js";

/** The query parameter a sign-in link carries its token in. */
export const EMAIL_LINK_PARAM = "evo_email_link";
/** The tries the server allows one code before it voids the challenge. */
export const CODE_TRIES = 5;
export const CODE_LENGTH = 6;
// The token's shape as core writes it: 32 random bytes in base64url.
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Removes evo_email_link (or another link's parameter, such as passkey sign-up's) from the address bar, keeping
 * everything else and the history entry's state, and returns its token: the one value when it has the token's shape,
 * otherwise null. Null too when the address has none.
 */
export function takeEmailLinkToken(param: string = EMAIL_LINK_PARAM): string | null {
  const { pathname, search, hash } = window.location;
  const values = new URLSearchParams(search).getAll(param);
  if (values.length === 0) return null;
  const kept = searchWithoutMarker(search, param);
  window.history.replaceState(window.history.state, "", `${pathname}${kept ?? ""}${hash}`);
  const token = values.length === 1 ? (values[0] as string) : "";
  return TOKEN.test(token) ? token : null;
}

/**
 * The pending step with the taken username the page carries to state U1 after it, or the step as it is (ARC-0137). A
 * name taken but not recalled rides as null, so U1 still shows (review 18 section 15 A3).
 */
function withTakenUsername(pending: PendingStep, taken: { readonly username: string | null } | null): PendingStep {
  return taken === null ? pending : { ...pending, takenUsername: taken.username };
}

/** Where a finished sign-in goes: the card's own target, else the page the user is on. */
export function finish(back: string | null): void {
  forgetAddress();
  navigation.assign(back ?? currentRedirect() ?? "/");
}

/** The address in a sentence, as the mockup sets it: the sentence's text with the address in bold. */
export function withAddress(template: string, address: string): ReactNode {
  const at = template.indexOf("{address}");
  if (at < 0) return template;
  return (
    <>
      {template.slice(0, at)}
      <b>{address}</b>
      {template.slice(at + "{address}".length)}
    </>
  );
}

interface CardFrameProps {
  readonly titleId: string;
  readonly landing?: boolean;
  /** The wider card of two-step set-up and the backup codes. */
  readonly wide?: boolean;
  readonly children: ReactNode;
}

export function CardFrame({ titleId, landing, wide, children }: CardFrameProps): ReactNode {
  const part = usePartClass();
  const rootRef = useVariablesRef();
  return (
    <div ref={rootRef} className={`${ROOT_CLASS} ${part("card")}`} role="group" aria-labelledby={titleId} data-evo-landing={landing === true ? "" : undefined} data-evo-wide={wide === true ? "" : undefined}>
      {children}
    </div>
  );
}

export function Refusal({ text, icon = "alert" }: { readonly text: string | null; readonly icon?: "alert" | "clock" }): ReactNode {
  const part = usePartClass();
  if (text === null) return null;
  return (
    <p role="alert" className={part("message")} data-evo-refusal="">
      {icon === "clock" ? <EmailIcon name="clock" /> : <Icon name="alertCircle" />}
      <span>{text}</span>
    </p>
  );
}

/** The foot of a step: back to the address on the left, and the resend control or its confirmation on the right. */
export function StepFoot({
  backText,
  onBack,
  right,
}: {
  readonly backText: string;
  readonly onBack: () => void;
  readonly right?: ReactNode;
}): ReactNode {
  return (
    <div data-evo-card-foot="">
      <button type="button" data-evo-text-button="back" onClick={onBack}>
        <EmailIcon name="chevronLeft" size={14} />
        {backText}
      </button>
      {right}
    </div>
  );
}

/** Asks for a new code or link for the same address; resolves with the refusal to show, or null once it is on its way. */
async function resend(basePath: string, address: string, text: ReturnType<typeof useLocalization>): Promise<string | null> {
  const result = await requestEmailSignIn(basePath, address);
  if (result.ok) {
    rememberAddress(address);
    return null;
  }
  return result.error === "rate_limited" ? text.emailRateLimited : text.emailSendFailed;
}

export interface CodeFieldProps {
  /** The id of the field's visible label; the input is `${labelId}-input`. */
  readonly labelId: string;
  readonly inputRef: { current: HTMLInputElement | null };
  readonly digits: string;
  readonly onDigits: (digits: string) => void;
  /** wrong: the last code was refused; held: nothing can be typed. */
  readonly state?: "wrong" | "held" | undefined;
  readonly describedBy?: string | undefined;
  /** The smaller cells of the profile's editor row. */
  readonly small?: boolean;
}

/** Six cells over one real input, so typing, pasting and a password manager's code all land in it. */
export function CodeField({ labelId, inputRef, digits, onDigits, state, describedBy, small = false }: CodeFieldProps): ReactNode {
  const [focused, setFocused] = useState(false);
  const held = state === "held";
  const at = focused && !held ? Math.min(digits.length, CODE_LENGTH - 1) : -1;
  const cells: ReactNode[] = [];
  for (let i = 0; i < CODE_LENGTH; i++) {
    if (i === CODE_LENGTH / 2) cells.push(<span key="gap" data-evo-otp-gap="" />);
    cells.push(
      <span key={i} data-evo-otp-cell="" data-evo-at={at === i ? "" : undefined}>
        {digits[i] ?? ""}
      </span>,
    );
  }
  return (
    <div data-evo-otp={small ? "small" : ""} data-evo-state={state}>
      <div data-evo-otp-cells="" aria-hidden="true">
        {cells}
      </div>
      <input
        ref={inputRef}
        id={`${labelId}-input`}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={CODE_LENGTH}
        spellCheck={false}
        value={digits}
        readOnly={held}
        aria-invalid={state === "wrong" ? true : undefined}
        aria-describedby={describedBy}
        onChange={(event) => {
          if (!held) onDigits(event.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH));
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
    </div>
  );
}

export interface EmailStepProps {
  readonly basePath: string;
  readonly address: string;
  /** Where a finished sign-in goes, or null for the page the user is on. */
  readonly back: string | null;
  /** Whether the message also holds a link (the code step's hint). */
  readonly linkOn: boolean;
  readonly mounted: { readonly current: boolean };
  readonly onBack: () => void;
  /**
   * sign-up: the code finishes creating the account (PRD/mockups/REQ-0170.html, B6), so the words say so. passkey-sign-up:
   * the code proves the address and the card goes on to name the passkey (REQ-0194's S2), through `check`.
   */
  readonly mode?: "sign-in" | "sign-up" | "passkey-sign-up";
  /** Asks for a new code; resolves with the refusal to show, or null once it is on its way. Default: a sign-in code. */
  readonly resend?: () => Promise<string | null>;
  /**
   * Checks the code itself, in place of POST /email/verify: accepted, the server's own refusals, or a sentence to show.
   * The step then counts nothing itself, since the server says which refusal it is.
   */
  readonly check?: (code: string) => Promise<CodeCheck>;
  /**
   * The username chosen on the sign-up card, for state U1 when the completion says it was taken (review 18 section 12
   * point 7). Without it the name kept beside the address is used.
   */
  readonly chosenUsername?: string;
}

/** What a code step's own check came to. */
export type CodeCheck = "accepted" | "wrong" | "void" | "expired" | { readonly refusal: string };

type CodePhase = "typing" | "checking" | "wrong" | "void" | "expired";

/** The code step: six cells over one input, Sign in, and the two controls under a rule. */
export function EmailCodeStep({ basePath, address, back, linkOn, mounted, onBack, mode = "sign-in", resend: resendOverride, check, chosenUsername }: EmailStepProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const labelId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [digits, setDigits] = useState("");
  const [phase, setPhase] = useState<CodePhase>("typing");
  const [sentAt, setSentAt] = useState(() => Date.now());
  const signUp = mode === "sign-up";
  const passkeySignUp = mode === "passkey-sign-up";
  const [resent, setResent] = useState(false);
  const [resending, setResending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const tries = useRef(0);
  const handoff = useSecondStepHandoff();
  // State U1: a completed sign-up whose chosen name was taken, with the name when this browser recalls it.
  const [taken, setTaken] = useState<{ readonly username: string | null } | null>(null);
  const dead = phase === "void" || phase === "expired";
  const checking = phase === "checking";

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // A code is dead ten minutes after it was sent, whatever is typed.
  useEffect(() => {
    const left = sentAt + EMAIL_LIFETIME_MS - Date.now();
    const timer = setTimeout(() => {
      if (mounted.current) setPhase((now) => (now === "checking" || now === "void" ? now : "expired"));
    }, Math.max(0, left));
    return () => clearTimeout(timer);
  }, [sentAt, mounted]);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (checking || dead) return;
    if (digits.length !== CODE_LENGTH) {
      inputRef.current?.focus();
      return;
    }
    setPhase("checking");
    setRefusal(null);
    if (check !== undefined) {
      const outcome = await check(digits);
      if (!mounted.current) return;
      setDigits("");
      // Accepted: the caller has moved on, and this step is gone.
      if (outcome === "accepted") return;
      if (typeof outcome === "object") {
        setPhase("typing");
        setRefusal(outcome.refusal);
      } else setPhase(outcome);
      inputRef.current?.focus();
      return;
    }
    const result = await verifyEmailCode(basePath, digits);
    if (!mounted.current) return;
    const takenName = result.ok && result.usernameTaken === true ? { username: chosenUsername ?? recalledUsername() } : null;
    if (result.ok && result.secondFactor !== undefined) {
      setDigits("");
      forgetAddress();
      handoff(withTakenUsername(result.secondFactor, takenName));
      return;
    }
    if (result.ok && takenName !== null) {
      forgetAddress();
      setTaken(takenName);
      return;
    }
    if (result.ok) {
      // The button keeps waiting until the browser leaves.
      finish(back);
      return;
    }
    setDigits("");
    if (result.error === "failed") {
      setPhase("typing");
      setRefusal(text.signInFailed);
    } else {
      tries.current += 1;
      setPhase(Date.now() >= sentAt + EMAIL_LIFETIME_MS ? "expired" : tries.current >= CODE_TRIES ? "void" : "wrong");
    }
    inputRef.current?.focus();
  };

  const sendAgain = async (): Promise<void> => {
    if (resending || checking) return;
    setResending(true);
    const problem = resendOverride === undefined ? await resend(basePath, address, text) : await resendOverride();
    if (!mounted.current) return;
    setResending(false);
    setRefusal(problem);
    if (problem !== null) return;
    tries.current = 0;
    setSentAt(Date.now());
    setResent(true);
    setDigits("");
    setPhase("typing");
    inputRef.current?.focus();
  };

  const change = (next: string): void => {
    if (checking || dead) return;
    setDigits(next);
    if (phase === "wrong" && next !== "") setPhase("typing");
  };

  const lede = dead ? text.emailCodeSentDead : resent ? text.emailNewCodeSent : passkeySignUp ? text.passkeySignUpCodeSent : signUp ? text.signUpCodeSent : text.emailCodeSent;
  const label = passkeySignUp ? text.emailContinue : signUp ? text.createAccount : text.emailSignIn;
  const busyLabel = passkeySignUp ? text.emailContinue : signUp ? text.creatingAccount : text.emailSigningIn;
  const state = phase === "wrong" ? "wrong" : dead || checking ? "held" : undefined;

  if (taken !== null) return <UsernameTakenStep basePath={basePath} username={taken.username} mounted={mounted} onDone={() => finish(back)} />;
  return (
    <CardFrame titleId={titleId}>
      <div className={part("header")} data-evo-tight="">
        <h2 id={titleId} className={part("title")}>
          {text.emailCheckTitle}
        </h2>
      </div>
      <p data-evo-lede="">{withAddress(lede, address)}</p>
      <Refusal text={phase === "void" ? text.emailCodeVoid : phase === "expired" ? text.emailCodeExpired : refusal} icon={phase === "expired" ? "clock" : "alert"} />
      <form data-evo-code-form="" noValidate onSubmit={(event) => void submit(event)}>
        <div className={part("field")}>
          <label className={part("fieldLabel")} id={labelId} htmlFor={`${labelId}-input`}>
            {text.emailCodeLabel}
          </label>
          <CodeField labelId={labelId} inputRef={inputRef} digits={digits} onDigits={change} state={state} describedBy={phase === "wrong" ? errorId : undefined} />
          {phase === "wrong" ? (
            <p className={part("fieldHelp")} id={errorId} data-evo-error="" role="alert">
              <Icon name="alertCircle" size={13} />
              <span>{text.emailCodeWrong}</span>
            </p>
          ) : null}
        </div>
        {dead ? (
          <button type="button" className={part("button")} data-evo-kind="primary" data-evo-size="lg" aria-disabled={resending ? true : undefined} aria-busy={resending ? true : undefined} onClick={() => void sendAgain()}>
            {resending ? <Icon name="spinner" size={14} /> : <EmailIcon name="mail" size={14} />}
            {resending ? text.emailSendingCode : text.emailResendCode}
          </button>
        ) : (
          <button type="submit" className={part("button")} data-evo-kind="primary" data-evo-size="lg" aria-disabled={checking ? true : undefined} aria-busy={checking ? true : undefined}>
            {checking ? <Icon name="spinner" size={14} /> : null}
            {checking ? busyLabel : label}
          </button>
        )}
      </form>
      {linkOn && !dead ? (
        <p data-evo-hint="">
          <Icon name="link" />
          <span>{passkeySignUp ? text.passkeySignUpLinkHint : signUp ? text.signUpCodeLinkHint : text.emailCodeLinkHint}</span>
        </p>
      ) : null}
      <StepFoot
        backText={text.emailDifferentAddress}
        onBack={onBack}
        right={
          dead ? null : resent && !resending && refusal === null ? (
            <span role="status" data-evo-sent-note="">
              <Icon name="check" size={14} />
              {text.emailCodeResent}
            </span>
          ) : (
            <button type="button" data-evo-text-button="" aria-disabled={resending || checking ? true : undefined} onClick={() => void sendAgain()}>
              {text.emailResendCode}
            </button>
          )
        }
      />
    </CardFrame>
  );
}

/** The link-only step: nothing to type, so the step says where the link works and for how long. */
export function EmailLinkSentStep({ basePath, address, mounted, onBack }: Omit<EmailStepProps, "back" | "linkOn">): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const [resent, setResent] = useState(false);
  const [resending, setResending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const sendAgain = async (): Promise<void> => {
    if (resending) return;
    setResending(true);
    const problem = await resend(basePath, address, text);
    if (!mounted.current) return;
    setResending(false);
    setRefusal(problem);
    if (problem === null) setResent(true);
  };

  return (
    <CardFrame titleId={titleId} landing>
      <span data-evo-halo="accent" aria-hidden="true">
        <EmailIcon name="mail" size={20} />
      </span>
      <h2 id={titleId} className={part("title")}>
        {text.emailCheckTitle}
      </h2>
      <p>{withAddress(resent ? text.emailNewLinkSent : text.emailLinkSent, address)}</p>
      <Refusal text={refusal} />
      <ul data-evo-sent-facts="">
        <li>
          <EmailIcon name="clock" />
          <span>{text.emailLinkWorksFor}</span>
        </li>
        <li>
          <Icon name="laptop" />
          <span>{text.emailLinkThisBrowser}</span>
        </li>
      </ul>
      <StepFoot
        backText={text.emailDifferentAddress}
        onBack={onBack}
        right={
          resent && !resending && refusal === null ? (
            <span role="status" data-evo-sent-note="">
              <Icon name="check" size={14} />
              {text.emailLinkResent}
            </span>
          ) : (
            <button type="button" data-evo-text-button="" aria-disabled={resending ? true : undefined} onClick={() => void sendAgain()}>
              {text.emailResendLink}
            </button>
          )
        }
      />
    </CardFrame>
  );
}

export interface EmailLinkPageProps {
  readonly basePath: string;
  readonly token: string;
  /** Where a finished sign-in goes, or null for the page the user is on. */
  readonly back: string | null;
  /** Whether codes are on too, so the other-browser message can offer typing the code. */
  readonly codeOn: boolean;
  /** The app's name for the title, publicConfig's appName; null shows the page's host name. */
  readonly appName: string | null;
  readonly mounted: { readonly current: boolean };
  /** Leaves the link's page for the sign-in card. */
  readonly onLeave: () => void;
}

type LinkPhase = "ready" | "finishing" | "other" | "dead";

/** A link opened in a browser that did not ask: open it where the address was entered. */
export function LinkOtherBrowser({ codeOn, onLeave }: { readonly codeOn: boolean; readonly onLeave: () => void }): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  return (
    <CardFrame titleId={titleId} landing>
      <span data-evo-halo="" aria-hidden="true">
        <Icon name="laptop" size={20} />
      </span>
      <h2 id={titleId} className={part("title")}>
        {text.emailLinkOtherTitle}
      </h2>
      <p>{codeOn ? text.emailLinkOtherBody : text.emailLinkOtherBodyNoCode}</p>
      <StepFoot backText={text.emailLinkOtherBack} onBack={onLeave} />
    </CardFrame>
  );
}

/** A link that is used up or expired. */
export function LinkDead({ onLeave }: { readonly onLeave: () => void }): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  return (
    <CardFrame titleId={titleId} landing>
      <span data-evo-halo="" aria-hidden="true">
        <EmailIcon name="clock" size={20} />
      </span>
      <h2 id={titleId} className={part("title")}>
        {text.emailLinkDeadTitle}
      </h2>
      <p>{text.emailLinkDeadBody}</p>
      <button type="button" className={part("button")} data-evo-kind="secondary" onClick={onLeave}>
        <EmailIcon name="chevronLeft" size={14} />
        {text.emailLinkBack}
      </button>
    </CardFrame>
  );
}

/** The page a sign-in link opens: one button that sends the token, then the other-browser or no-longer-works message. */
export function EmailLinkPage({ basePath, token, back, codeOn, appName, mounted, onLeave }: EmailLinkPageProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const [phase, setPhase] = useState<LinkPhase>("ready");
  const [refusal, setRefusal] = useState<string | null>(null);
  const [address] = useState(recalledAddress);
  const [host] = useState(() => window.location.hostname);
  const handoff = useSecondStepHandoff();
  // State U1: a password sign-up whose chosen name was taken, with the name when it was kept beside the address.
  const [taken, setTaken] = useState<{ readonly username: string | null } | null>(null);
  const site = appName ?? host;

  const press = async (): Promise<void> => {
    if (phase !== "ready") return;
    setPhase("finishing");
    setRefusal(null);
    const result = await verifyEmailLink(basePath, token);
    if (!mounted.current) return;
    const takenName = result.ok && result.usernameTaken === true ? { username: recalledUsername() } : null;
    if (result.ok && result.secondFactor !== undefined) {
      forgetAddress();
      handoff(withTakenUsername(result.secondFactor, takenName));
      return;
    }
    if (result.ok && takenName !== null) {
      forgetAddress();
      setTaken(takenName);
      return;
    }
    if (result.ok) {
      // The button keeps waiting until the browser leaves.
      finish(back);
      return;
    }
    if (result.error === "other_browser") setPhase("other");
    else if (result.error === "refused") {
      // The link is used up or expired, and the code with it: the address has nothing left to name.
      forgetAddress();
      setPhase("dead");
    }
    else {
      setPhase("ready");
      setRefusal(text.signInFailed);
    }
  };

  if (taken !== null) return <UsernameTakenStep basePath={basePath} username={taken.username} mounted={mounted} onDone={() => finish(back)} />;
  if (phase === "other") return <LinkOtherBrowser codeOn={codeOn} onLeave={onLeave} />;
  if (phase === "dead") return <LinkDead onLeave={onLeave} />;
  const finishing = phase === "finishing";
  return (
    <CardFrame titleId={titleId} landing>
      <span data-evo-halo="accent" aria-hidden="true">
        <EmailIcon name="logIn" size={20} />
      </span>
      <h2 id={titleId} className={part("title")}>
        {formatMessage(text.emailLinkTitle, { site })}
      </h2>
      <p>{address === null ? text.emailLinkBodyNoAddress : text.emailLinkBody}</p>
      {address === null ? null : (
        <div data-evo-who="">
          <span data-evo-who-mark="" aria-hidden="true">
            <EmailIcon name="mail" size={14} />
          </span>
          <b>{address}</b>
        </div>
      )}
      <Refusal text={refusal} />
      <button
        type="button"
        className={part("button")}
        data-evo-kind="primary"
        data-evo-size="lg"
        aria-disabled={finishing ? true : undefined}
        aria-busy={finishing ? true : undefined}
        onClick={() => void press()}
      >
        {finishing ? <Icon name="spinner" size={14} /> : null}
        {finishing ? text.emailSigningIn : text.emailLinkFinish}
      </button>
      <p data-evo-fine="">{text.emailLinkFine}</p>
    </CardFrame>
  );
}
