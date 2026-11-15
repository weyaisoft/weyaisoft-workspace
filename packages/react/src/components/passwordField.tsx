// SPDX-License-Identifier: MIT
// The parts every password screen shares (PRD/mockups/REQ-0170.html and REQ-0171.html): the password input with its
// show and hide control, and the rules under a new password.
//
// The input is a controlled field whose value lives only in the form that renders it; nothing here keeps, logs or sends
// it. Showing the password is this field's own state and starts hidden every time the field is drawn again.
//
// The rules follow publicConfig.password (review 15 section 5, the last part): the bar has one segment per character of
// minLength, 15 when the member is absent, and the line about data breaches shows only while breachCheck is true. The
// bar counts; it does not grade, since the minimum is the only rule there is and the breach check runs on submit. The
// segments share the bar's width by the stylesheet's auto columns, so no style attribute is written.

import { type ReactNode, type Ref, useState } from "react";

import { usePartClass } from "../appearance/index.js";
import { formatMessage, useLocalization } from "../localization/index.js";
import { useAuthContext } from "../provider/index.js";
import type { PasswordRefusal } from "../email/password.js";
import { Icon } from "./icons.js";

/** The minimum when publicConfig carries no password member: the config's default. */
export const DEFAULT_MIN_LENGTH = 15;

/** The longest password the server takes, in characters. */
export const MAX_PASSWORD_LENGTH = 128;

/** A password's length as the server counts it: Unicode code points. */
export const lengthOf = (value: string): number => [...value].length;

export interface PasswordPolicy {
  readonly minLength: number;
  readonly breachCheck: boolean;
}

/** The app's password rules from publicConfig, or the default minimum and no breach line when it sends none. */
export function usePasswordPolicy(): PasswordPolicy {
  const { publicConfig } = useAuthContext();
  const password = publicConfig.password;
  return password === undefined ? { minLength: DEFAULT_MIN_LENGTH, breachCheck: false } : { minLength: password.minLength, breachCheck: password.breachCheck };
}

export interface PasswordInputProps {
  readonly id: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** current-password where an existing password is typed, new-password where one is chosen. */
  readonly autoComplete: "current-password" | "new-password";
  /** card: the sign-in card's 40 px field with the lock; row: the profile's and the dialog's field. */
  readonly variant?: "card" | "row";
  readonly invalid?: boolean;
  readonly readOnly?: boolean;
  readonly describedBy?: string | undefined;
  readonly inputRef?: Ref<HTMLInputElement>;
  readonly autoFocus?: boolean;
}

export function PasswordInput({ id, value, onChange, autoComplete, variant = "card", invalid = false, readOnly = false, describedBy, inputRef, autoFocus }: PasswordInputProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const [shown, setShown] = useState(false);
  return (
    <span data-evo-password={variant} data-evo-input-icon={variant === "card" ? "" : undefined}>
      {variant === "card" ? <Icon name="lock" /> : null}
      <input
        ref={inputRef}
        id={id}
        className={part(variant === "card" ? "input" : "passkeyField")}
        type={shown ? "text" : "password"}
        name="password"
        autoComplete={autoComplete}
        autoCapitalize="none"
        spellCheck={false}
        value={value}
        readOnly={readOnly}
        autoFocus={autoFocus}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.value)}
      />
      <button type="button" data-evo-password-eye="" aria-label={shown ? text.hidePassword : text.showPassword} aria-pressed={shown} onClick={() => setShown((now) => !now)}>
        <Icon name={shown ? "eyeOff" : "eye"} />
      </button>
    </span>
  );
}

export interface PasswordRulesProps {
  readonly id: string;
  /** The password's length in characters. */
  readonly length: number;
  readonly policy: PasswordPolicy;
  /** The refusal the last attempt met, which the rule lines show in red until the person types again. */
  readonly refusal: PasswordRefusal | null;
}

/** The bar and the rule lines under a new password. */
export function PasswordRules({ id, length, policy, refusal }: PasswordRulesProps): ReactNode {
  const text = useLocalization();
  const min = policy.minLength;
  const short = refusal === "password_too_short";
  const met = length >= min && !short;
  const ticks: ReactNode[] = [];
  for (let i = 0; i < min; i++) ticks.push(<span key={i} data-evo-on={i < length ? "" : undefined} />);
  return (
    <div id={id} data-evo-rules={short ? "short" : met ? "met" : ""} aria-live="polite">
      <div data-evo-ticks="" aria-hidden="true">
        {ticks}
      </div>
      <div data-evo-rule={short ? "bad" : met ? "ok" : ""}>
        <Icon name={short ? "xCircle" : met ? "checkCircle" : "circle"} size={14} />
        <span>{formatMessage(text.passwordRuleLength, { min: String(min) })}</span>
        <span data-evo-rule-count="">{met ? String(length) : formatMessage(text.passwordRuleCount, { count: String(length), min: String(min) })}</span>
      </div>
      {policy.breachCheck ? (
        <div data-evo-rule={refusal === "password_breached" ? "bad" : ""}>
          <Icon name={refusal === "password_breached" ? "xCircle" : "shieldCheck"} size={14} />
          <span>{refusal === "password_breached" ? text.passwordRuleBreached : text.passwordRuleBreach}</span>
          <span data-evo-rule-count="" />
        </div>
      ) : null}
    </div>
  );
}

/** The sentence for a refused new password, with the numbers filled in. */
export function refusalText(refusal: PasswordRefusal, length: number, min: number, text: ReturnType<typeof useLocalization>): string {
  if (refusal === "password_too_short") return formatMessage(text.passwordTooShort, { min: String(min), count: String(length) });
  if (refusal === "password_too_long") return formatMessage(text.passwordTooLong, { count: String(length) });
  return text.passwordBreached;
}

/** The refusal the screen can tell before sending: too short or too long. The breach check is the server's. */
export function localRefusal(value: string, min: number): PasswordRefusal | null {
  const length = lengthOf(value);
  if (length < min) return "password_too_short";
  if (length > MAX_PASSWORD_LENGTH) return "password_too_long";
  return null;
}

/** The error line under a refused new password. */
export function PasswordError({ id, refusal, length, policy }: { readonly id: string; readonly refusal: PasswordRefusal | null; readonly length: number; readonly policy: PasswordPolicy }): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  if (refusal === null) return null;
  return (
    <p className={part("fieldHelp")} id={id} data-evo-error="" role="alert">
      <Icon name="alertCircle" size={13} />
      <span>{refusalText(refusal, length, policy.minLength, text)}</span>
    </p>
  );
}
