// SPDX-License-Identifier: MIT
// Confirming identity inside a dialog (review 15 section 5, the five points, point 1; PRD/mockups/REQ-0171.html, states
// B3, C3, C7 and E1 to E8). The dialog offers what the person has, in the ruled order: a passkey this browser can use,
// their password, their provider, an emailed code. A turned-off password is never offered.
//
// A passkey confirms in place. The password and the code each open a short form in the dialog, with "Other ways to
// confirm" to go back; the code is sent to the person's own address when that form opens and completed at
// /email/reverify/verify, never at /email/verify. A provider goes through the profile's pending-action round trip, which
// the caller starts. Each way ends in the server's one write of lastVerifiedAt, and the caller then does the one change
// that confirmation covers.
//
// The password and the code live only in the form's own component, which is mounted while that form is shown and
// unmounted when the person goes back, confirms or closes the dialog, so neither outlives the form. The hook keeps only
// which form is open and whether a request is out.
//
// Two-step sign-in (review 16 section 8, REQ-0186): for a person with an authenticator, confirming identity takes a
// passkey, an authenticator code or a backup code, in that order, and nothing else; the code goes to
// /second-factor/reverify, whose answer carries a new access token, handed to onConfirmed so the caller need not refresh.

import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";

import { usePartClass } from "../appearance/index.js";
import type { GetToken } from "../hooks/request.js";
import { reverifyWithPassword, sendReverifyCode, verifyReverifyCode } from "../email/account.js";
import { useAuthContext } from "../provider/index.js";
import { reverifyWithSecondFactor } from "../secondFactor/api.js";
import { formatMessage, useLocalization } from "../localization/index.js";
import { EmailIcon } from "./emailIcons.js";
import { CODE_LENGTH, CODE_TRIES, CodeField, withAddress } from "./emailSignIn.js";
import { Icon, OutlineTile, PasskeyTile, ProviderTile } from "./icons.js";
import { PasswordInput } from "./passwordField.js";

/** What the person can confirm with. password and code carry the address they are for, or null when not offered. */
export interface IdentityMethods {
  readonly passkey: boolean;
  readonly password: string | null;
  readonly provider: { readonly label: string; readonly index: number } | null;
  readonly code: string | null;
  /**
   * True for a person with an authenticator: then the ways are a passkey (when passkey is true), the authenticator code
   * and a backup code, and password, provider and code are not offered whatever they say.
   */
  readonly secondFactor?: boolean;
}

/** How a confirmation in place was made, for the "Confirmed with …" line. */
export type ConfirmedVia = "passkey" | "password" | "code" | "authenticator" | "backup_code";

/** Whether any way confirms in place, without leaving the page. */
export const confirmsInPlace = (methods: IdentityMethods): boolean => methods.secondFactor === true || methods.passkey || methods.password !== null || methods.code !== null;

/** What the person has, in the shape the dialog reads: GET /me's accounts and second factor, and a usable passkey. */
export function identityMethods(input: {
  readonly accounts: readonly { readonly provider: string; readonly login: string; readonly passwordSet?: boolean; readonly passwordDisabled?: boolean }[] | undefined;
  readonly authenticator: boolean;
  readonly passkey: boolean;
  readonly emailAuth: { readonly password: boolean; readonly code: boolean; readonly link: boolean };
  readonly provider: { readonly label: string; readonly index: number } | null;
}): IdentityMethods {
  if (input.authenticator) return { passkey: input.passkey, password: null, provider: null, code: null, secondFactor: true };
  const email = input.accounts?.find((account) => account.provider === "email");
  const { emailAuth } = input;
  return {
    passkey: input.passkey,
    password: emailAuth.password && email?.passwordSet === true && email.passwordDisabled !== true ? email.login : null,
    provider: input.provider,
    code: (emailAuth.code || emailAuth.link || emailAuth.password) && email !== undefined ? email.login : null,
  };
}

/** True when there is any way at all. */
export const hasAnyMethod = (methods: IdentityMethods): boolean => confirmsInPlace(methods) || methods.provider !== null;

export interface IdentityConfirmOptions {
  readonly methods: IdentityMethods;
  /** A sentence above the choices; none when the dialog's own text already says why. */
  readonly intro?: string | undefined;
  readonly getToken: GetToken;
  readonly basePath: string;
  /** Runs the passkey confirmation (usePasskeys().reverify). */
  readonly reverifyWithPasskey: () => Promise<{ readonly ok: boolean; readonly error?: string }>;
  /** accessToken: the new token a code confirmation answered, or null; the caller may hand it to the provider. */
  readonly onConfirmed: (via: ConfirmedVia, accessToken: string | null) => void;
  /** Starts the provider's round trip. */
  readonly onProvider: () => void;
}

export interface IdentityConfirm {
  /** The dialog's body: the choices, or the password or code form. */
  readonly body: ReactNode;
  /** The footer's start: "Other ways to confirm" while a form is open. */
  readonly footerStart: ReactNode;
  /** The footer's end: Confirm while a form is open. */
  readonly footerEnd: ReactNode;
  /** True while a passkey prompt shows or a request is out: the dialog should not close then. */
  readonly busy: boolean;
  /** Back to the choices, with any open form and its typing discarded: called when the dialog opens. */
  readonly reset: () => void;
}

type Via = "choose" | "password" | "code" | "authenticator" | "backup_code";

export function useIdentityConfirm(options: IdentityConfirmOptions): IdentityConfirm {
  const part = usePartClass();
  const text = useLocalization();
  const formId = useId();
  const [via, setVia] = useState<Via>("choose");
  const [checking, setChecking] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [passkeyFailed, setPasskeyFailed] = useState(false);
  const mounted = useRef(true);
  const latest = useRef(options);
  latest.current = options;
  const { methods, intro } = options;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const confirmed = useCallback((how: ConfirmedVia, accessToken: string | null = null) => {
    setVia("choose");
    setChecking(false);
    latest.current.onConfirmed(how, accessToken);
  }, []);

  const passkey = async (): Promise<void> => {
    if (waiting || checking) return;
    setWaiting(true);
    setPasskeyFailed(false);
    const result = await latest.current.reverifyWithPasskey();
    if (!mounted.current) return;
    setWaiting(false);
    if (result.ok) confirmed("passkey");
    else if (result.error !== "cancelled") setPasskeyFailed(true);
  };

  const busy = waiting || checking;
  const choice = (key: string, tile: ReactNode, label: string, onClick: () => void, spinning = false): ReactNode => (
    <li key={key}>
      <button type="button" className={part("providerButton")} aria-disabled={busy ? true : undefined} aria-busy={spinning ? true : undefined} onClick={() => !busy && onClick()}>
        {tile}
        <span>{label}</span>
        <Icon name={spinning ? "spinner" : "chevronRight"} size={14} />
      </button>
    </li>
  );

  let body: ReactNode;
  const twoStep = methods.secondFactor === true;
  if ((via === "authenticator" || via === "backup_code") && twoStep) {
    body = <SecondFactorForm key={via} formId={formId} method={via} options={latest} onChecking={setChecking} onConfirmed={(token) => confirmed(via, token)} />;
  } else if (via === "password" && methods.password !== null && !twoStep) {
    body = <PasswordForm formId={formId} address={methods.password} options={latest} onChecking={setChecking} onConfirmed={() => confirmed("password")} />;
  } else if (via === "code" && methods.code !== null && !twoStep) {
    body = <CodeForm formId={formId} address={methods.code} options={latest} onChecking={setChecking} onConfirmed={() => confirmed("code")} />;
  } else {
    const provider = methods.provider;
    body = (
      <div data-evo-choices="">
        {intro === undefined ? null : <p>{intro}</p>}
        <p data-evo-choices-label="">{text.confirmWith}</p>
        <ul className={part("providerList")}>
          {methods.passkey ? choice("passkey", <PasskeyTile />, waiting ? text.passkeyWaiting : text.usePasskey, () => void passkey(), waiting) : null}
          {twoStep ? choice("authenticator", <OutlineTile name="phone" />, text.useAuthenticatorApp, () => setVia("authenticator")) : null}
          {twoStep ? choice("backup_code", <OutlineTile name="key" />, text.useBackupCode, () => setVia("backup_code")) : null}
          {!twoStep && methods.password !== null ? choice("password", <OutlineTile name="lock" />, text.useYourPassword, () => setVia("password")) : null}
          {!twoStep && provider !== null ? choice("provider", <ProviderTile index={provider.index} label={provider.label} />, formatMessage(text.reverifyStart, { provider: provider.label }), () => latest.current.onProvider()) : null}
          {!twoStep && methods.code !== null ? choice("code", <OutlineTile name="mail" />, text.emailMeCode, () => setVia("code")) : null}
        </ul>
        {passkeyFailed ? (
          <p role="alert" className={part("message")}>
            {text.passkeyReverifyFailed}
          </p>
        ) : null}
      </div>
    );
  }

  const open = via !== "choose";
  return {
    body,
    footerStart: open ? (
      <button type="button" data-evo-text-button="back" data-evo-footer-start="" aria-disabled={checking ? true : undefined} onClick={() => !checking && setVia("choose")}>
        <EmailIcon name="chevronLeft" size={14} />
        {text.otherWays}
      </button>
    ) : null,
    footerEnd: open ? (
      <button type="submit" form={formId} className={part("confirmButton")} data-evo-variant="primary" aria-disabled={checking ? true : undefined} aria-busy={checking ? true : undefined}>
        {checking ? <Icon name="spinner" size={14} /> : null}
        {checking ? text.confirmChecking : text.confirmAction}
      </button>
    ) : null,
    busy,
    reset: () => {
      setVia("choose");
      setChecking(false);
      setWaiting(false);
      setPasskeyFailed(false);
    },
  };
}

interface FormProps {
  readonly formId: string;
  readonly address: string;
  readonly options: { readonly current: IdentityConfirmOptions };
  readonly onChecking: (checking: boolean) => void;
  readonly onConfirmed: () => void;
}

/** Confirming with the password: the session user's own email account, and one answer for every refusal. */
function PasswordForm({ formId, address, options, onChecking, onConfirmed }: FormProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const fieldId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [password, setPassword] = useState("");
  const [checking, setChecking] = useState(false);
  const [refusal, setRefusal] = useState<"refused" | "limited" | "failed" | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    inputRef.current?.focus();
    return () => {
      mounted.current = false;
    };
  }, []);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (checking) return;
    if (password === "") {
      inputRef.current?.focus();
      return;
    }
    setChecking(true);
    onChecking(true);
    setRefusal(null);
    const { getToken, basePath } = options.current;
    const result = await reverifyWithPassword(getToken, basePath, password);
    if (!mounted.current) return;
    setChecking(false);
    onChecking(false);
    if (result.ok) {
      setPassword("");
      onConfirmed();
      return;
    }
    setRefusal(result.error === "refused" ? "refused" : result.error === "rate_limited" ? "limited" : "failed");
    inputRef.current?.focus();
  };

  return (
    <div data-evo-via="">
      <p>{withAddress(text.confirmPasswordBody, address)}</p>
      {refusal === null ? null : (
        <p role="alert" className={part("message")} data-evo-refusal="">
          <Icon name="alertCircle" />
          <span>{refusal === "refused" ? text.confirmPasswordRefused : refusal === "limited" ? text.confirmRateLimited : text.confirmFailed}</span>
        </p>
      )}
      <form id={formId} noValidate onSubmit={(event) => void submit(event)}>
        <input type="email" name="email" autoComplete="username" value={address} readOnly hidden />
        <label htmlFor={fieldId}>{text.passwordLabel}</label>
        <PasswordInput id={fieldId} inputRef={inputRef} value={password} onChange={setPassword} autoComplete="current-password" variant="row" invalid={refusal === "refused"} readOnly={checking} />
      </form>
    </div>
  );
}

type CodeState = "sending" | "typing" | "checking" | "wrong" | "void";

/** Confirming with a code sent to the person's own address, bound to this session; sent when the form opens. */
function CodeForm({ formId, address, options, onChecking, onConfirmed }: FormProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const labelId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [digits, setDigits] = useState("");
  const [state, setState] = useState<CodeState>("sending");
  const [refusal, setRefusal] = useState<string | null>(null);
  const tries = useRef(0);
  const mounted = useRef(true);
  const sentOnce = useRef(false);

  const send = useCallback(async (): Promise<void> => {
    setState("sending");
    setRefusal(null);
    const { getToken, basePath } = options.current;
    const result = await sendReverifyCode(getToken, basePath);
    if (!mounted.current) return;
    tries.current = 0;
    setDigits("");
    setState("typing");
    if (!result.ok) setRefusal(result.error === "rate_limited" ? text.emailRateLimited : text.emailSendFailed);
    inputRef.current?.focus();
  }, [options, text]);

  useEffect(() => {
    mounted.current = true;
    // Sent once per opening of the form; React's development double effect does not send a second.
    if (!sentOnce.current) {
      sentOnce.current = true;
      void send();
    }
    return () => {
      mounted.current = false;
    };
  }, [send]);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (state === "checking" || state === "sending" || state === "void") return;
    if (digits.length !== CODE_LENGTH) {
      inputRef.current?.focus();
      return;
    }
    setState("checking");
    onChecking(true);
    setRefusal(null);
    const { getToken, basePath } = options.current;
    const result = await verifyReverifyCode(getToken, basePath, digits);
    if (!mounted.current) return;
    onChecking(false);
    if (result.ok) {
      setDigits("");
      onConfirmed();
      return;
    }
    setDigits("");
    if (result.error === "refused") {
      tries.current += 1;
      setState(tries.current >= CODE_TRIES ? "void" : "wrong");
    } else {
      setState("typing");
      setRefusal(result.error === "rate_limited" ? text.confirmRateLimited : text.confirmFailed);
    }
    inputRef.current?.focus();
  };

  const held = state === "checking" || state === "sending" || state === "void";
  return (
    <div data-evo-via="">
      <p>{withAddress(text.confirmCodeBody, address)}</p>
      {state === "void" || refusal !== null ? (
        <p role="alert" className={part("message")} data-evo-refusal="">
          <Icon name="alertCircle" />
          <span>{state === "void" ? text.emailCodeVoid : refusal}</span>
        </p>
      ) : null}
      <form id={formId} noValidate onSubmit={(event) => void submit(event)}>
        <div data-evo-label-row="">
          <label id={labelId} htmlFor={`${labelId}-input`}>
            {text.emailCodeLabel}
          </label>
          {state === "checking" ? null : (
            <button type="button" data-evo-text-button="" aria-disabled={state === "sending" ? true : undefined} onClick={() => state !== "sending" && void send()}>
              {text.emailResendCode}
            </button>
          )}
        </div>
        <CodeField
          labelId={labelId}
          inputRef={inputRef}
          digits={digits}
          onDigits={(next) => {
            setDigits(next);
            if (state === "wrong" && next !== "") setState("typing");
          }}
          state={state === "wrong" ? "wrong" : held ? "held" : undefined}
          describedBy={state === "wrong" ? errorId : undefined}
        />
        {state === "wrong" ? (
          <p className={part("fieldHelp")} id={errorId} data-evo-error="" role="alert">
            <Icon name="alertCircle" size={13} />
            <span>{text.emailCodeWrong}</span>
          </p>
        ) : null}
      </form>
    </div>
  );
}

type SecondFactorState = "typing" | "checking" | "wrong" | "limited";

/** Confirming with the authenticator's code or a backup code (POST /second-factor/reverify). */
function SecondFactorForm({
  formId,
  method,
  options,
  onChecking,
  onConfirmed,
}: {
  readonly formId: string;
  readonly method: "authenticator" | "backup_code";
  readonly options: { readonly current: IdentityConfirmOptions };
  readonly onChecking: (checking: boolean) => void;
  readonly onConfirmed: (accessToken: string | null) => void;
}): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const { publicConfig } = useAuthContext();
  const labelId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [digits, setDigits] = useState("");
  const [code, setCode] = useState("");
  const [state, setState] = useState<SecondFactorState>("typing");
  const [failed, setFailed] = useState(false);
  const mounted = useRef(true);
  const authenticator = method === "authenticator";

  useEffect(() => {
    mounted.current = true;
    inputRef.current?.focus();
    return () => {
      mounted.current = false;
    };
  }, []);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (state === "checking" || state === "limited") return;
    const typed = authenticator ? digits : code.trim();
    if (authenticator ? typed.length !== CODE_LENGTH : typed === "") {
      inputRef.current?.focus();
      return;
    }
    setState("checking");
    setFailed(false);
    onChecking(true);
    const { getToken, basePath } = options.current;
    const result = await reverifyWithSecondFactor(getToken, basePath, method, typed);
    if (!mounted.current) return;
    onChecking(false);
    setDigits("");
    setCode("");
    if (result.ok) {
      onConfirmed(result.accessToken);
      return;
    }
    if (result.error === "refused") setState("wrong");
    else if (result.error === "rate_limited") setState("limited");
    else {
      setState("typing");
      setFailed(true);
    }
    inputRef.current?.focus();
  };

  const held = state === "checking" || state === "limited";
  const wrong = state === "wrong";
  const inputId = authenticator ? `${labelId}-input` : `${labelId}-backup`;
  return (
    <div data-evo-via="">
      <p>{authenticator ? text.secondStepCodeLede : text.secondStepBackupLede}</p>
      {state === "limited" || failed ? (
        <p role="alert" className={part("message")} data-evo-refusal="">
          {state === "limited" ? <EmailIcon name="clock" /> : <Icon name="alertCircle" />}
          <span>{state === "limited" ? text.confirmRateLimited : text.confirmFailed}</span>
        </p>
      ) : null}
      <form id={formId} noValidate onSubmit={(event) => void submit(event)}>
        <label id={labelId} htmlFor={inputId}>
          {authenticator ? text.secondStepCodeLabel : text.backupCodeLabel}
        </label>
        {authenticator ? (
          <CodeField
            labelId={labelId}
            inputRef={inputRef}
            digits={digits}
            onDigits={(next) => {
              if (held) return;
              setDigits(next);
              if (wrong && next !== "") setState("typing");
            }}
            state={wrong ? "wrong" : held ? "held" : undefined}
            describedBy={wrong ? errorId : undefined}
          />
        ) : (
          <input
            ref={inputRef}
            id={inputId}
            className={part("input")}
            type="text"
            name="backup-code"
            autoComplete="one-time-code"
            autoCapitalize="characters"
            spellCheck={false}
            data-evo-code-input=""
            placeholder={text.backupCodePlaceholder}
            value={code}
            readOnly={held}
            aria-invalid={wrong ? true : undefined}
            aria-describedby={wrong ? errorId : undefined}
            onChange={(event) => {
              setCode(event.target.value);
              if (wrong) setState("typing");
            }}
          />
        )}
        {wrong ? (
          <p className={part("fieldHelp")} id={errorId} data-evo-error="" role="alert">
            <Icon name="alertCircle" size={13} />
            <span>{authenticator ? text.emailCodeWrong : text.backupCodeWrong}</span>
          </p>
        ) : authenticator ? null : (
          <p data-evo-code-note="">
            <Icon name="checkCircle" size={13} />
            <span>{publicConfig.emailDelivery ? text.backupCodeNoteEmail : text.backupCodeNote}</span>
          </p>
        )}
      </form>
    </div>
  );
}
