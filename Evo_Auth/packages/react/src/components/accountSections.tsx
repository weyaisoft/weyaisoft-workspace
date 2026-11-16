// SPDX-License-Identifier: MIT
// UserProfile's Name, Email address, Password and Username sections (ARC-0104, REQ-0171, REQ-0177, PRD/mockups/REQ-0171.html),
// drawn in the pattern of the Passkeys section: a row with its actions, an editor on the row, and a line under the list
// once a change is saved.
//
// Name (states A1 to A5): Change opens the editor on the row; Save sends POST /account/name, with no confirmation of
// identity, since the name is display data. A refused name shows the route's plain reason. The new name is in the next
// access token, so the profile asks for one at once.
//
// Email address (B1 to B8): one address, read from the email account GET /me lists. "Change address" asks the person to
// confirm it is them first, then takes the new address and sends a code to it (/email/add); the code is entered on the
// row (/email/add/verify). Someone with no address adds one the same way and is asked to confirm when the server asks.
// "Remove" opens a confirmation that says other devices will be signed out, and removes the email account through
// POST /account/unlink, the server's last-way-in rule included.
//
// Password (C1 to C7): "Set a password", "Change password" with the date it was last changed, or, when it was turned off
// after too many failed sign-ins, "Set a new password". Each asks the person to confirm it is them first, never with a
// turned-off password, then takes the new password with its rules and sends /email/password/change.
//
// One confirmation covers one change (review 15 section 5, the last part): the server uses it up when an address change
// starts or a password is written, so a second change, a new code for another address and a retry after a mistyped
// address each meet reverification_required, which opens the confirmation again rather than an error. A new address
// change voids the earlier one, so only the newest code works.

import { type FormEvent, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";

import { usePartClass } from "../appearance/index.js";
import type { UserAccount } from "../hooks/index.js";
import type { GetToken } from "../hooks/request.js";
import { type UsernameFailure, changeName, changePassword, changeUsername, removeEmailAccount, startAddressChange, verifyAddressChange } from "../email/account.js";
import { looksLikeAddress } from "../email/address.js";
import type { PasswordRefusal } from "../email/password.js";
import { isUsername, normalizeUsername } from "../email/username.js";
import { type ResolvedLocalization, formatMessage, useLocalization } from "../localization/index.js";
import { Dialog } from "./dialog.js";
import { CODE_LENGTH, CODE_TRIES, CodeField, withAddress } from "./emailSignIn.js";
import { Icon, OutlineTile } from "./icons.js";
import { type ConfirmedVia, type IdentityMethods, confirmsInPlace, hasAnyMethod, useIdentityConfirm } from "./identityConfirm.js";
import { PasswordError, PasswordInput, PasswordRules, lengthOf, localRefusal, usePasswordPolicy } from "./passwordField.js";
import type { ProfileAction } from "./reverify.js";
import { Moment } from "./time.js";

/** The longest display name the server keeps, in UTF-16 units. */
const MAX_NAME = 128;

/** How a change was confirmed: in place, or by the provider's round trip. */
export type Confirmed = ConfirmedVia | "provider";

/** The "Confirmed with …" line on an editor's label row. */
function ConfirmedLine({ via, provider }: { readonly via: Confirmed | null; readonly provider: string | null }): ReactNode {
  const text = useLocalization();
  if (via === null) return null;
  const line =
    via === "passkey"
      ? text.passkeyConfirmedWithPasskey
      : via === "password"
        ? text.confirmedWithPassword
        : via === "code"
          ? text.confirmedWithCode
          : formatMessage(text.passkeyConfirmedWith, { provider: provider ?? "" });
  return (
    <span data-evo-confirmed="">
      <Icon name="shieldCheck" size={13} />
      {line}
    </span>
  );
}

/** The line under a section's list once a change is saved. */
function SavedLine({ text }: { readonly text: string | null }): ReactNode {
  const part = usePartClass();
  if (text === null) return null;
  return (
    <p role="status" className={part("notice")} data-evo-line="ok">
      <Icon name="checkCircle" size={14} />
      <span>{text}</span>
    </p>
  );
}

function ProblemLine({ text }: { readonly text: string | null }): ReactNode {
  const part = usePartClass();
  if (text === null) return null;
  return (
    <p role="alert" className={part("message")}>
      {text}
    </p>
  );
}

function FieldError({ id, text }: { readonly id: string; readonly text: string | null }): ReactNode {
  const part = usePartClass();
  if (text === null) return null;
  return (
    <p className={part("fieldHelp")} id={id} data-evo-error="" role="alert">
      <Icon name="alertCircle" size={13} />
      <span>{text}</span>
    </p>
  );
}

function FreshNote(): ReactNode {
  const text = useLocalization();
  return (
    <span data-evo-fresh-note="">
      <span data-evo-dot="" aria-hidden="true" />
      {text.justChanged}
    </span>
  );
}

// ---- Name ------------------------------------------------------------------------------------------------------------

export interface NameSectionProps {
  readonly name: string;
  readonly appName: string | null;
  readonly getToken: GetToken;
  readonly basePath: string;
}

function nameRefusal(reason: string, draft: string, text: ResolvedLocalization): string {
  if (reason === "name_characters") return text.nameCharacters;
  if (reason === "name_length") return draft.trim() === "" ? text.nameEmpty : text.nameTooLong;
  return reason === "rate_limited" ? text.orgRefusedRateLimited : text.nameFailed;
}

export function NameSection({ name, appName, getToken, basePath }: NameSectionProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const fieldId = useId();
  const hintId = useId();
  const errorId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const hint = appName === null ? text.nameHintNoApp : formatMessage(text.nameHint, { app: appName });

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (draft === null || saving) return;
    const value = draft.trim();
    if (value === "") {
      setError(text.nameEmpty);
      return;
    }
    setSaving(true);
    setError(null);
    const result = await changeName(getToken, basePath, value);
    if (!mounted.current) return;
    if (result.ok) {
      // The name is a claim of the access token: a fresh one carries the new name to every component.
      await getToken({ force: true }).catch(() => null);
      if (!mounted.current) return;
      setSaving(false);
      setDraft(null);
      setSaved(true);
      return;
    }
    setSaving(false);
    setError(nameRefusal(result.error, draft, text));
  };

  return (
    <div className={part("section")}>
      <h3 id={titleId} className={part("sectionTitle")}>
        {text.nameTitle}
      </h3>
      {draft === null ? (
        <ul className={part("list")} aria-labelledby={titleId}>
          <li data-evo-row-x="" data-evo-fresh={saved ? "" : undefined}>
            <OutlineTile name="user" />
            <div>
              <span className={part("rowLabel")}>{name}</span>
              <span className={part("rowText")}>{hint}</span>
            </div>
            <button
              type="button"
              className={part("revokeButton")}
              aria-label={text.nameChangeLabel}
              onClick={() => {
                setSaved(false);
                setError(null);
                setDraft(name);
              }}
            >
              {text.nameChange}
            </button>
          </li>
        </ul>
      ) : (
        <div className={part("list")}>
          <div className={part("passkeyEdit")} data-evo-fresh="">
            <OutlineTile name="user" />
            <form data-evo-editor="" noValidate onSubmit={(event) => void save(event)}>
              <label htmlFor={fieldId}>{text.nameField}</label>
              <div data-evo-edit-line="">
                <input
                  id={fieldId}
                  className={part("passkeyField")}
                  value={draft}
                  maxLength={MAX_NAME}
                  autoComplete="name"
                  autoFocus
                  readOnly={saving}
                  aria-invalid={error !== null ? true : undefined}
                  aria-describedby={error !== null ? errorId : hintId}
                  onChange={(event) => {
                    setDraft(event.target.value);
                    setError(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && !saving) {
                      event.preventDefault();
                      setDraft(null);
                    }
                  }}
                />
                <button type="submit" className={part("confirmButton")} data-evo-variant="primary" aria-disabled={saving ? true : undefined} aria-busy={saving ? true : undefined}>
                  {saving ? <Icon name="spinner" size={14} /> : null}
                  {saving ? text.nameSaving : text.nameSave}
                </button>
                <button type="button" className={part("revokeButton")} aria-disabled={saving ? true : undefined} onClick={() => !saving && setDraft(null)}>
                  {text.cancel}
                </button>
              </div>
              {error !== null ? (
                <FieldError id={errorId} text={error} />
              ) : (
                <div data-evo-edit-hint="" id={hintId}>
                  <span>{hint}</span>
                  <span data-evo-count="">{formatMessage(text.nameCount, { count: String(draft.length), max: String(MAX_NAME) })}</span>
                </div>
              )}
            </form>
          </div>
        </div>
      )}
      <SavedLine text={saved ? text.nameSaved : null} />
    </div>
  );
}

// ---- what the email and password sections share ---------------------------------------------------------------------

export interface SectionShared {
  readonly getToken: GetToken;
  readonly basePath: string;
  /** The ways the person can confirm it is them, in the ruled order. */
  readonly methods: IdentityMethods;
  readonly reverifyWithPasskey: () => Promise<{ readonly ok: boolean; readonly error?: string }>;
  /** Starts the provider's round trip for an action; false when there is none to start. */
  readonly startProviderReverification: (action: ProfileAction) => boolean;
  readonly providerLabel: string | null;
  /** GET /me and the sessions again, after a change that ends other sessions. */
  readonly onChanged: () => void;
}

interface ConfirmDialogProps {
  readonly shared: SectionShared;
  readonly methods: IdentityMethods;
  readonly title: string;
  readonly icon: "mail" | "lock" | "user";
  readonly intro: string;
  readonly returnFocus: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly onConfirmed: (via: ConfirmedVia) => void;
  readonly onProvider: () => void;
  readonly unavailable: boolean;
}

/** The confirm-identity dialog of a change: what the person has, then the change itself on the row. */
function ConfirmDialog({ shared, methods, title, icon, intro, returnFocus, onClose, onConfirmed, onProvider, unavailable }: ConfirmDialogProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const confirm = useIdentityConfirm({
    methods,
    intro,
    getToken: shared.getToken,
    basePath: shared.basePath,
    reverifyWithPasskey: shared.reverifyWithPasskey,
    onConfirmed,
    onProvider,
  });
  const close = (): void => {
    if (!confirm.busy) onClose();
  };
  return (
    <Dialog
      compact
      icon={
        <span data-evo-tone="accent">
          <Icon name={icon} size={18} />
        </span>
      }
      title={title}
      onClose={close}
      returnFocus={returnFocus}
      initialFocus={cancelRef}
      footer={
        <>
          {confirm.footerStart}
          <button ref={cancelRef} type="button" className={part("cancelButton")} onClick={close}>
            {text.cancel}
          </button>
          {confirm.footerEnd}
        </>
      }
    >
      {hasAnyMethod(methods) ? confirm.body : null}
      {unavailable || !hasAnyMethod(methods) ? <ProblemLine text={text.accountActionUnavailable} /> : null}
    </Dialog>
  );
}

// ---- Email address ---------------------------------------------------------------------------------------------------

type EmailEditor =
  | { readonly step: "enter"; readonly draft: string; readonly confirmed: Confirmed | null; readonly error: string | null; readonly sending: boolean }
  | { readonly step: "code"; readonly address: string; readonly confirmed: Confirmed | null; readonly state: "typing" | "checking" | "wrong" | "void"; readonly problem: string | null; readonly resending: boolean }
  | { readonly step: "taken"; readonly address: string; readonly confirmed: Confirmed | null };

type EmailDialog = { readonly kind: "confirm"; readonly again: boolean } | { readonly kind: "remove"; readonly returned: boolean; readonly choose: boolean };

export interface EmailSectionProps {
  readonly shared: SectionShared;
  /** The email account, undefined when the person has none. */
  readonly account: UserAccount | undefined;
  /** Whether another way in remains, so the address may be removed. */
  readonly canRemove: boolean;
  readonly passwordOn: boolean;
  /** An email action the profile came back to from the provider's confirmation; null for none. */
  readonly returned: "email-change" | "email-remove" | null;
  readonly onReturnSeen: () => void;
}

export function EmailSection({ shared, account, canRemove, passwordOn, returned, onReturnSeen }: EmailSectionProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const fieldId = useId();
  const noteId = useId();
  const errorId = useId();
  const codeLabelId = useId();
  const codeErrorId = useId();
  const [editor, setEditor] = useState<EmailEditor | null>(null);
  const [dialog, setDialog] = useState<EmailDialog | null>(null);
  const [digits, setDigits] = useState("");
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [line, setLine] = useState<"changed" | "added" | "removed" | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const codeRef = useRef<HTMLInputElement | null>(null);
  const tries = useRef(0);
  const mounted = useRef(true);
  const current = account?.login ?? null;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Back from the provider's confirmation: changing opens the editor; removing reopens its confirmation, which still
  // waits for a click. Nothing is sent by the return itself.
  useEffect(() => {
    if (returned === null) return;
    onReturnSeen();
    if (returned === "email-change") setEditor({ step: "enter", draft: "", confirmed: "provider", error: null, sending: false });
    else if (account !== undefined) setDialog({ kind: "remove", returned: true, choose: false });
  }, [returned, onReturnSeen, account]);

  const removeConfirm = useIdentityConfirm({
    methods: shared.methods,
    intro: text.confirmIdentityNeeded,
    getToken: shared.getToken,
    basePath: shared.basePath,
    reverifyWithPasskey: shared.reverifyWithPasskey,
    onConfirmed: () => void remove(),
    onProvider: () => {
      if (!shared.startProviderReverification({ kind: "email-remove" })) setUnavailable(true);
    },
  });

  // ---- changing ----

  const send = async (address: string, confirmed: Confirmed | null): Promise<void> => {
    setEditor({ step: "enter", draft: address, confirmed, error: null, sending: true });
    const result = await startAddressChange(shared.getToken, shared.basePath, address);
    if (!mounted.current) return;
    if (result.ok) {
      tries.current = 0;
      setDigits("");
      setEditor({ step: "code", address, confirmed, state: "typing", problem: null, resending: false });
      return;
    }
    if (result.error === "reverification_required") {
      setEditor({ step: "enter", draft: address, confirmed: null, error: null, sending: false });
      setUnavailable(false);
      setDialog({ kind: "confirm", again: true });
      return;
    }
    const error = result.error === "email_address" ? text.emailInvalid : result.error === "rate_limited" ? text.emailRateLimited : text.emailSendFailed;
    setEditor({ step: "enter", draft: address, confirmed, error, sending: false });
  };

  const submitAddress = (event: FormEvent): void => {
    event.preventDefault();
    if (editor?.step !== "enter" || editor.sending) return;
    const typed = editor.draft.trim();
    if (!looksLikeAddress(typed)) {
      setEditor({ ...editor, error: text.emailInvalid });
      return;
    }
    void send(typed, editor.confirmed);
  };

  const submitCode = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (editor?.step !== "code" || editor.state === "checking" || editor.state === "void") return;
    if (digits.length !== CODE_LENGTH) {
      codeRef.current?.focus();
      return;
    }
    const at = editor;
    setEditor({ ...at, state: "checking", problem: null });
    const result = await verifyAddressChange(shared.getToken, shared.basePath, digits);
    if (!mounted.current) return;
    setDigits("");
    if (result.ok) {
      setEditor(null);
      setLine(current === null ? "added" : "changed");
      shared.onChanged();
      return;
    }
    if (result.error === "email_taken") {
      setEditor({ step: "taken", address: at.address, confirmed: at.confirmed });
      return;
    }
    if (result.error === "refused") {
      tries.current += 1;
      setEditor({ ...at, state: tries.current >= CODE_TRIES ? "void" : "wrong", problem: null });
    } else setEditor({ ...at, state: "typing", problem: result.error === "rate_limited" ? text.emailRateLimited : text.emailChangeFailed });
    codeRef.current?.focus();
  };

  const startChange = (opener: HTMLButtonElement): void => {
    openerRef.current = opener;
    setLine(null);
    setProblem(null);
    setUnavailable(false);
    setDialog({ kind: "confirm", again: false });
  };

  const startAdd = (): void => {
    setLine(null);
    setEditor({ step: "enter", draft: "", confirmed: null, error: null, sending: false });
  };

  const confirmed = (via: ConfirmedVia): void => {
    const again = dialog?.kind === "confirm" && dialog.again;
    setDialog(null);
    if (again && editor?.step === "enter") void send(editor.draft.trim(), via);
    else setEditor({ step: "enter", draft: "", confirmed: via, error: null, sending: false });
  };

  // ---- removing ----

  const openRemove = (opener: HTMLButtonElement): void => {
    openerRef.current = opener;
    setLine(null);
    setProblem(null);
    setUnavailable(false);
    removeConfirm.reset();
    setDialog({ kind: "remove", returned: false, choose: false });
  };

  async function remove(): Promise<void> {
    if (account === undefined || removing) return;
    setRemoving(true);
    setProblem(null);
    const result = await removeEmailAccount(shared.getToken, shared.basePath, account.providerUserId);
    if (!mounted.current) return;
    setRemoving(false);
    if (result.ok) {
      setDialog(null);
      setEditor(null);
      setLine("removed");
      shared.onChanged();
      return;
    }
    if (result.error !== "reverification_required") {
      setDialog((now) => (now?.kind === "remove" ? { ...now, choose: false } : now));
      setProblem(text.emailRemoveFailed);
      return;
    }
    if (confirmsInPlace(shared.methods)) {
      removeConfirm.reset();
      setDialog((now) => (now?.kind === "remove" ? { ...now, choose: true } : now));
    } else if (!shared.startProviderReverification({ kind: "email-remove" })) setUnavailable(true);
  }

  const closeDialog = (): void => {
    if (removing || removeConfirm.busy) return;
    setDialog(null);
    setProblem(null);
    setUnavailable(false);
  };

  // ---- rows ----

  const row = (): ReactNode => {
    if (editor === null) {
      if (account === undefined) {
        return (
          <div className={part("list")}>
            <div className={part("passkeyEmpty")}>
              <span data-evo-halo="" aria-hidden="true">
                <Icon name="mail" size={18} />
              </span>
              <div>
                <b>{text.emailNoneTitle}</b>
                <p>{passwordOn ? text.emailNoneBody : text.emailNoneBodyNoPassword}</p>
              </div>
              <button type="button" className={part("revokeButton")} onClick={startAdd}>
                <Icon name="plus" size={14} />
                {text.emailAdd}
              </button>
            </div>
          </div>
        );
      }
      return (
        <ul className={part("list")} aria-labelledby={titleId}>
          <li data-evo-row-x="" data-evo-fresh={line === "changed" || line === "added" ? "" : undefined}>
            <OutlineTile name="mail" />
            <div>
              <span data-evo-label-line="">
                <span className={part("rowLabel")}>{account.login}</span>
                {line === "changed" || line === "added" ? <FreshNote /> : null}
              </span>
              <span className={part("rowText")}>{text.emailRowText}</span>
            </div>
            <span data-evo-row-actions="">
              <button type="button" className={part("revokeButton")} onClick={(event) => startChange(event.currentTarget)}>
                {text.emailChangeAddress}
              </button>
              {canRemove ? (
                <button type="button" className={part("revokeButton")} aria-label={formatMessage(text.emailRemoveLabel, { address: account.login })} onClick={(event) => openRemove(event.currentTarget)}>
                  {text.emailRemove}
                </button>
              ) : null}
            </span>
          </li>
        </ul>
      );
    }
    if (editor.step === "enter") {
      return (
        <div className={part("list")}>
          <div className={part("passkeyEdit")} data-evo-fresh="">
            <OutlineTile name="mail" />
            <form data-evo-editor="" noValidate onSubmit={submitAddress}>
              <div data-evo-edit-head="">
                <label htmlFor={fieldId}>{current === null ? text.emailAddField : text.emailNewField}</label>
                <ConfirmedLine via={editor.confirmed} provider={shared.providerLabel} />
              </div>
              <div data-evo-edit-line="">
                <input
                  id={fieldId}
                  className={part("passkeyField")}
                  type="email"
                  name="email"
                  autoComplete="email"
                  inputMode="email"
                  spellCheck={false}
                  autoFocus
                  value={editor.draft}
                  readOnly={editor.sending}
                  aria-invalid={editor.error !== null ? true : undefined}
                  aria-describedby={editor.error !== null ? `${errorId} ${noteId}` : noteId}
                  onChange={(event) => setEditor({ ...editor, draft: event.target.value, error: null })}
                />
                <button type="submit" className={part("confirmButton")} data-evo-variant="primary" aria-disabled={editor.sending ? true : undefined} aria-busy={editor.sending ? true : undefined}>
                  {editor.sending ? <Icon name="spinner" size={14} /> : null}
                  {editor.sending ? text.emailSendingCode : text.emailSendCode}
                </button>
                <button type="button" className={part("revokeButton")} onClick={() => !editor.sending && setEditor(null)}>
                  {text.cancel}
                </button>
              </div>
              <FieldError id={errorId} text={editor.error} />
              <p data-evo-edit-note="" id={noteId}>
                <Icon name="laptop" size={14} />
                <span>{current === null ? text.emailAddNote : formatMessage(text.emailChangeNote, { address: current })}</span>
              </p>
            </form>
          </div>
        </div>
      );
    }
    const taken = editor.step === "taken";
    const state = editor.step === "code" ? editor.state : "void";
    const held = taken || state === "checking" || state === "void";
    return (
      <div className={part("list")}>
        <div className={part("passkeyEdit")} data-evo-fresh="">
          <OutlineTile name="mail" />
          <form data-evo-editor="" noValidate onSubmit={(event) => void submitCode(event)}>
            <div data-evo-edit-head="">
              <label id={codeLabelId} htmlFor={`${codeLabelId}-input`}>
                {withAddress(text.emailCodeFor, editor.address)}
              </label>
              <ConfirmedLine via={editor.confirmed} provider={shared.providerLabel} />
            </div>
            <div data-evo-edit-line="">
              <CodeField
                labelId={codeLabelId}
                inputRef={codeRef}
                digits={taken ? "" : digits}
                onDigits={(next) => {
                  setDigits(next);
                  if (editor.step === "code" && editor.state === "wrong" && next !== "") setEditor({ ...editor, state: "typing" });
                }}
                state={state === "wrong" ? "wrong" : held ? "held" : undefined}
                describedBy={state === "wrong" ? codeErrorId : undefined}
                small
              />
              {taken ? null : (
                <>
                  <button type="submit" className={part("confirmButton")} data-evo-variant="primary" aria-disabled={held ? true : undefined} aria-busy={state === "checking" ? true : undefined}>
                    {state === "checking" ? <Icon name="spinner" size={14} /> : null}
                    {state === "checking" ? text.emailConfirming : text.emailConfirm}
                  </button>
                  <button type="button" className={part("revokeButton")} onClick={() => state !== "checking" && setEditor(null)}>
                    {text.cancel}
                  </button>
                </>
              )}
            </div>
            {state === "wrong" ? <FieldError id={codeErrorId} text={text.emailCodeWrong} /> : null}
            {taken ? (
              <>
                <p role="alert" className={part("message")} data-evo-refusal="">
                  <Icon name="alertCircle" />
                  <span>{text.emailTaken}</span>
                </p>
                <div data-evo-edit-actions="">
                  <button type="button" className={part("revokeButton")} data-evo-add="" onClick={() => setEditor({ step: "enter", draft: "", confirmed: null, error: null, sending: false })}>
                    {text.emailDifferentAddress}
                  </button>
                  <button type="button" className={part("revokeButton")} onClick={() => setEditor(null)}>
                    {text.cancel}
                  </button>
                </div>
              </>
            ) : (
              <>
                {state === "void" ? <FieldError id={codeErrorId} text={text.emailCodeVoid} /> : null}
                {editor.step === "code" && editor.problem !== null ? <FieldError id={codeErrorId} text={editor.problem} /> : null}
                <div data-evo-edit-hint="">
                  <span>{current === null ? text.emailAddCodeHint : formatMessage(text.emailChangeCodeHint, { address: current })}</span>
                  <button type="button" data-evo-text-button="" aria-disabled={state === "checking" ? true : undefined} onClick={() => state !== "checking" && void send(editor.address, editor.confirmed)}>
                    {text.emailResendCode}
                  </button>
                </div>
              </>
            )}
          </form>
        </div>
      </div>
    );
  };

  const removal = dialog?.kind === "remove" ? dialog : null;
  return (
    <div className={part("section")}>
      <h3 id={titleId} className={part("sectionTitle")}>
        {text.emailSectionTitle}
      </h3>
      {row()}
      <SavedLine text={line === "changed" ? text.emailChanged : line === "added" ? text.emailAdded : line === "removed" ? text.emailRemoved : null} />

      {dialog?.kind === "confirm" ? (
        <ConfirmDialog
          shared={shared}
          methods={shared.methods}
          title={current === null ? text.addEmailTitle : text.changeEmailTitle}
          icon="mail"
          intro={dialog.again ? text.confirmAgainEmail : text.confirmFirstEmail}
          returnFocus={openerRef}
          onClose={closeDialog}
          onConfirmed={confirmed}
          onProvider={() => {
            if (!shared.startProviderReverification({ kind: "email-change" })) setUnavailable(true);
          }}
          unavailable={unavailable}
        />
      ) : null}

      {removal !== null && account !== undefined ? (
        <Dialog
          role="alertdialog"
          icon={<Icon name="trash" size={18} />}
          title={formatMessage(text.emailRemoveTitle, { address: account.login })}
          onClose={closeDialog}
          returnFocus={openerRef}
          initialFocus={cancelRef}
          footer={
            <>
              {removal.choose ? removeConfirm.footerStart : null}
              <button ref={cancelRef} type="button" className={part("cancelButton")} onClick={closeDialog}>
                {text.cancel}
              </button>
              {removal.choose ? (
                removeConfirm.footerEnd
              ) : (
                <button type="button" className={part("confirmButton")} aria-disabled={removing ? true : undefined} aria-busy={removing ? true : undefined} onClick={() => void remove()}>
                  <Icon name="trash" />
                  {removing ? text.emailRemoving : text.emailRemoveConfirm}
                </button>
              )}
            </>
          }
        >
          <p>{account.passwordSet === true ? text.emailRemoveBody : text.emailRemoveBodyNoPassword}</p>
          <div data-evo-passkey-card="">
            <OutlineTile name="mail" />
            <div>
              <b>{account.login}</b>
              <Moment at={account.linkedAt} text={account.passwordSet === true ? text.emailAddedOnWithPassword : text.emailAddedOn} />
            </div>
          </div>
          <p data-evo-consequence="">
            <Icon name="laptop" size={14} />
            <span>{text.emailRemoveOthers}</span>
          </p>
          {removal.returned && !removal.choose && problem === null && shared.providerLabel !== null ? (
            <p className={part("notice")}>{formatMessage(text.emailRemoveReturned, { provider: shared.providerLabel })}</p>
          ) : null}
          {removal.choose ? removeConfirm.body : null}
          <ProblemLine text={problem} />
          {unavailable ? <ProblemLine text={text.accountActionUnavailable} /> : null}
        </Dialog>
      ) : null}
    </div>
  );
}

// ---- Password --------------------------------------------------------------------------------------------------------

type PasswordEditor = { readonly password: string; readonly confirmed: Confirmed | null; readonly refusal: PasswordRefusal | null; readonly saving: boolean; readonly problem: string | null };

export interface PasswordSectionProps {
  readonly shared: SectionShared;
  /** The email account, undefined when the person has none. */
  readonly account: UserAccount | undefined;
  /** A password action the profile came back to from the provider's confirmation. */
  readonly returned: boolean;
  readonly onReturnSeen: () => void;
}

export function PasswordSection({ shared, account, returned, onReturnSeen }: PasswordSectionProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const policy = usePasswordPolicy();
  const titleId = useId();
  const fieldId = useId();
  const rulesId = useId();
  const errorId = useId();
  const noteId = useId();
  const [editor, setEditor] = useState<PasswordEditor | null>(null);
  const [dialog, setDialog] = useState<{ readonly again: boolean } | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [line, setLine] = useState<"changed" | "set" | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const mounted = useRef(true);
  const isSet = account?.passwordSet === true;
  const off = isSet && account?.passwordDisabled === true;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!returned) return;
    onReturnSeen();
    if (account !== undefined) setEditor({ password: "", confirmed: "provider", refusal: null, saving: false, problem: null });
  }, [returned, onReturnSeen, account]);

  // Never the turned-off password: a person whose password is off confirms another way.
  const methods: IdentityMethods = off ? { ...shared.methods, password: null } : shared.methods;

  const open = (opener: HTMLButtonElement): void => {
    openerRef.current = opener;
    setLine(null);
    setUnavailable(false);
    setDialog({ again: false });
  };

  const save = async (value: string, confirmed: Confirmed | null): Promise<void> => {
    setEditor({ password: value, confirmed, refusal: null, saving: true, problem: null });
    const result = await changePassword(shared.getToken, shared.basePath, value);
    if (!mounted.current) return;
    if (result.ok) {
      setEditor(null);
      setLine(isSet ? "changed" : "set");
      shared.onChanged();
      return;
    }
    if (result.error === "reverification_required") {
      setEditor({ password: value, confirmed: null, refusal: null, saving: false, problem: null });
      setUnavailable(false);
      setDialog({ again: true });
      return;
    }
    if (result.error === "password_too_short" || result.error === "password_too_long" || result.error === "password_breached") {
      setEditor({ password: value, confirmed, refusal: result.error, saving: false, problem: null });
      inputRef.current?.focus();
      return;
    }
    setEditor({ password: value, confirmed, refusal: null, saving: false, problem: result.error === "rate_limited" ? text.orgRefusedRateLimited : text.passwordChangeFailed });
  };

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (editor === null || editor.saving) return;
    const local = localRefusal(editor.password, policy.minLength);
    if (local !== null) {
      setEditor({ ...editor, refusal: local });
      inputRef.current?.focus();
      return;
    }
    void save(editor.password, editor.confirmed);
  };

  const confirmed = (via: ConfirmedVia): void => {
    const again = dialog?.again === true;
    setDialog(null);
    if (again && editor !== null) void save(editor.password, via);
    else setEditor({ password: "", confirmed: via, refusal: null, saving: false, problem: null });
  };

  const closeDialog = (): void => {
    setDialog(null);
    setUnavailable(false);
  };

  const address = account?.login ?? "";
  let body: ReactNode;
  if (account === undefined) {
    body = (
      <ul className={part("list")} aria-labelledby={titleId}>
        <li className={part("notice")} data-evo-quiet-row="">
          {text.passwordNeedsEmail}
        </li>
      </ul>
    );
  } else if (editor !== null) {
    const length = lengthOf(editor.password);
    body = (
      <div className={part("list")}>
        <div className={part("passkeyEdit")} data-evo-fresh="">
          <OutlineTile name="lock" />
          <form data-evo-editor="" noValidate onSubmit={submit}>
            <input type="email" name="email" autoComplete="username" value={address} readOnly hidden />
            <div data-evo-edit-head="">
              <label htmlFor={fieldId}>{isSet && !off ? text.newPasswordLabel : text.passwordLabel}</label>
              <ConfirmedLine via={editor.confirmed} provider={shared.providerLabel} />
            </div>
            <div data-evo-edit-line="">
              <PasswordInput
                id={fieldId}
                inputRef={inputRef}
                value={editor.password}
                onChange={(next) => setEditor({ ...editor, password: next, refusal: null, problem: null })}
                autoComplete="new-password"
                variant="row"
                autoFocus
                invalid={editor.refusal !== null}
                readOnly={editor.saving}
                describedBy={editor.refusal === null ? `${rulesId} ${noteId}` : `${rulesId} ${errorId} ${noteId}`}
              />
              <button type="submit" className={part("confirmButton")} data-evo-variant="primary" aria-disabled={editor.saving ? true : undefined} aria-busy={editor.saving ? true : undefined}>
                {editor.saving ? <Icon name="spinner" size={14} /> : null}
                {editor.saving ? text.savingPassword : text.savePassword}
              </button>
              <button type="button" className={part("revokeButton")} onClick={() => !editor.saving && setEditor(null)}>
                {text.cancel}
              </button>
            </div>
            <PasswordRules id={rulesId} length={length} policy={policy} refusal={editor.refusal} />
            <PasswordError id={errorId} refusal={editor.refusal} length={length} policy={policy} />
            {editor.problem !== null ? <FieldError id={errorId} text={editor.problem} /> : null}
            <p data-evo-edit-note="" id={noteId}>
              <Icon name="laptop" size={14} />
              <span>{text.passwordOthersNote}</span>
            </p>
          </form>
        </div>
      </div>
    );
  } else if (!isSet) {
    body = (
      <div className={part("list")}>
        <div className={part("passkeyEmpty")}>
          <span data-evo-halo="" aria-hidden="true">
            <Icon name="lock" size={18} />
          </span>
          <div>
            <b>{text.passwordNoneTitle}</b>
            <p>{formatMessage(text.passwordNoneBody, { address })}</p>
          </div>
          <button type="button" className={part("revokeButton")} onClick={(event) => open(event.currentTarget)}>
            <Icon name="plus" size={14} />
            {text.passwordSetAction}
          </button>
        </div>
      </div>
    );
  } else if (off) {
    body = (
      <ul className={part("list")} aria-labelledby={titleId}>
        <li data-evo-row-x="" data-evo-off="">
          <OutlineTile name="lock" />
          <div>
            <span data-evo-label-line="">
              <span className={part("rowLabel")}>{text.passwordTitle}</span>
              <span data-evo-badge="danger">
                <Icon name="ban" size={12} />
                {text.passwordOffBadge}
              </span>
            </span>
            <span className={part("rowText")}>{text.passwordOffText}</span>
          </div>
          <button type="button" className={part("revokeButton")} data-evo-add="" onClick={(event) => open(event.currentTarget)}>
            {text.passwordSetNew}
          </button>
        </li>
      </ul>
    );
  } else {
    const changedAt = account.passwordChangedAt;
    body = (
      <ul className={part("list")} aria-labelledby={titleId}>
        <li data-evo-row-x="" data-evo-fresh={line !== null ? "" : undefined}>
          <OutlineTile name="lock" />
          <div>
            <span data-evo-label-line="">
              <span className={part("rowLabel")}>{text.passwordTitle}</span>
              {line !== null ? <FreshNote /> : null}
            </span>
            <span className={part("rowText")}>{formatMessage(text.passwordRowText, { address })}</span>
            {typeof changedAt === "number" ? (
              <span data-evo-passkey-dates="">
                <Moment at={changedAt} text={text.passwordLastChanged} />
              </span>
            ) : null}
          </div>
          <button type="button" className={part("revokeButton")} onClick={(event) => open(event.currentTarget)}>
            {text.passwordChange}
          </button>
        </li>
      </ul>
    );
  }

  return (
    <div className={part("section")}>
      <h3 id={titleId} className={part("sectionTitle")}>
        {text.passwordTitle}
      </h3>
      {body}
      <SavedLine text={line === "changed" ? text.passwordChanged : line === "set" ? text.passwordSaved : null} />
      {dialog !== null ? (
        <ConfirmDialog
          shared={shared}
          methods={methods}
          title={off ? text.setNewPasswordTitle : isSet ? text.changePasswordTitle : text.setPasswordTitle}
          icon="lock"
          intro={dialog.again ? text.confirmAgainPassword : text.confirmFirstPassword}
          returnFocus={openerRef}
          onClose={closeDialog}
          onConfirmed={confirmed}
          onProvider={() => {
            if (!shared.startProviderReverification({ kind: "password-change" })) setUnavailable(true);
          }}
          unavailable={unavailable}
        />
      ) : null}
    </div>
  );
}

// ---- Username --------------------------------------------------------------------------------------------------------
//
// Username (review 18 sections 7 and 12 points 3 and 5; ARC-0138), shown while publicConfig.usernames is true and GET /me
// says what the person holds. With no email account the section says one is needed, and a name still held keeps its
// Remove. With an address and no name: "No username yet" and "Add a username". With a name: the name, Change and
// Remove, and a line when no password is set, since a username signs in with the password. Save and Remove go to
// POST /account/username at once; the first name needs no confirmation of identity, and a change or removal that the
// server answers 403 reverification_required opens the confirm-identity dialog (the remove dialog switches to its
// choices), then is sent again. The rule is checked here first, so a name it refuses sends nothing; the reserved list is
// the server's.

/** The section's editor: the draft and how the change was confirmed, if it was. */
type UsernameEditor = { readonly draft: string; readonly confirmed: Confirmed | null; readonly error: string | null; readonly saving: boolean };

type UsernameDialog = { readonly kind: "confirm" } | { readonly kind: "remove"; readonly returned: boolean; readonly choose: boolean };

export interface UsernameSectionProps {
  readonly shared: SectionShared;
  /** The name held, or null for none. */
  readonly username: string | null;
  /** The email account, undefined when the person has none. */
  readonly account: UserAccount | undefined;
  /** A username action the profile came back to from the provider's confirmation; null for none. */
  readonly returned: "username-change" | "username-remove" | null;
  readonly onReturnSeen: () => void;
}

/** The line a refused username shows, in the profile and in state U1 after sign-up (review 18 section 7). */
export function usernameRefusal(error: UsernameFailure, text: ResolvedLocalization): string {
  switch (error) {
    case "username_invalid":
      return text.usernameInvalid;
    case "username_reserved":
      return text.usernameReserved;
    case "username_taken":
      return text.usernameTaken;
    case "no_email_account":
      return text.usernameNoEmail;
    case "rate_limited":
      return text.orgRefusedRateLimited;
    default:
      return text.usernameFailed;
  }
}

export function UsernameSection({ shared, username, account, returned, onReturnSeen }: UsernameSectionProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const fieldId = useId();
  const hintId = useId();
  const errorId = useId();
  const [editor, setEditor] = useState<UsernameEditor | null>(null);
  const [dialog, setDialog] = useState<UsernameDialog | null>(null);
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [fresh, setFresh] = useState(false);
  // Where the focus goes once the editor or a dialog closes: the row's own control, at once after Cancel, or once GET /me
  // has answered with the name `to` after a save or a removal, since the row's control changes with it.
  const [refocus, setRefocus] = useState<"now" | { readonly to: string | null } | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const rowActionRef = useRef<HTMLButtonElement | null>(null);
  const fieldRef = useRef<HTMLInputElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (refocus === null || editor !== null || dialog !== null || rowActionRef.current === null) return;
    if (refocus !== "now" && username !== refocus.to) return;
    setRefocus(null);
    rowActionRef.current.focus();
  }, [refocus, editor, dialog, username]);

  // Back from the provider's confirmation: changing opens the editor, removing reopens its dialog, which still waits for
  // a click. Nothing is sent by the return itself.
  useEffect(() => {
    if (returned === null) return;
    onReturnSeen();
    if (returned === "username-change") {
      if (username !== null && account !== undefined) setEditor({ draft: "", confirmed: "provider", error: null, saving: false });
    } else if (username !== null) setDialog({ kind: "remove", returned: true, choose: false });
  }, [returned, onReturnSeen, username, account]);

  const removeConfirm = useIdentityConfirm({
    methods: shared.methods,
    intro: text.confirmIdentityNeeded,
    getToken: shared.getToken,
    basePath: shared.basePath,
    reverifyWithPasskey: shared.reverifyWithPasskey,
    onConfirmed: () => void remove(),
    onProvider: () => {
      if (!shared.startProviderReverification({ kind: "username-remove" })) setUnavailable(true);
    },
  });

  // ---- saving ----

  const send = async (name: string, confirmed: Confirmed | null): Promise<void> => {
    setEditor({ draft: name, confirmed, error: null, saving: true });
    const result = await changeUsername(shared.getToken, shared.basePath, name);
    if (!mounted.current) return;
    if (result.ok) {
      setEditor(null);
      setFresh(true);
      setRefocus({ to: result.username });
      shared.onChanged();
      return;
    }
    if (result.error === "reverification_required") {
      setEditor({ draft: name, confirmed: null, error: null, saving: false });
      setUnavailable(false);
      setDialog({ kind: "confirm" });
      return;
    }
    setEditor({ draft: name, confirmed, error: usernameRefusal(result.error, text), saving: false });
    fieldRef.current?.focus();
  };

  // The card's trimming and the rule: a name the rule refuses is answered here and nothing is sent.
  const save = (event: FormEvent): void => {
    event.preventDefault();
    if (editor === null || editor.saving) return;
    const name = normalizeUsername(editor.draft.trim());
    if (!isUsername(name)) {
      setEditor({ ...editor, error: text.usernameInvalid });
      fieldRef.current?.focus();
      return;
    }
    void send(name, editor.confirmed);
  };

  const openEditor = (): void => {
    setFresh(false);
    setProblem(null);
    setEditor({ draft: username ?? "", confirmed: null, error: null, saving: false });
  };

  const closeEditor = (): void => {
    if (editor?.saving === true) return;
    setEditor(null);
    setRefocus("now");
  };

  const confirmed = (via: ConfirmedVia): void => {
    setDialog(null);
    if (editor !== null) void send(normalizeUsername(editor.draft.trim()), via);
  };

  // ---- removing ----

  const openRemove = (opener: HTMLButtonElement): void => {
    openerRef.current = opener;
    setFresh(false);
    setProblem(null);
    setUnavailable(false);
    removeConfirm.reset();
    setDialog({ kind: "remove", returned: false, choose: false });
  };

  async function remove(): Promise<void> {
    if (removing) return;
    setRemoving(true);
    setProblem(null);
    const result = await changeUsername(shared.getToken, shared.basePath, null);
    if (!mounted.current) return;
    setRemoving(false);
    if (result.ok) {
      setDialog(null);
      setEditor(null);
      setRefocus({ to: result.username });
      shared.onChanged();
      return;
    }
    if (result.error !== "reverification_required") {
      setDialog((now) => (now?.kind === "remove" ? { ...now, choose: false } : now));
      setProblem(result.error === "rate_limited" ? text.orgRefusedRateLimited : text.usernameFailed);
      return;
    }
    if (confirmsInPlace(shared.methods)) {
      removeConfirm.reset();
      setDialog((now) => (now?.kind === "remove" ? { ...now, choose: true } : now));
    } else if (!shared.startProviderReverification({ kind: "username-remove" })) setUnavailable(true);
  }

  const closeDialog = (): void => {
    if (removing || removeConfirm.busy) return;
    setDialog(null);
    setProblem(null);
    setUnavailable(false);
  };

  // ---- rows ----

  const row = (): ReactNode => {
    if (editor !== null) {
      return (
        <div className={part("list")}>
          <div className={part("passkeyEdit")} data-evo-fresh="">
            <OutlineTile name="user" />
            <form data-evo-editor="" noValidate onSubmit={save}>
              <div data-evo-edit-head="">
                <label htmlFor={fieldId}>{text.usernameField}</label>
                <ConfirmedLine via={editor.confirmed} provider={shared.providerLabel} />
              </div>
              <div data-evo-edit-line="">
                <input
                  ref={fieldRef}
                  id={fieldId}
                  className={part("passkeyField")}
                  name="new-username"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  autoFocus
                  value={editor.draft}
                  readOnly={editor.saving}
                  aria-invalid={editor.error !== null ? true : undefined}
                  aria-describedby={editor.error !== null ? errorId : hintId}
                  onChange={(event) => setEditor({ ...editor, draft: event.target.value, error: null })}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && !editor.saving) {
                      event.preventDefault();
                      closeEditor();
                    }
                  }}
                />
                <button type="submit" className={part("confirmButton")} data-evo-variant="primary" aria-disabled={editor.saving ? true : undefined} aria-busy={editor.saving ? true : undefined}>
                  {editor.saving ? <Icon name="spinner" size={14} /> : null}
                  {editor.saving ? text.nameSaving : text.nameSave}
                </button>
                <button type="button" className={part("revokeButton")} aria-disabled={editor.saving ? true : undefined} onClick={closeEditor}>
                  {text.cancel}
                </button>
              </div>
              {editor.error !== null ? (
                <FieldError id={errorId} text={editor.error} />
              ) : (
                <div data-evo-edit-hint="" id={hintId}>
                  <span>{text.usernameHint}</span>
                </div>
              )}
            </form>
          </div>
        </div>
      );
    }
    if (username === null && account === undefined) {
      // No email account and no name held: a plain line, as the Password section shows in the same state (P2).
      return (
        <ul className={part("list")} aria-labelledby={titleId}>
          <li className={part("notice")} data-evo-quiet-row="">
            {text.usernameNoEmail}
          </li>
        </ul>
      );
    }
    if (username === null) {
      return (
        <div className={part("list")}>
          <div className={part("passkeyEmpty")}>
            <span data-evo-halo="" aria-hidden="true">
              <Icon name="user" size={18} />
            </span>
            <div>
              <b>{text.usernameEmptyTitle}</b>
              <p>{text.usernameEmptyBody}</p>
            </div>
            <button ref={rowActionRef} type="button" className={part("revokeButton")} onClick={openEditor}>
              <Icon name="plus" size={14} />
              {text.usernameAdd}
            </button>
          </div>
        </div>
      );
    }
    const line = account === undefined ? text.usernameNoEmail : account.passwordSet !== true ? text.usernameNoPassword : null;
    return (
      <ul className={part("list")} aria-labelledby={titleId}>
        <li data-evo-row-x="" data-evo-fresh={fresh ? "" : undefined}>
          <OutlineTile name="user" />
          <div>
            <span data-evo-label-line="">
              <span className={part("rowLabel")}>{username}</span>
              {fresh ? <FreshNote /> : null}
            </span>
            {line !== null ? <span className={part("rowText")}>{line}</span> : null}
          </div>
          <span data-evo-row-actions="">
            {account !== undefined ? (
              <button ref={rowActionRef} type="button" className={part("revokeButton")} onClick={openEditor}>
                {text.nameChange}
              </button>
            ) : null}
            <button
              ref={account === undefined ? rowActionRef : undefined}
              type="button"
              className={part("revokeButton")}
              aria-label={formatMessage(text.emailRemoveLabel, { address: username })}
              onClick={(event) => openRemove(event.currentTarget)}
            >
              {text.emailRemove}
            </button>
          </span>
        </li>
      </ul>
    );
  };

  const removal = dialog?.kind === "remove" ? dialog : null;
  return (
    <div className={part("section")}>
      <h3 id={titleId} className={part("sectionTitle")}>
        {text.usernameTitle}
      </h3>
      {row()}

      {dialog?.kind === "confirm" ? (
        <ConfirmDialog
          shared={shared}
          methods={shared.methods}
          title={text.passkeyReverifyTitle}
          icon="user"
          intro={text.confirmIdentityNeeded}
          returnFocus={fieldRef}
          onClose={closeDialog}
          onConfirmed={confirmed}
          onProvider={() => {
            if (!shared.startProviderReverification({ kind: "username-change" })) setUnavailable(true);
          }}
          unavailable={unavailable}
        />
      ) : null}

      {removal !== null && username !== null ? (
        <Dialog
          role="alertdialog"
          icon={<Icon name="trash" size={18} />}
          title={text.usernameRemoveTitle}
          onClose={closeDialog}
          returnFocus={openerRef}
          initialFocus={cancelRef}
          footer={
            <>
              {removal.choose ? removeConfirm.footerStart : null}
              <button ref={cancelRef} type="button" className={part("cancelButton")} onClick={closeDialog}>
                {text.cancel}
              </button>
              {removal.choose ? (
                removeConfirm.footerEnd
              ) : (
                <button type="button" className={part("confirmButton")} aria-disabled={removing ? true : undefined} aria-busy={removing ? true : undefined} onClick={() => void remove()}>
                  <Icon name="trash" />
                  {removing ? text.emailRemoving : text.emailRemove}
                </button>
              )}
            </>
          }
        >
          <p>{text.usernameRemoveBody}</p>
          <div data-evo-passkey-card="">
            <OutlineTile name="user" />
            <div>
              <b data-evo-username="">{username}</b>
            </div>
          </div>
          {removal.returned && !removal.choose && problem === null && shared.providerLabel !== null ? (
            <p className={part("notice")}>{formatMessage(text.usernameRemoveReturned, { provider: shared.providerLabel })}</p>
          ) : null}
          {removal.choose ? removeConfirm.body : null}
          <ProblemLine text={problem} />
          {unavailable ? <ProblemLine text={text.accountActionUnavailable} /> : null}
        </Dialog>
      ) : null}
    </div>
  );
}
