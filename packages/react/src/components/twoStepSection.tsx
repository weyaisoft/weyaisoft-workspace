// SPDX-License-Identifier: MIT
// UserProfile's "Two-step sign-in" section (ARC-0123, REQ-0190; review 16 sections 10 and 13 to 15), shown while
// publicConfig's secondFactor member says enabled, beside the Passkeys section and built like it.
//
// Off: what it does, and "Set up" ("Set up an authenticator app" for a person who has a passkey under required, the only
// place that offers it). On: the authenticator with "On since", "Replace authenticator" and "Turn off", and the backup
// codes left with "New backup codes", with a warning at two or fewer and another at none.
//
// Setting up, replacing and new codes each need a recent confirmation of identity and use it up. The control asks the
// server first; when a confirmation is needed the confirm-identity dialog opens with the action's own title and line,
// and once the person has confirmed the action is sent again. Set-up opens the set-up view (the QR code, "Can't scan?",
// the code); a right code turns it on and the ten backup codes show once. Replacing shows the set-up view for the new
// authenticator; the old one works until the new one's code is right, and the backup codes stay. New codes show once.
// Turning off opens its own dialog, with "Your other devices will be signed out." and, under required, what the next
// sign-in will ask; when the server asks for a confirmation, the confirm-identity choices show inside it and the removal
// is sent again once the person has confirmed.
//
// A person with no way to confirm in place (only a provider) goes through the profile's pending-action round trip for
// set-up; back on the page the dialog says they confirmed, and set-up starts on their next click.
//
// The secret, the QR code and the codes live in this section's state only while their view is shown; leaving the view
// drops them. Nothing is logged or stored.

import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { usePartClass } from "../appearance/index.js";
import type { UserSecondFactor } from "../hooks/index.js";
import type { GetToken } from "../hooks/request.js";
import { type ResolvedLocalization, formatMessage, useLocalization } from "../localization/index.js";
import { type AuthenticatorSecret, confirmAuthenticator, regenerateBackupCodes, removeSecondFactor, startAuthenticator } from "../secondFactor/api.js";
import { Dialog } from "./dialog.js";
import { CODE_LENGTH } from "./emailSignIn.js";
import { Icon, OutlineTile } from "./icons.js";
import { type ConfirmedVia, type IdentityMethods, confirmsInPlace, useIdentityConfirm } from "./identityConfirm.js";
import type { ProfileAction } from "./reverify.js";
import { CodesBlock, SetupView, useAppName } from "./secondFactorParts.js";
import { Moment } from "./time.js";

export interface TwoStepSectionProps {
  /** GET /me's secondFactor; undefined until it has answered. */
  readonly secondFactor: UserSecondFactor | undefined;
  /** publicConfig.secondFactor.required. */
  readonly required: boolean;
  /** True when the person has a passkey. */
  readonly hasPasskey: boolean;
  readonly methods: IdentityMethods;
  /** Runs the passkey confirmation (usePasskeys().reverify). */
  readonly reverifyWithPasskey: () => Promise<{ readonly ok: boolean; readonly error?: string }>;
  /** The provider the person confirms with, for the round trip's lines. */
  readonly provider: { readonly label: string } | null;
  readonly getToken: GetToken;
  readonly basePath: string;
  readonly appName: string | null;
  /** The account the backup codes' file names: the person's address, or their name. */
  readonly account: string;
  /** Set-up the profile came back to from the provider's confirmation. */
  readonly returned: boolean;
  readonly onReturnSeen: () => void;
  /** Starts the provider's confirmation for an action; false when there is none to start. */
  readonly startProviderReverification: (action: ProfileAction) => boolean;
  /** Called after a change, so GET /me and the sessions are read again. */
  readonly onChanged: () => void;
}

type Action = "setup" | "replace" | "codes";
type Editor =
  | { readonly kind: "setup" | "replace"; readonly secret: AuthenticatorSecret; readonly confirmed: ConfirmedVia | "provider" | null }
  | { readonly kind: "codes"; readonly codes: readonly string[]; readonly first: boolean };
type ConfirmDialog = { readonly action: Action; readonly returned: boolean };
type Line = "turned-off" | "replaced";

function codesText(count: number, text: ResolvedLocalization): string {
  return count === 0 ? text.twoStepCodesNone : count === 1 ? text.twoStepCodesLeftOne : formatMessage(text.twoStepCodesLeft, { count: String(count) });
}

export function TwoStepSection(props: TwoStepSectionProps): ReactNode {
  const { secondFactor, required, hasPasskey, methods, reverifyWithPasskey, provider, getToken, basePath, appName, account, returned, onReturnSeen, startProviderReverification, onChanged } = props;
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const app = useAppName(appName);
  const inPlace = confirmsInPlace(methods);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [digits, setDigits] = useState("");
  const [phase, setPhase] = useState<"typing" | "checking" | "wrong">("typing");
  const [starting, setStarting] = useState<Action | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [line, setLine] = useState<Line | null>(null);
  const [fresh, setFresh] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmDialog | null>(null);
  const [offOpen, setOffOpen] = useState(false);
  const [offChoosing, setOffChoosing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [offProblem, setOffProblem] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Back from the provider's confirmation for set-up: the dialog says so, and set-up starts on the next click.
  useEffect(() => {
    if (!returned) return;
    onReturnSeen();
    setConfirm({ action: "setup", returned: true });
  }, [returned, onReturnSeen]);

  useEffect(() => {
    if (editor !== null && editor.kind !== "codes") inputRef.current?.focus();
  }, [editor]);

  // ---- setting up, replacing, new codes ----

  /** Sends an action; on a needed confirmation opens the confirm dialog, unless it was just confirmed. */
  const run = async (action: Action, confirmed: ConfirmedVia | "provider" | null): Promise<void> => {
    if (starting !== null) return;
    setStarting(action);
    setProblem(null);
    setLine(null);
    setFresh(false);
    if (action === "codes") {
      const result = await regenerateBackupCodes(getToken, basePath);
      if (!mounted.current) return;
      setStarting(null);
      if (result.ok) {
        setConfirm(null);
        setEditor({ kind: "codes", codes: result.value, first: false });
        onChanged();
      } else if (result.error === "reverification_required" && confirmed === null) openConfirm(action);
      else setProblem(result.error === "rate_limited" ? text.confirmRateLimited : text.twoStepChangeFailed);
      return;
    }
    const result = await startAuthenticator(getToken, basePath);
    if (!mounted.current) return;
    setStarting(null);
    if (result.ok) {
      setConfirm(null);
      setDigits("");
      setPhase("typing");
      setEditor({ kind: action, secret: result.value, confirmed });
    } else if (result.error === "reverification_required" && confirmed === null) openConfirm(action);
    else setProblem(result.error === "rate_limited" ? text.confirmRateLimited : text.setupFailed);
  };

  /** A click on set-up, replace or new codes: the control gets focus back when its confirmation closes. */
  const runFrom = (opener: HTMLButtonElement, action: Action): void => {
    openerRef.current = opener;
    void run(action, null);
  };

  const openConfirm = (action: Action): void => {
    dialogConfirm.reset();
    setConfirm({ action, returned: false });
  };

  const dialogConfirm = useIdentityConfirm({
    methods,
    intro: confirm === null ? undefined : confirm.action === "codes" ? text.twoStepNewCodesConfirm : confirm.action === "replace" ? text.twoStepReplaceConfirm : text.twoStepSetUpConfirm,
    getToken,
    basePath,
    reverifyWithPasskey,
    onConfirmed: (via) => {
      if (confirm !== null) void run(confirm.action, via);
    },
    onProvider: () => {
      if (!startProviderReverification({ kind: "two-step-setup" })) setProblem(text.accountActionUnavailable);
    },
  });

  const closeConfirm = (): void => {
    if (dialogConfirm.busy || starting !== null) return;
    setConfirm(null);
    dialogConfirm.reset();
  };

  const submitCode = async (): Promise<void> => {
    if (editor === null || editor.kind === "codes" || phase === "checking") return;
    if (digits.length !== CODE_LENGTH) {
      inputRef.current?.focus();
      return;
    }
    setPhase("checking");
    setProblem(null);
    const result = await confirmAuthenticator(getToken, basePath, digits);
    if (!mounted.current) return;
    setDigits("");
    if (result.ok) {
      setPhase("typing");
      if (result.value.backupCodes !== null) setEditor({ kind: "codes", codes: result.value.backupCodes, first: true });
      else {
        setEditor(null);
        setLine("replaced");
        setFresh(true);
      }
      onChanged();
      return;
    }
    if (result.error === "wrong_code") setPhase("wrong");
    else {
      setPhase("typing");
      setProblem(result.error === "challenge_expired" ? text.setupTimedOut : result.error === "rate_limited" ? text.confirmRateLimited : text.setupFailed);
      if (result.error === "challenge_expired") setEditor(null);
    }
    inputRef.current?.focus();
  };

  const leaveEditor = (): void => {
    if (phase === "checking") return;
    setEditor(null);
    setDigits("");
    setPhase("typing");
  };

  // ---- turning off ----

  const openOff = (opener: HTMLButtonElement): void => {
    openerRef.current = opener;
    setProblem(null);
    setLine(null);
    setOffProblem(null);
    setOffChoosing(false);
    offConfirm.reset();
    setOffOpen(true);
  };

  const turnOff = async (): Promise<void> => {
    if (removing) return;
    setRemoving(true);
    setOffProblem(null);
    const result = await removeSecondFactor(getToken, basePath);
    if (!mounted.current) return;
    setRemoving(false);
    if (result.ok) {
      setOffOpen(false);
      setOffChoosing(false);
      setLine("turned-off");
      onChanged();
      return;
    }
    if (result.error === "reverification_required" && inPlace) {
      offConfirm.reset();
      setOffChoosing(true);
      return;
    }
    setOffProblem(result.error === "not_found" ? text.accountActionUnavailable : text.twoStepTurnOffFailed);
  };

  const offConfirm = useIdentityConfirm({
    methods,
    intro: text.confirmIdentityNeeded,
    getToken,
    basePath,
    reverifyWithPasskey,
    onConfirmed: () => {
      setOffChoosing(false);
      void turnOff();
    },
    onProvider: () => setOffProblem(text.accountActionUnavailable),
  });

  const closeOff = (): void => {
    if (offConfirm.busy || removing) return;
    setOffOpen(false);
    setOffChoosing(false);
  };

  // ---- the views ----

  const on = secondFactor?.authenticator === true;
  const left = secondFactor?.backupCodesRemaining ?? 0;

  const confirmedChip = (via: ConfirmedVia | "provider" | null): ReactNode => {
    if (via === null) return null;
    const words =
      via === "passkey"
        ? text.passkeyConfirmedWithPasskey
        : via === "password"
          ? text.confirmedWithPassword
          : via === "code"
            ? text.confirmedWithCode
            : via === "authenticator"
              ? text.twoStepConfirmedWithAuthenticator
              : via === "backup_code"
                ? text.twoStepConfirmedWithBackupCode
                : formatMessage(text.passkeyConfirmedWith, { provider: provider?.label ?? "" });
    return (
      <span data-evo-confirmed="">
        <Icon name="shieldCheck" size={13} />
        {words}
      </span>
    );
  };

  let body: ReactNode;
  if (editor !== null && editor.kind !== "codes") {
    const replace = editor.kind === "replace";
    const checking = phase === "checking";
    body = (
      <div className={part("list")}>
        <form
          data-evo-two-step-editor=""
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submitCode();
          }}
        >
          <div data-evo-edit-head="">
            <OutlineTile name={replace ? "refresh" : "shield"} />
            <b>{replace ? text.setupReplaceTitle : text.setupTitle}</b>
            {confirmedChip(editor.confirmed)}
          </div>
          {replace ? (
            <p data-evo-edit-note="">
              <Icon name="info" size={14} />
              <span>{text.setupReplaceNote}</span>
            </p>
          ) : null}
          <SetupView
            secret={editor.secret}
            digits={digits}
            onDigits={(next) => {
              if (checking) return;
              setDigits(next);
              if (phase === "wrong" && next !== "") setPhase("typing");
            }}
            inputRef={inputRef}
            state={phase === "wrong" ? "wrong" : checking ? "held" : undefined}
            app={editor.secret.issuer}
            small
          />
          <div data-evo-edit-actions="">
            <button type="submit" className={part("confirmButton")} data-evo-variant="primary" aria-disabled={checking ? true : undefined} aria-busy={checking ? true : undefined}>
              {checking ? <Icon name="spinner" size={14} /> : null}
              {checking ? (replace ? text.setupReplacing : text.setupTurningOn) : replace ? text.setupReplace : text.setupTurnOn}
            </button>
            <button type="button" className={part("revokeButton")} aria-disabled={checking ? true : undefined} onClick={leaveEditor}>
              {text.cancel}
            </button>
          </div>
        </form>
      </div>
    );
  } else if (editor !== null && editor.kind === "codes") {
    body = (
      <div className={part("list")}>
        <div data-evo-two-step-editor="">
          <div data-evo-edit-head="">
            <OutlineTile name="key" />
            <b>{editor.first ? text.codesTitle : text.codesNewTitle}</b>
            {editor.first ? (
              <span data-evo-confirmed="" data-evo-tone="success">
                <Icon name="checkCircle" size={13} />
                {text.codesOnChip}
              </span>
            ) : null}
          </div>
          {editor.first ? null : (
            <p data-evo-edit-note="" data-evo-tone="warning">
              <Icon name="alertTriangle" size={14} />
              <span>{text.codesOldStop}</span>
            </p>
          )}
          <CodesBlock codes={editor.codes} side={text.codesProfileKeep} heading={formatMessage(text.codesFileHeading, { app, account })} />
          <div data-evo-edit-actions="">
            <button type="button" className={part("confirmButton")} data-evo-variant="primary" onClick={() => setEditor(null)}>
              {text.codesDone}
            </button>
          </div>
        </div>
      </div>
    );
  } else if (secondFactor === undefined) {
    body = <p className={part("notice")}>{text.loading}</p>;
  } else if (!on) {
    body = (
      <div className={part("list")}>
        <div className={part("passkeyEmpty")}>
          <span data-evo-halo="" aria-hidden="true">
            <Icon name="shield" size={20} />
          </span>
          <div>
            <b>{text.twoStepOffTitle}</b>
            <p>{text.twoStepOffBody}</p>
          </div>
          <button type="button" className={part("revokeButton")} data-evo-add="" aria-busy={starting === "setup" ? true : undefined} aria-disabled={starting !== null ? true : undefined} onClick={(event) => runFrom(event.currentTarget, "setup")}>
            <Icon name="plus" size={14} />
            {required && hasPasskey ? text.twoStepSetUpAuthenticator : text.twoStepSetUp}
          </button>
        </div>
      </div>
    );
  } else {
    body = (
      <ul className={part("list")} aria-labelledby={titleId}>
        <li className={part("passkeyRow")} data-evo-fresh={fresh ? "" : undefined}>
          <OutlineTile name="phone" />
          <div>
            <div data-evo-passkey-name="">
              <span className={part("rowLabel")}>{text.twoStepAuthenticator}</span>
              <span className={part("passkeyBadge")} data-evo-tone="success">
                <span data-evo-dot="" aria-hidden="true" />
                {text.twoStepOn}
              </span>
              {fresh ? (
                <span data-evo-fresh-note="">
                  <span data-evo-dot="" aria-hidden="true" />
                  {text.twoStepJustReplaced}
                </span>
              ) : null}
            </div>
            {secondFactor.enabledAt === undefined ? null : (
              <div data-evo-passkey-dates="">
                <Moment at={secondFactor.enabledAt} text={text.twoStepOnSince} />
              </div>
            )}
          </div>
          <div data-evo-passkey-actions="">
            <button type="button" className={part("revokeButton")} aria-busy={starting === "replace" ? true : undefined} aria-disabled={starting !== null ? true : undefined} onClick={(event) => runFrom(event.currentTarget, "replace")}>
              {text.setupReplace}
            </button>
            <button type="button" className={part("revokeButton")} onClick={(event) => openOff(event.currentTarget)}>
              {text.twoStepTurnOff}
            </button>
          </div>
        </li>
        <li className={part("passkeyRow")}>
          <OutlineTile name="key" />
          <div>
            <span className={part("rowLabel")}>{text.twoStepBackupCodes}</span>
            <span className={part("rowText")}>{codesText(left, text)}</span>
          </div>
          <div data-evo-passkey-actions="">
            <button
              type="button"
              className={part("revokeButton")}
              data-evo-emphasis={left <= 2 ? "" : undefined}
              aria-busy={starting === "codes" ? true : undefined}
              aria-disabled={starting !== null ? true : undefined}
              onClick={(event) => runFrom(event.currentTarget, "codes")}
            >
              {text.twoStepNewCodes}
            </button>
          </div>
        </li>
      </ul>
    );
  }

  const lines: ReactNode[] = [];
  if (editor === null && on && left === 0) {
    lines.push(
      <p key="none" role="status" className={part("notice")} data-evo-line="danger">
        <Icon name="alertTriangle" size={14} />
        <span>{formatMessage(text.twoStepCodesNoneLine, { app })}</span>
      </p>,
    );
  } else if (editor === null && on && left <= 2) {
    lines.push(
      <p key="low" role="status" className={part("notice")} data-evo-line="warn">
        <Icon name="alertTriangle" size={14} />
        <span>{left === 1 ? text.twoStepCodesLowOne : formatMessage(text.twoStepCodesLow, { count: String(left) })}</span>
      </p>,
    );
  }
  if (line !== null) {
    lines.push(
      <p key="line" role="status" className={part("notice")} data-evo-line="ok">
        <Icon name="checkCircle" size={14} />
        <span>{line === "turned-off" ? text.twoStepTurnedOff : text.twoStepReplaced}</span>
      </p>,
    );
  }
  if (required && editor === null) {
    lines.push(
      <p key="required" className={part("notice")} data-evo-line="">
        <Icon name="info" size={14} />
        <span>{formatMessage(text.twoStepRequired, { app })}</span>
      </p>,
    );
  }

  const confirmTitle = confirm === null ? "" : confirm.action === "codes" ? text.twoStepNewCodesTitle : confirm.action === "replace" ? text.setupReplaceTitle : text.setupTitle;

  return (
    <div className={part("section")}>
      <h3 id={titleId} className={part("sectionTitle")}>
        {text.twoStepTitle}
      </h3>
      {body}
      {lines}
      {problem !== null ? (
        <p role="alert" className={part("message")}>
          {problem}
        </p>
      ) : null}

      {confirm !== null ? (
        <Dialog
          compact
          icon={
            <span data-evo-tone="accent">
              <Icon name={confirm.action === "codes" ? "key" : "shieldCheck"} size={18} />
            </span>
          }
          title={confirmTitle}
          onClose={closeConfirm}
          returnFocus={openerRef}
          initialFocus={cancelRef}
          footer={
            <>
              {confirm.returned ? null : dialogConfirm.footerStart}
              <button ref={cancelRef} type="button" className={part("cancelButton")} onClick={closeConfirm}>
                {text.cancel}
              </button>
              {confirm.returned ? (
                <button type="button" className={part("confirmButton")} data-evo-variant="primary" aria-busy={starting !== null ? true : undefined} onClick={() => void run(confirm.action, "provider")}>
                  {text.codesContinue}
                </button>
              ) : (
                dialogConfirm.footerEnd
              )}
            </>
          }
        >
          {confirm.returned ? (
            <>
              <p>{text.twoStepSetUpConfirm}</p>
              {confirmedChip("provider")}
            </>
          ) : (
            dialogConfirm.body
          )}
        </Dialog>
      ) : null}

      {offOpen && secondFactor !== undefined ? (
        <Dialog
          role="alertdialog"
          icon={<Icon name="shieldOff" size={18} />}
          title={text.twoStepOffDialogTitle}
          onClose={closeOff}
          returnFocus={openerRef}
          initialFocus={cancelRef}
          footer={
            <>
              {offChoosing ? offConfirm.footerStart : null}
              <button ref={cancelRef} type="button" className={part("cancelButton")} onClick={closeOff}>
                {text.cancel}
              </button>
              {offChoosing ? (
                offConfirm.footerEnd
              ) : (
                <button type="button" className={part("confirmButton")} aria-disabled={removing ? true : undefined} aria-busy={removing ? true : undefined} onClick={() => void turnOff()}>
                  <Icon name="shieldOff" />
                  {removing ? text.twoStepTurningOff : text.twoStepTurnOff}
                </button>
              )}
            </>
          }
        >
          <p>{text.twoStepOffDialogBody}</p>
          <div data-evo-passkey-card="">
            <OutlineTile name="phone" />
            <div>
              <b>{text.twoStepAuthenticator}</b>
              {secondFactor.enabledAt === undefined ? (
                <span>{codesText(left, text)}</span>
              ) : (
                <Moment at={secondFactor.enabledAt} text={formatMessage(text.twoStepOffSummary, { codes: codesText(left, text), date: "{date}" })} />
              )}
            </div>
          </div>
          {required ? (
            <p data-evo-consequence="">
              <Icon name={hasPasskey ? "passkey" : "info"} size={14} />
              <span>{hasPasskey ? text.twoStepOffRequiredPasskey : formatMessage(text.twoStepOffRequiredSetUp, { app })}</span>
            </p>
          ) : null}
          <p data-evo-consequence="">
            <Icon name="laptop" size={14} />
            <span>{text.otherDevicesSignedOut}</span>
          </p>
          {offChoosing ? offConfirm.body : null}
          {offProblem !== null ? (
            <p role="alert" className={part("message")}>
              {offProblem}
            </p>
          ) : null}
        </Dialog>
      ) : null}
    </div>
  );
}
