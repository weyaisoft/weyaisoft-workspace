// SPDX-License-Identifier: MIT
// SignIn's second step and set-up during sign-in (ARC-0123, REQ-0189; review 16 sections 10 and 13 to 17).
//
// A first factor that leads to a second step hands its pending step here: a JSON first factor (a password, an emailed
// code or link, a password reset) with the `secondFactor` member of its answer, shown with no second request; a provider
// sign-in with the marker ?evo_step=second_factor on signInUrl, after which SignIn asks GET /signin/second-factor (a 404
// shows the normal sign-in). Inside SignIn the hand-over is SecondStepContext; a screen outside it (SignUp on a page of
// its own) goes to signInUrl with the marker instead, so the server stays the one source of truth.
//
// The step (step "verify"): whom it is for, the 6-digit code from the authenticator app, "Use a backup code" to swap it
// for a backup-code field and back, and "Use a passkey" when the methods include one. A wrong code is said inline with no
// count of tries left; a rate-limited step shows the wait from Retry-After in whole minutes and refuses "Use a passkey"
// too; the fifth wrong code or the ten minutes running out end the step, and the ended card says which. A cancelled
// passkey prompt is quiet. The lost-access line is always there. A person whose only way is a passkey (under
// secondFactor.required, with no authenticator) is asked for the passkey alone, with their own line.
//
// Set-up during sign-in (step "set_up"): the authenticator only, with the full address under the QR code; a right code
// signs the person in, and the ten backup codes are shown, with copy and download, before the card goes on.
//
// "Back to sign in" and "Start again" cancel the pending step first (POST /signin/second-factor/cancel, review 16
// section 17 point 3). Codes typed here live in this screen's state only, and are cleared when it is left or succeeds.

import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";

import { usePartClass } from "../appearance/index.js";
import { navigation } from "../controls/navigate.js";
import { currentRedirect, isRelativeRedirect } from "../controls/redirect.js";
import { forgetAddress } from "../email/address.js";
import { formatMessage, useLocalization } from "../localization/index.js";
import { useAuthContext } from "../provider/index.js";
import {
  type AuthenticatorSecret,
  type PendingStep,
  type StepResult,
  cancelSecondStep,
  confirmAuthenticator,
  startAuthenticator,
  verifySecondStep,
  verifySecondStepWithPasskey,
} from "../secondFactor/api.js";
import { EmailIcon } from "./emailIcons.js";
import { CODE_LENGTH, CardFrame, CodeField, Refusal, StepFoot } from "./emailSignIn.js";
import { Icon, PasskeyTile } from "./icons.js";
import { AccountChip, CodesBlock, SetupView, useAppName, waitMinutes } from "./secondFactorParts.js";
import { UsernameTakenStep } from "./usernameTaken.js";

/** Where a finished sign-in goes: the redirect the step kept, else the card's own target, else the page the user is on. */
function finish(redirect: string | null, back: string | null): void {
  forgetAddress();
  navigation.assign((redirect !== null && isRelativeRedirect(redirect) ? redirect : null) ?? back ?? currentRedirect() ?? "/");
}

export interface SecondStepProps {
  readonly pending: PendingStep;
  readonly afterReset: boolean;
  /** Where a finished sign-in goes when the step kept no redirect, or null for the page the user is on. */
  readonly back: string | null;
  /** True when the browser can run a passkey prompt. */
  readonly passkeySupported: boolean;
  readonly mounted: { readonly current: boolean };
  /** Back to the first step, once the pending step is cancelled. */
  readonly onLeave: () => void;
}

/** The pending step: the code step, the passkey-only step, the set-up, or the ended card. */
export function SecondStep({ pending, afterReset, back, passkeySupported, mounted, onLeave }: SecondStepProps): ReactNode {
  const { publicConfig } = useAuthContext();
  const app = useAppName(publicConfig.appName);
  const [ended, setEnded] = useState<"expired" | "attempts" | null>(null);
  const [leaving, setLeaving] = useState(false);
  // State U1 after the step (review 18 section 12 point 7): a sign-up whose chosen name was taken, carried in the handoff.
  const [passed, setPassed] = useState<{ readonly redirect: string | null } | null>(null);
  const done = (redirect: string | null): void => {
    if (pending.takenUsername === undefined) finish(redirect, back);
    else setPassed({ redirect });
  };

  // Leaving cancels the pending step first, so no other first factor starts while it lives (section 17 point 3).
  const leave = (): void => {
    if (leaving) return;
    setLeaving(true);
    void cancelSecondStep(publicConfig.basePath).then(() => {
      if (mounted.current) onLeave();
    });
  };

  if (passed !== null && pending.takenUsername !== undefined) {
    return <UsernameTakenStep basePath={publicConfig.basePath} username={pending.takenUsername} mounted={mounted} onDone={() => finish(passed.redirect, back)} />;
  }
  if (ended !== null) return <EndedCard account={pending.account} why={ended} leaving={leaving} onStartAgain={leave} />;
  if (pending.step === "set_up") {
    return <SetUpDuringSignIn account={pending.account} app={app} back={back} mounted={mounted} leaving={leaving} done={done} onEnded={() => setEnded("expired")} onBack={leave} />;
  }
  if (!pending.methods.includes("authenticator")) {
    return <PasskeyOnlyStep pending={pending} app={app} back={back} supported={passkeySupported} mounted={mounted} leaving={leaving} done={done} onEnded={setEnded} onBack={leave} />;
  }
  return (
    <CodeStep
      pending={pending}
      afterReset={afterReset}
      app={app}
      back={back}
      passkeyOn={pending.methods.includes("passkey") && passkeySupported}
      backupOn={pending.methods.includes("backup_code")}
      mounted={mounted}
      leaving={leaving}
      done={done}
      onEnded={setEnded}
      onBack={leave}
    />
  );
}

interface StepBase {
  readonly app: string;
  readonly back: string | null;
  readonly mounted: { readonly current: boolean };
  readonly leaving: boolean;
  /** The step is passed and the person signed in: follow the redirect, or show U1 first. */
  readonly done: (redirect: string | null) => void;
  readonly onBack: () => void;
}

/** The wait a rate-limited step shows, cleared when it has passed. */
function useWait(mounted: { readonly current: boolean }): [number | null, (seconds: number) => void] {
  const [minutes, setMinutes] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const start = (seconds: number): void => {
    setMinutes(waitMinutes(seconds));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (mounted.current) setMinutes(null);
    }, Math.max(1, seconds) * 1000);
  };
  return [minutes, start];
}

function waitText(minutes: number, text: ReturnType<typeof useLocalization>): string {
  return minutes === 1 ? text.secondStepWaitOne : formatMessage(text.secondStepWait, { minutes: String(minutes) });
}

type Phase = "typing" | "checking" | "wrong" | "passkey";

interface CodeStepProps extends StepBase {
  readonly pending: PendingStep;
  readonly afterReset: boolean;
  readonly passkeyOn: boolean;
  readonly backupOn: boolean;
  readonly onEnded: (why: "expired" | "attempts") => void;
}

/** The code step: the authenticator code or a backup code, and a passkey when the person has one. */
function CodeStep({ pending, afterReset, app, passkeyOn, backupOn, mounted, leaving, done, onEnded, onBack }: CodeStepProps): ReactNode {
  const { publicConfig } = useAuthContext();
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const labelId = useId();
  const backupId = useId();
  const errorId = useId();
  const codeRef = useRef<HTMLInputElement | null>(null);
  const backupRef = useRef<HTMLInputElement | null>(null);
  const passkeyRef = useRef<HTMLButtonElement | null>(null);
  const [mode, setMode] = useState<"code" | "backup">("code");
  const [digits, setDigits] = useState("");
  const [backup, setBackup] = useState("");
  const [phase, setPhase] = useState<Phase>("typing");
  const [refusal, setRefusal] = useState<string | null>(null);
  const [wait, startWait] = useWait(mounted);
  const checking = phase === "checking";
  const waitingPasskey = phase === "passkey";
  const held = checking || waitingPasskey || wait !== null || leaving;

  useEffect(() => {
    (mode === "code" ? codeRef : backupRef).current?.focus();
  }, [mode]);

  const settle = (result: StepResult, method: "code" | "backup" | "passkey"): void => {
    if (result.ok) {
      setDigits("");
      setBackup("");
      // The button keeps waiting until the browser leaves.
      done(result.redirect);
      return;
    }
    setDigits("");
    switch (result.error) {
      case "too_many_attempts":
        onEnded("attempts");
        return;
      case "challenge_expired":
      case "gone":
        onEnded("expired");
        return;
      case "rate_limited":
        setPhase("typing");
        startWait(result.retryAfterSeconds);
        return;
      case "cancelled":
        // A closed prompt is quiet: back to the choices, with the passkey button where the person left it.
        setPhase("typing");
        passkeyRef.current?.focus();
        return;
      case "wrong_code":
        if (method === "passkey") {
          setPhase("typing");
          setRefusal(text.passkeySignInFailed);
        } else setPhase("wrong");
        break;
      default:
        setPhase("typing");
        setRefusal(text.signInFailed);
    }
    (method === "backup" ? backupRef : codeRef).current?.focus();
  };

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (held) return;
    const code = mode === "code" ? digits : backup.trim();
    if (mode === "code" ? code.length !== CODE_LENGTH : code === "") {
      (mode === "code" ? codeRef : backupRef).current?.focus();
      return;
    }
    setPhase("checking");
    setRefusal(null);
    const result = await verifySecondStep(publicConfig.basePath, mode === "code" ? "authenticator" : "backup_code", code);
    if (!mounted.current) return;
    if (!result.ok && mode === "backup") setBackup("");
    settle(result, mode);
  };

  const withPasskey = async (): Promise<void> => {
    if (held) return;
    setPhase("passkey");
    setRefusal(null);
    const result = await verifySecondStepWithPasskey(publicConfig.basePath);
    if (!mounted.current) return;
    settle(result, "passkey");
  };

  const swap = (): void => {
    if (checking || waitingPasskey) return;
    setDigits("");
    setBackup("");
    setRefusal(null);
    if (phase === "wrong") setPhase("typing");
    setMode(mode === "code" ? "backup" : "code");
  };

  const wrong = phase === "wrong";
  const field =
    mode === "code" ? (
      <div className={part("field")}>
        <label className={part("fieldLabel")} id={labelId} htmlFor={`${labelId}-input`}>
          {text.secondStepCodeLabel}
        </label>
        <CodeField
          labelId={labelId}
          inputRef={codeRef}
          digits={digits}
          onDigits={(next) => {
            if (held) return;
            setDigits(next);
            if (wrong && next !== "") setPhase("typing");
          }}
          state={wrong ? "wrong" : held ? "held" : undefined}
          describedBy={wrong ? errorId : undefined}
        />
        {wrong ? (
          <p className={part("fieldHelp")} id={errorId} data-evo-error="" role="alert">
            <Icon name="alertCircle" size={13} />
            <span>{text.emailCodeWrong}</span>
          </p>
        ) : null}
      </div>
    ) : (
      <div className={part("field")}>
        <label className={part("fieldLabel")} htmlFor={backupId}>
          {text.backupCodeLabel}
        </label>
        <span data-evo-input-icon="">
          <Icon name="key" />
          <input
            ref={backupRef}
            id={backupId}
            className={part("input")}
            type="text"
            name="backup-code"
            autoComplete="one-time-code"
            autoCapitalize="characters"
            spellCheck={false}
            data-evo-code-input=""
            placeholder={text.backupCodePlaceholder}
            value={backup}
            readOnly={held}
            aria-invalid={wrong ? true : undefined}
            aria-describedby={wrong ? errorId : undefined}
            onChange={(event) => {
              setBackup(event.target.value);
              if (wrong) setPhase("typing");
            }}
          />
        </span>
        {wrong ? (
          <p className={part("fieldHelp")} id={errorId} data-evo-error="" role="alert">
            <Icon name="alertCircle" size={13} />
            <span>{text.backupCodeWrong}</span>
          </p>
        ) : (
          <p data-evo-code-note="">
            <Icon name="checkCircle" size={13} />
            <span>{text.backupCodeNote}</span>
          </p>
        )}
      </div>
    );

  return (
    <CardFrame titleId={titleId}>
      {afterReset ? (
        <p role="status" data-evo-done-note="">
          <Icon name="checkCircle" size={15} />
          <span>{text.secondStepAfterReset}</span>
        </p>
      ) : null}
      <div className={part("header")} data-evo-tight="">
        <h2 id={titleId} className={part("title")}>
          {text.secondStepTitle}
        </h2>
      </div>
      <AccountChip account={pending.account} />
      <p data-evo-lede="">{mode === "code" ? text.secondStepCodeLede : text.secondStepBackupLede}</p>
      {wait !== null ? <Refusal text={waitText(wait, text)} icon="clock" /> : <Refusal text={refusal} />}
      <form data-evo-code-form="" noValidate onSubmit={(event) => void submit(event)}>
        {field}
        <button type="submit" className={part("button")} data-evo-kind="primary" data-evo-size="lg" aria-disabled={held ? true : undefined} aria-busy={checking ? true : undefined}>
          {checking ? <Icon name="spinner" size={14} /> : null}
          {checking ? text.emailSigningIn : text.emailSignIn}
        </button>
      </form>
      {passkeyOn ? (
        <>
          <div role="separator" data-evo-divider="">
            <span />
            {text.emailOr}
            <span />
          </div>
          <ul className={part("providerList")}>
            <li>
              <button
                ref={passkeyRef}
                type="button"
                className={part("providerButton")}
                aria-disabled={held ? true : undefined}
                aria-busy={waitingPasskey ? true : undefined}
                onClick={() => void withPasskey()}
              >
                <PasskeyTile />
                <span>{waitingPasskey ? text.passkeyWaiting : text.usePasskey}</span>
                <Icon name={waitingPasskey ? "spinner" : "chevronRight"} size={14} />
              </button>
            </li>
          </ul>
          {waitingPasskey ? (
            <p role="status" className={part("notice")} data-evo-wait-note="">
              <Icon name="passkey" />
              <span>{text.secondStepPasskeyWait}</span>
            </p>
          ) : null}
        </>
      ) : null}
      <p data-evo-hint="" data-evo-lost="">
        <Icon name="help" />
        <span>{formatMessage(text.secondStepLost, { app })}</span>
      </p>
      <StepFoot
        backText={text.secondStepBack}
        onBack={onBack}
        right={
          backupOn ? (
            <button type="button" data-evo-text-button="" aria-disabled={checking || waitingPasskey ? true : undefined} onClick={swap}>
              <Icon name={mode === "code" ? "key" : "phone"} size={14} />
              {mode === "code" ? text.useBackupCode : text.useAuthenticator}
            </button>
          ) : null
        }
      />
    </CardFrame>
  );
}

interface PasskeyOnlyProps extends StepBase {
  readonly pending: PendingStep;
  readonly supported: boolean;
  readonly onEnded: (why: "expired" | "attempts") => void;
}

/** Under required, a person with a passkey and no authenticator: the passkey is the step (section 14 point 7). */
function PasskeyOnlyStep({ pending, app, supported, mounted, leaving, done, onEnded, onBack }: PasskeyOnlyProps): ReactNode {
  const { publicConfig } = useAuthContext();
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const [waiting, setWaiting] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [wait, startWait] = useWait(mounted);
  const held = waiting || wait !== null || leaving || !supported;

  const withPasskey = async (): Promise<void> => {
    if (held) return;
    setWaiting(true);
    setRefusal(null);
    const result = await verifySecondStepWithPasskey(publicConfig.basePath);
    if (!mounted.current) return;
    if (result.ok) {
      done(result.redirect);
      return;
    }
    setWaiting(false);
    if (result.error === "too_many_attempts") onEnded("attempts");
    else if (result.error === "challenge_expired" || result.error === "gone") onEnded("expired");
    else if (result.error === "rate_limited") startWait(result.retryAfterSeconds);
    else if (result.error !== "cancelled") setRefusal(text.passkeySignInFailed);
  };

  return (
    <CardFrame titleId={titleId}>
      <div className={part("header")} data-evo-tight="">
        <h2 id={titleId} className={part("title")}>
          {text.secondStepTitle}
        </h2>
      </div>
      <AccountChip account={pending.account} />
      <p data-evo-lede="">{formatMessage(text.secondStepPasskeyOnly, { app })}</p>
      {wait !== null ? <Refusal text={waitText(wait, text)} icon="clock" /> : <Refusal text={refusal} />}
      <button
        type="button"
        className={part("button")}
        data-evo-kind="primary"
        data-evo-size="lg"
        aria-disabled={held ? true : undefined}
        aria-busy={waiting ? true : undefined}
        onClick={() => void withPasskey()}
      >
        <Icon name={waiting ? "spinner" : "passkey"} size={14} />
        {waiting ? text.passkeyWaiting : text.usePasskey}
      </button>
      <p data-evo-hint="" data-evo-lost="">
        <Icon name="help" />
        <span>{formatMessage(text.secondStepPasskeyLost, { app })}</span>
      </p>
      <StepFoot backText={text.secondStepBack} onBack={onBack} />
    </CardFrame>
  );
}

/** The step has ended: the ten minutes ran out, or the fifth wrong code; "Start again" goes back to the first step. */
function EndedCard({ account, why, leaving, onStartAgain }: { readonly account: string; readonly why: "expired" | "attempts"; readonly leaving: boolean; readonly onStartAgain: () => void }): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    buttonRef.current?.focus();
  }, []);
  return (
    <CardFrame titleId={titleId} landing>
      <span data-evo-halo="" aria-hidden="true">
        {why === "expired" ? <EmailIcon name="clock" size={20} /> : <Icon name="alertCircle" size={20} />}
      </span>
      <h2 id={titleId} className={part("title")}>
        {text.secondStepEndedTitle}
      </h2>
      <AccountChip account={account} />
      <p>{why === "expired" ? text.secondStepExpired : text.secondStepTooMany}</p>
      <button ref={buttonRef} type="button" className={part("button")} data-evo-kind="primary" data-evo-size="lg" aria-disabled={leaving ? true : undefined} onClick={onStartAgain}>
        {text.secondStepStartAgain}
      </button>
    </CardFrame>
  );
}

interface SetUpProps extends StepBase {
  readonly account: string;
  readonly onEnded: () => void;
}

type SetUpPhase = "loading" | "typing" | "checking" | "wrong" | "failed";

/** Set-up during sign-in, under required: the authenticator only; a right code signs the person in, then the codes. */
function SetUpDuringSignIn({ app, mounted, leaving, done, onEnded, onBack }: SetUpProps): ReactNode {
  const { publicConfig } = useAuthContext();
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [secret, setSecret] = useState<AuthenticatorSecret | null>(null);
  const [phase, setPhase] = useState<SetUpPhase>("loading");
  const [digits, setDigits] = useState("");
  const [refusal, setRefusal] = useState<string | null>(null);
  const [codes, setCodes] = useState<{ readonly codes: readonly string[]; readonly redirect: string | null; readonly label: string } | null>(null);
  const started = useRef(false);

  const start = useCallback(async (): Promise<void> => {
    setPhase("loading");
    setRefusal(null);
    const result = await startAuthenticator(null, publicConfig.basePath);
    if (!mounted.current) return;
    if (result.ok) {
      setSecret(result.value);
      setPhase("typing");
      return;
    }
    if (result.error === "challenge_expired" || result.error === "not_found") {
      onEnded();
      return;
    }
    setPhase("failed");
    setRefusal(result.error === "rate_limited" ? text.confirmRateLimited : text.setupFailed);
  }, [publicConfig.basePath, mounted, onEnded, text]);

  // One start per mount; React's development double effect does not make a second secret.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void start();
  }, [start]);

  useEffect(() => {
    if (phase === "typing" && secret !== null) inputRef.current?.focus();
  }, [phase, secret]);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (phase === "checking" || phase === "loading" || leaving || secret === null) return;
    if (digits.length !== CODE_LENGTH) {
      inputRef.current?.focus();
      return;
    }
    setPhase("checking");
    setRefusal(null);
    const result = await confirmAuthenticator(null, publicConfig.basePath, digits);
    if (!mounted.current) return;
    setDigits("");
    if (result.ok && result.value.backupCodes !== null) {
      setCodes({ codes: result.value.backupCodes, redirect: result.value.redirect, label: secret.label });
      setSecret(null);
      return;
    }
    if (!result.ok && result.error === "wrong_code") setPhase("wrong");
    else if (!result.ok && (result.error === "challenge_expired" || result.error === "not_found")) onEnded();
    else {
      setPhase("typing");
      setRefusal(!result.ok && result.error === "rate_limited" ? text.confirmRateLimited : text.setupFailed);
    }
    inputRef.current?.focus();
  };

  if (codes !== null) {
    return (
      <CardFrame titleId={titleId} wide>
        <p role="status" data-evo-done-note="">
          <Icon name="checkCircle" size={15} />
          <span>{text.codesOn}</span>
        </p>
        <div className={part("header")} data-evo-tight="">
          <h2 id={titleId} className={part("title")}>
            {text.codesTitle}
          </h2>
        </div>
        <p data-evo-lede="">{text.codesLede}</p>
        <CodesBlock codes={codes.codes} side={text.codesKeep} heading={formatMessage(text.codesFileHeading, { app, account: codes.label })} />
        <button
          type="button"
          className={part("button")}
          data-evo-kind="primary"
          data-evo-size="lg"
          data-evo-after-codes=""
          onClick={() => {
            const { redirect } = codes;
            setCodes(null);
            done(redirect);
          }}
        >
          {text.codesContinue}
        </button>
      </CardFrame>
    );
  }

  const checking = phase === "checking";
  return (
    <CardFrame titleId={titleId} wide>
      <div className={part("header")} data-evo-tight="">
        <h2 id={titleId} className={part("title")}>
          {text.setupTitle}
        </h2>
      </div>
      <p data-evo-lede="">{formatMessage(text.setupRequiredLede, { app })}</p>
      <Refusal text={refusal} />
      <form data-evo-setup-form="" noValidate onSubmit={(event) => void submit(event)}>
        {secret !== null ? (
          <SetupView
            secret={secret}
            digits={digits}
            onDigits={(next) => {
              if (checking) return;
              setDigits(next);
              if (phase === "wrong" && next !== "") setPhase("typing");
            }}
            inputRef={inputRef}
            state={phase === "wrong" ? "wrong" : checking ? "held" : undefined}
            app={secret.issuer}
          />
        ) : phase === "loading" ? (
          <p className={part("notice")}>{text.loading}</p>
        ) : null}
        {phase === "failed" ? (
          <button type="button" className={part("button")} data-evo-kind="secondary" onClick={() => void start()}>
            {text.retry}
          </button>
        ) : (
          <button
            type="submit"
            className={part("button")}
            data-evo-kind="primary"
            data-evo-size="lg"
            aria-disabled={checking || secret === null || leaving ? true : undefined}
            aria-busy={checking ? true : undefined}
          >
            {checking ? <Icon name="spinner" size={14} /> : null}
            {checking ? text.setupTurningOn : text.setupTurnOnSignIn}
          </button>
        )}
      </form>
      <StepFoot backText={text.secondStepBack} onBack={onBack} />
    </CardFrame>
  );
}
