// SPDX-License-Identifier: MIT
// Passkey sign-up's own screens (ARC-0130, REQ-0194), in the approved look of the sign-up card and the link's page:
// S3 and S4, naming the passkey and waiting for the browser's prompt, and the landing an emailed sign-up link opens.
// S1 and S2 are the sign-up card's address form and the shared code step (signUp.tsx, emailSignIn.tsx).
//
// S3 does not run on the challenge clock (review 17 section 12 point 7): "Create passkey" checks the name with the
// server's rule first, so a refused name never leaves an orphan passkey on the device, and then always fetches fresh
// options right before the prompt. A cancelled prompt comes back to S3 quietly. Nothing of the flow is kept beyond the
// address in localStorage that the email steps already keep.

import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";

import { usePartClass } from "../appearance/index.js";
import { forgetAddress, recalledAddress } from "../email/address.js";
import { formatMessage, useLocalization } from "../localization/index.js";
import { MAX_PASSKEY_NAME, createPasskeyForSignUp, isPasskeyName, provePasskeySignUpLink } from "../passkeys/api.js";
import { EmailIcon } from "./emailIcons.js";
import { CardFrame, LinkDead, LinkOtherBrowser, Refusal, StepFoot, finish, withAddress } from "./emailSignIn.js";
import { Icon } from "./icons.js";
import { defaultPasskeyName } from "./passkeysSection.js";
import { waitMinutes } from "./secondFactorParts.js";

/** S3's refusals: the generic one, a refused name, an address that got an account meanwhile, an expired sign-up. */
type NameRefusal = "failed" | "name" | "taken" | "expired";

export interface PasskeyNameStepProps {
  readonly basePath: string;
  /** Where a finished sign-up goes, or null for the page the user is on. */
  readonly back: string | null;
  readonly mounted: { readonly current: boolean };
  /** "Use a different address" and "Start again": back to S1. */
  readonly onRestart: () => void;
  /** "Sign in instead", after address_taken. */
  readonly onSignIn: () => void;
}

/** S3, name the passkey, and S4, waiting for it: the name field, "Create passkey", then the browser's prompt. */
export function PasskeyNameStep({ basePath, back, mounted, onRestart, onSignIn }: PasskeyNameStepProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const fieldId = useId();
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [name, setName] = useState(() => defaultPasskeyName(typeof navigator === "undefined" ? "" : navigator.userAgent, text));
  const [waiting, setWaiting] = useState(false);
  const [refusal, setRefusal] = useState<NameRefusal | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const create = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (waiting) return;
    const chosen = name.trim();
    if (!isPasskeyName(chosen)) {
      setRefusal("name");
      inputRef.current?.focus();
      return;
    }
    setRefusal(null);
    setWaiting(true);
    const result = await createPasskeyForSignUp(basePath, chosen);
    if (!mounted.current) return;
    if (result.ok) {
      // The button keeps waiting until the browser leaves.
      finish(back);
      return;
    }
    setWaiting(false);
    if (result.error === "cancelled") return;
    setRefusal(result.error === "address_taken" ? "taken" : result.error === "expired" ? "expired" : result.error === "passkey_name" ? "name" : "failed");
  };

  const line =
    refusal === "name"
      ? text.passkeyNameRefused
      : refusal === "taken"
        ? text.passkeySignUpTaken
        : refusal === "expired"
          ? text.passkeySignUpExpired
          : refusal === "failed"
            ? text.passkeySignUpFailed
            : null;
  const ended = refusal === "taken" || refusal === "expired";

  return (
    <CardFrame titleId={titleId}>
      <div className={part("header")} data-evo-tight="">
        <h2 id={titleId} className={part("title")}>
          {text.passkeySignUpNameTitle}
        </h2>
      </div>
      <p data-evo-lede="">{text.passkeySignUpNameBody}</p>
      <Refusal text={line} />
      <form data-evo-passkey-form="" noValidate onSubmit={(event) => void create(event)}>
        <div className={part("field")}>
          <label className={part("fieldLabel")} htmlFor={fieldId}>
            {text.namePasskeyField}
          </label>
          <span data-evo-input-icon="">
            <Icon name="passkey" />
            <input
              ref={inputRef}
              id={fieldId}
              className={part("input")}
              type="text"
              name="passkey-name"
              autoComplete="off"
              spellCheck={false}
              maxLength={MAX_PASSKEY_NAME}
              value={name}
              readOnly={waiting || ended}
              aria-invalid={refusal === "name" ? true : undefined}
              aria-describedby={hintId}
              onChange={(event) => {
                setName(event.target.value);
                if (refusal === "name") setRefusal(null);
              }}
            />
          </span>
          <p className={part("fieldHelp")} id={hintId}>
            <span>{text.passkeyNameHint}</span>
          </p>
        </div>
        {ended ? null : (
          <button type="submit" className={part("button")} data-evo-kind="primary" data-evo-size="lg" aria-disabled={waiting ? true : undefined} aria-busy={waiting ? true : undefined}>
            {waiting ? <Icon name="spinner" size={14} /> : null}
            {waiting ? text.passkeyWaiting : text.passkeySignUpCreate}
          </button>
        )}
      </form>
      {waiting ? (
        <p role="status" className={part("notice")} data-evo-wait-note="">
          <Icon name="info" />
          <span>{text.passkeyWaitNote}</span>
        </p>
      ) : null}
      <StepFoot
        backText={text.emailDifferentAddress}
        onBack={() => {
          if (!waiting) onRestart();
        }}
        right={
          refusal === "taken" ? (
            <button type="button" data-evo-text-button="" onClick={onSignIn}>
              {text.passkeySignUpSignIn}
            </button>
          ) : refusal === "expired" ? (
            <button type="button" data-evo-text-button="" onClick={onRestart}>
              {text.passkeySignUpStartAgain}
            </button>
          ) : null
        }
      />
    </CardFrame>
  );
}

export interface PasskeySignUpLandingProps {
  readonly basePath: string;
  readonly token: string;
  /** Whether codes are on too, so the other-browser message can offer typing the code. */
  readonly codeOn: boolean;
  readonly mounted: { readonly current: boolean };
  /** The link proved the address: the sign-up card opens at S3 in this tab. */
  readonly onProved: () => void;
  /** Leaves the landing for the sign-in card. */
  readonly onLeave: () => void;
}

type LandingPhase = "ready" | "proving" | "other" | "dead";

/**
 * The page a passkey sign-up's link opens (review 17 section 12 point 8): loading it sends nothing; only Continue sends
 * the token, in the body of POST /passkeys/sign-up/options, so a mail scanner that opens the link uses nothing up.
 */
export function PasskeySignUpLanding({ basePath, token, codeOn, mounted, onProved, onLeave }: PasskeySignUpLandingProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const [phase, setPhase] = useState<LandingPhase>("ready");
  const [refusal, setRefusal] = useState<string | null>(null);
  const [address] = useState(recalledAddress);

  const press = async (): Promise<void> => {
    if (phase !== "ready") return;
    setPhase("proving");
    setRefusal(null);
    const result = await provePasskeySignUpLink(basePath, token);
    if (!mounted.current) return;
    if (result.ok) {
      onProved();
      return;
    }
    if (result.error === "other_browser") setPhase("other");
    else if (result.error === "dead_link" || result.error === "expired") {
      forgetAddress();
      setPhase("dead");
    } else {
      setPhase("ready");
      setRefusal(
        result.error === "rate_limited" ? formatMessage(text.passkeySignUpWait, { minutes: String(waitMinutes(result.retryAfterSeconds ?? 60)) }) : text.passkeySignUpFailed,
      );
    }
  };

  if (phase === "other") return <LinkOtherBrowser codeOn={codeOn} onLeave={onLeave} />;
  if (phase === "dead") return <LinkDead onLeave={onLeave} />;
  const proving = phase === "proving";
  return (
    <CardFrame titleId={titleId} landing>
      <span data-evo-halo="accent" aria-hidden="true">
        <EmailIcon name="mail" size={20} />
      </span>
      <h2 id={titleId} className={part("title")}>
        {text.passkeySignUpLandingTitle}
      </h2>
      <p>{address === null ? text.passkeySignUpLandingBodyNoAddress : withAddress(text.passkeySignUpLandingBody, address)}</p>
      <Refusal text={refusal} />
      <button
        type="button"
        className={part("button")}
        data-evo-kind="primary"
        data-evo-size="lg"
        aria-disabled={proving ? true : undefined}
        aria-busy={proving ? true : undefined}
        onClick={() => void press()}
      >
        {proving ? <Icon name="spinner" size={14} /> : null}
        {text.emailContinue}
      </button>
    </CardFrame>
  );
}
