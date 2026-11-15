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
// link's page, usually opened in a new tab, can name it; it is removed when a sign-in by email finishes or the person
// chooses another address. Nothing else of the flow is kept.

import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";

import { ROOT_CLASS, usePartClass, useVariablesRef } from "../appearance/index.js";
import { navigation } from "../controls/navigate.js";
import { currentRedirect } from "../controls/redirect.js";
import { requestEmailSignIn, verifyEmailCode, verifyEmailLink } from "../email/api.js";
import { formatMessage, useLocalization } from "../localization/index.js";
import { searchWithoutMarker } from "../provider/browser.js";
import { EmailIcon } from "./emailIcons.js";
import { Icon } from "./icons.js";

/** The query parameter a sign-in link carries its token in. */
export const EMAIL_LINK_PARAM = "evo_email_link";
/** How long a code or a link works, as core's flows set it: ten minutes. */
export const EMAIL_LIFETIME_MS = 600_000;
/** The tries the server allows one code before it voids the challenge. */
const CODE_TRIES = 5;
const ADDRESS_KEY = "evo-auth:email-address";
const CODE_LENGTH = 6;
// The token's shape as core writes it: 32 random bytes in base64url.
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Removes evo_email_link from the address bar, keeping everything else and the history entry's state, and returns its
 * token: the one value when it has the token's shape, otherwise null. Null too when the address has none.
 */
export function takeEmailLinkToken(): string | null {
  const { pathname, search, hash } = window.location;
  const values = new URLSearchParams(search).getAll(EMAIL_LINK_PARAM);
  if (values.length === 0) return null;
  const kept = searchWithoutMarker(search, EMAIL_LINK_PARAM);
  window.history.replaceState(window.history.state, "", `${pathname}${kept ?? ""}${hash}`);
  const token = values.length === 1 ? (values[0] as string) : "";
  return TOKEN.test(token) ? token : null;
}

/** Keeps the address for the life of the code or link just sent. */
export function rememberAddress(address: string): void {
  try {
    window.localStorage.setItem(ADDRESS_KEY, JSON.stringify({ address, until: Date.now() + EMAIL_LIFETIME_MS }));
  } catch {
    // The link's page then simply does not name the address.
  }
}

/** The address kept by rememberAddress while it is live, or null. */
export function recalledAddress(): string | null {
  try {
    const raw = window.localStorage.getItem(ADDRESS_KEY);
    if (raw === null) return null;
    const entry = JSON.parse(raw) as { address?: unknown; until?: unknown };
    if (typeof entry.address === "string" && typeof entry.until === "number" && entry.until > Date.now()) return entry.address;
    window.localStorage.removeItem(ADDRESS_KEY);
  } catch {
    // Unreadable storage holds nothing usable.
  }
  return null;
}

export function forgetAddress(): void {
  try {
    window.localStorage.removeItem(ADDRESS_KEY);
  } catch {
    // Nothing to remove.
  }
}

/** Where a finished sign-in goes: the card's own target, else the page the user is on. */
function finish(back: string | null): void {
  forgetAddress();
  navigation.assign(back ?? currentRedirect() ?? "/");
}

/** The address in a sentence, as the mockup sets it: the sentence's text with the address in bold. */
function withAddress(template: string, address: string): ReactNode {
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
  readonly children: ReactNode;
}

function CardFrame({ titleId, landing, children }: CardFrameProps): ReactNode {
  const part = usePartClass();
  const rootRef = useVariablesRef();
  return (
    <div ref={rootRef} className={`${ROOT_CLASS} ${part("card")}`} role="group" aria-labelledby={titleId} data-evo-landing={landing === true ? "" : undefined}>
      {children}
    </div>
  );
}

function Refusal({ text, icon = "alert" }: { readonly text: string | null; readonly icon?: "alert" | "clock" }): ReactNode {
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
function StepFoot({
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

export interface EmailStepProps {
  readonly basePath: string;
  readonly address: string;
  /** Where a finished sign-in goes, or null for the page the user is on. */
  readonly back: string | null;
  /** Whether the message also holds a link (the code step's hint). */
  readonly linkOn: boolean;
  readonly mounted: { readonly current: boolean };
  readonly onBack: () => void;
}

type CodePhase = "typing" | "checking" | "wrong" | "void" | "expired";

/** The code step: six cells over one input, Sign in, and the two controls under a rule. */
export function EmailCodeStep({ basePath, address, back, linkOn, mounted, onBack }: EmailStepProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const labelId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [digits, setDigits] = useState("");
  const [phase, setPhase] = useState<CodePhase>("typing");
  const [focused, setFocused] = useState(false);
  const [sentAt, setSentAt] = useState(() => Date.now());
  const [resent, setResent] = useState(false);
  const [resending, setResending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const tries = useRef(0);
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
    const result = await verifyEmailCode(basePath, digits);
    if (!mounted.current) return;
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
    const problem = await resend(basePath, address, text);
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

  const change = (value: string): void => {
    if (checking || dead) return;
    const next = value.replace(/\D/g, "").slice(0, CODE_LENGTH);
    setDigits(next);
    if (phase === "wrong" && next !== "") setPhase("typing");
  };

  const lede = dead ? text.emailCodeSentDead : resent ? text.emailNewCodeSent : text.emailCodeSent;
  const state = phase === "wrong" ? "wrong" : dead || checking ? "held" : undefined;
  const at = focused && !dead && !checking ? Math.min(digits.length, CODE_LENGTH - 1) : -1;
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
          <div data-evo-otp="" data-evo-state={state}>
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
              readOnly={checking || dead}
              aria-invalid={phase === "wrong" ? true : undefined}
              aria-describedby={phase === "wrong" ? errorId : undefined}
              onChange={(event) => change(event.target.value)}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
            />
          </div>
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
            {checking ? text.emailSigningIn : text.emailSignIn}
          </button>
        )}
      </form>
      {linkOn && !dead ? (
        <p data-evo-hint="">
          <Icon name="link" />
          <span>{text.emailCodeLinkHint}</span>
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
  readonly mounted: { readonly current: boolean };
  /** Leaves the link's page for the sign-in card. */
  readonly onLeave: () => void;
}

type LinkPhase = "ready" | "finishing" | "other" | "dead";

/** The page a sign-in link opens: one button that sends the token, then the other-browser or no-longer-works message. */
export function EmailLinkPage({ basePath, token, back, codeOn, mounted, onLeave }: EmailLinkPageProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const [phase, setPhase] = useState<LinkPhase>("ready");
  const [refusal, setRefusal] = useState<string | null>(null);
  const [address] = useState(recalledAddress);
  const [site] = useState(() => window.location.hostname);

  const press = async (): Promise<void> => {
    if (phase !== "ready") return;
    setPhase("finishing");
    setRefusal(null);
    const result = await verifyEmailLink(basePath, token);
    if (!mounted.current) return;
    if (result.ok) {
      // The button keeps waiting until the browser leaves.
      finish(back);
      return;
    }
    if (result.error === "other_browser") setPhase("other");
    else if (result.error === "refused") setPhase("dead");
    else {
      setPhase("ready");
      setRefusal(text.signInFailed);
    }
  };

  if (phase === "other") {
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
  if (phase === "dead") {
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
