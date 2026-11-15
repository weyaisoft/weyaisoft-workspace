// SPDX-License-Identifier: MIT
// UserProfile's Passkeys section (ARC-0079, REQ-0136), shown while the server has passkeys on. Each passkey's row holds
// its name, Synced or This device only, when it was added and when it was last used, with Rename and Remove.
//
// Adding: the click asks for the add options first, which tells whether a recent confirmation of identity is needed.
// When it is, the "Add a passkey" dialog asks for one with the one confirm-identity dialog (identityConfirm.tsx, review 15
// section 5): what the person has, a passkey this browser can use, their password, their provider, an emailed code. With
// only a provider it says so and offers that alone, through the profile's pending-action round trip (the return opens
// the naming row, and the browser's prompt waits for another click). Then a row names the new passkey,
// filled with "Passkey on {system}" from the browser's system the way the Sessions list reads it, or "Passkey" when the
// system cannot be read. Continue runs the browser's prompt and sends the name the person confirmed; the server judges
// it. Removing opens a confirmation; a reverification_required answer offers the same choices inside it. The person's
// only way to sign in cannot be removed, and its Remove is held with a line saying why.
//
// The browser's own prompt (review 14 section 8): a cancel or timeout returns quietly; "This device already
// has a passkey for your account." when the browser says so while adding; any other failure, and any refusal from the
// server, a refusal line, with its own sentence for each of the three plain reasons.

import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";

import { usePartClass } from "../appearance/index.js";
import type { UsePasskeysResult, UserPasskey } from "../hooks/index.js";
import type { GetToken } from "../hooks/request.js";
import { type ResolvedLocalization, formatMessage, useLocalization } from "../localization/index.js";
import { type PasskeyFailure, canAddPasskey } from "../passkeys/api.js";
import { Dialog } from "./dialog.js";
import { Icon, PasskeyTile } from "./icons.js";
import { type ConfirmedVia, type IdentityMethods, confirmsInPlace, useIdentityConfirm } from "./identityConfirm.js";
import type { ProfileAction } from "./reverify.js";
import { Moment } from "./time.js";
import { describeUserAgent } from "./userAgent.js";

/** The longest passkey name the server keeps, in characters. */
const MAX_NAME = 64;

/** The name a new passkey is offered: "Passkey on {system}" from the browser's system, or "Passkey". */
export function defaultPasskeyName(userAgent: string, text: ResolvedLocalization): string {
  const { system } = describeUserAgent(userAgent);
  return system === null ? text.passkeyDefaultNameUnknown : formatMessage(text.passkeyDefaultName, { system });
}

/** The characters of a name as the server counts them: code points. */
const lengthOf = (name: string): number => [...name].length;

/** The sentence for a failed add, rename or remove; null for a cancel, which shows nothing. */
function failureText(error: PasskeyFailure, fallback: string, text: ResolvedLocalization): string | null {
  switch (error) {
    case "cancelled":
      return null;
    case "already_registered":
      return text.passkeyAlreadyOnDevice;
    case "passkey_name":
      return text.passkeyNameRefused;
    case "passkey_exists":
      return text.passkeyExistsRefused;
    case "passkey_limit":
      return text.passkeyLimitRefused;
    default:
      return fallback;
  }
}

export interface PasskeysSectionProps {
  readonly passkeys: UsePasskeysResult;
  /** True once this browser is known to be able to run a passkey ceremony. */
  readonly supported: boolean;
  /** How many linked accounts the user holds; undefined until GET /me has answered. */
  readonly accountCount: number | undefined;
  /** The provider the user confirms their identity with, or null when there is none. */
  readonly provider: { readonly label: string; readonly index: number } | null;
  /** A passkey action the profile came back to from the provider's confirmation; null for none. */
  readonly returned: Extract<ProfileAction, { kind: "passkey-add" | "passkey-remove" }> | null;
  readonly onReturnSeen: () => void;
  /** Starts the provider's confirmation for an action; false when there is none to start. */
  readonly startProviderReverification: (action: ProfileAction) => boolean;
  /** What the person can confirm it is them with, as the profile's other dialogs offer it. */
  readonly methods: IdentityMethods;
  readonly getToken: GetToken;
  readonly basePath: string;
  /** Called after a passkey is removed, which signs the user's other devices out (review 14 section 16.2). */
  readonly onRemoved?: () => void;
}

type Naming = { readonly name: string; readonly confirmed: ConfirmedVia | "provider" | null };
type RemoveDialog = { readonly passkey: UserPasskey; readonly returned: boolean; readonly choose: boolean };
type Line = "added" | "renamed" | "removed";

export function PasskeysSection(props: PasskeysSectionProps): ReactNode {
  const { passkeys, supported, accountCount, provider, returned, onReturnSeen, startProviderReverification, methods, getToken, basePath, onRemoved } = props;
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const nameFieldId = useId();
  const nameHintId = useId();
  const onlyWayId = useId();
  const [naming, setNaming] = useState<Naming | null>(null);
  const [probing, setProbing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [addDialog, setAddDialog] = useState(false);
  const [editing, setEditing] = useState<{ readonly id: string; readonly draft: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [removal, setRemoval] = useState<RemoveDialog | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeProblem, setRemoveProblem] = useState<"failed" | "again" | "unavailable" | null>(null);
  const [dialogUnavailable, setDialogUnavailable] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [line, setLine] = useState<Line | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const addRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const mounted = useRef(true);
  const list = passkeys.passkeys;
  const inPlace = confirmsInPlace(methods);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The confirmations inside the two dialogs: adding ends on the naming row, removing sends the removal again.
  const addConfirm = useIdentityConfirm({
    methods,
    intro: text.addPasskeyBodyChoices,
    getToken,
    basePath,
    reverifyWithPasskey: passkeys.reverify,
    onConfirmed: (via) => {
      setAddDialog(false);
      setDialogUnavailable(false);
      setNaming((current) => ({ name: current?.name ?? defaultPasskeyName(navigator.userAgent, text), confirmed: via }));
    },
    onProvider: () => confirmAddWithProvider(),
  });
  const removeConfirm = useIdentityConfirm({
    methods,
    intro: text.confirmIdentityNeeded,
    getToken,
    basePath,
    reverifyWithPasskey: passkeys.reverify,
    onConfirmed: () => {
      if (removal === null) return;
      setRemoval({ ...removal, choose: false });
      void confirmRemove();
    },
    onProvider: () => confirmRemoveWithProvider(),
  });

  // Back from the provider's confirmation: adding opens the naming row; removing reopens the confirmation for that
  // passkey once the list shows it still there. Nothing is sent until the person clicks again.
  useEffect(() => {
    if (returned === null) return;
    if (returned.kind === "passkey-add") {
      onReturnSeen();
      setNaming({ name: defaultPasskeyName(navigator.userAgent, text), confirmed: "provider" });
      return;
    }
    if (!passkeys.isLoaded) return;
    onReturnSeen();
    const passkey = list.find((entry) => entry.id === returned.id);
    if (passkey !== undefined) setRemoval({ passkey, returned: true, choose: false });
  }, [returned, passkeys.isLoaded, list, onReturnSeen, text]);

  const onlyWay = accountCount !== undefined && list.length === 1 && accountCount === 0;

  const resetConfirm = (): void => {
    addConfirm.reset();
    removeConfirm.reset();
    setDialogUnavailable(false);
  };

  // ---- adding ----

  const startAdd = async (): Promise<void> => {
    if (probing) return;
    setProblem(null);
    setLine(null);
    setFresh(null);
    setProbing(true);
    const result = await canAddPasskey(getToken, basePath);
    if (!mounted.current) return;
    setProbing(false);
    if (result.ok) {
      setNaming({ name: defaultPasskeyName(navigator.userAgent, text), confirmed: null });
      return;
    }
    if (result.error === "reverification_required") {
      resetConfirm();
      setAddDialog(true);
      return;
    }
    setProblem(result.error === "passkey_limit" ? text.passkeyLimitRefused : text.passkeyAddFailed);
  };

  const closeAddDialog = (): void => {
    if (addConfirm.busy) return;
    setAddDialog(false);
    resetConfirm();
  };

  const confirmAddWithProvider = (): void => {
    if (addConfirm.busy) return;
    if (!startProviderReverification({ kind: "passkey-add" })) setDialogUnavailable(true);
  };

  const create = async (): Promise<void> => {
    if (naming === null || creating) return;
    const name = naming.name.trim();
    if (name === "") return;
    setCreating(true);
    setProblem(null);
    const result = await passkeys.add(name);
    if (!mounted.current) return;
    setCreating(false);
    if (result.ok) {
      setNaming(null);
      setFresh(result.id ?? null);
      setLine("added");
      return;
    }
    if (result.error === "reverification_required") {
      resetConfirm();
      setAddDialog(true);
      return;
    }
    setProblem(failureText(result.error, text.passkeyAddFailed, text));
  };

  // ---- renaming ----

  const startRename = (passkey: UserPasskey): void => {
    setProblem(null);
    setLine(null);
    setFresh(null);
    setEditing({ id: passkey.id, draft: passkey.name });
  };

  const save = async (): Promise<void> => {
    if (editing === null || saving) return;
    const name = editing.draft.trim();
    if (name === "") return;
    setSaving(true);
    setProblem(null);
    const result = await passkeys.rename(editing.id, name);
    if (!mounted.current) return;
    setSaving(false);
    if (result.ok) {
      setEditing(null);
      setLine("renamed");
      return;
    }
    setProblem(failureText(result.error, text.passkeyRenameFailed, text));
  };

  // ---- removing ----

  const openRemoval = (passkey: UserPasskey, opener: HTMLButtonElement): void => {
    if (onlyWay) return;
    openerRef.current = opener;
    setProblem(null);
    setLine(null);
    setRemoveProblem(null);
    resetConfirm();
    setRemoval({ passkey, returned: false, choose: false });
  };

  const closeRemoval = (): void => {
    if (removeConfirm.busy) return;
    setRemoval(null);
    setRemoveProblem(null);
    resetConfirm();
  };

  const confirmRemove = async (): Promise<void> => {
    if (removal === null || removing) return;
    setRemoving(true);
    setRemoveProblem(null);
    const result = await passkeys.remove(removal.passkey.id);
    if (!mounted.current) return;
    setRemoving(false);
    if (result.ok) {
      setRemoval(null);
      setFresh(null);
      setLine("removed");
      onRemoved?.();
      return;
    }
    if (result.error !== "reverification_required") {
      setRemoveProblem("failed");
      return;
    }
    if (inPlace) {
      removeConfirm.reset();
      setRemoval({ ...removal, choose: true });
      return;
    }
    if (removal.returned) {
      setRemoveProblem("again");
      return;
    }
    if (!startProviderReverification({ kind: "passkey-remove", id: removal.passkey.id })) setRemoveProblem("unavailable");
  };

  const confirmRemoveWithProvider = (): void => {
    if (removeConfirm.busy || removal === null) return;
    if (!startProviderReverification({ kind: "passkey-remove", id: removal.passkey.id })) setRemoveProblem("unavailable");
  };

  // ---- rows ----

  const kind = (passkey: UserPasskey): ReactNode => {
    const label = passkey.synced ? text.passkeySynced : text.passkeyDeviceOnly;
    const help = passkey.synced ? text.passkeySyncedHelp : text.passkeyDeviceOnlyHelp;
    return (
      <span className={part("passkeyBadge")} title={help}>
        {label}
        <span data-evo-visually-hidden="">. {help}</span>
      </span>
    );
  };

  const counter = (value: string): ReactNode => <span data-evo-count="">{formatMessage(text.passkeyNameCount, { count: String(lengthOf(value)), max: String(MAX_NAME) })}</span>;

  const cancelOnEscape =
    (cancel: () => void) =>
    (event: KeyboardEvent<HTMLInputElement>): void => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      cancel();
    };

  const row = (passkey: UserPasskey): ReactNode => {
    if (editing?.id === passkey.id) {
      const empty = editing.draft.trim() === "";
      return (
        <li key={passkey.id} className={part("passkeyEdit")}>
          <PasskeyTile />
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <label htmlFor={nameFieldId}>{text.renamePasskeyField}</label>
            <div data-evo-edit-line="">
              <input
                id={nameFieldId}
                className={part("passkeyField")}
                value={editing.draft}
                maxLength={MAX_NAME}
                aria-describedby={nameHintId}
                autoComplete="off"
                autoFocus
                onChange={(event) => setEditing({ id: editing.id, draft: event.target.value })}
                onKeyDown={cancelOnEscape(() => setEditing(null))}
              />
              <button type="submit" className={part("confirmButton")} data-evo-variant="primary" aria-disabled={saving || empty ? true : undefined} aria-busy={saving ? true : undefined}>
                {saving ? text.savingPasskeyName : text.savePasskeyName}
              </button>
              <button type="button" className={part("revokeButton")} onClick={() => setEditing(null)}>
                {text.cancel}
              </button>
            </div>
            <div data-evo-edit-hint="" id={nameHintId}>
              <span>{text.passkeyNameHint}</span>
              {counter(editing.draft)}
            </div>
          </form>
        </li>
      );
    }
    const isFresh = fresh === passkey.id;
    return (
      <li key={passkey.id} className={part("passkeyRow")} data-evo-fresh={isFresh ? "" : undefined}>
        <PasskeyTile />
        <div>
          <div data-evo-passkey-name="">
            <span className={part("rowLabel")}>{passkey.name}</span>
            {kind(passkey)}
            {isFresh ? (
              <span data-evo-fresh-note="">
                <span data-evo-dot="" aria-hidden="true" />
                {text.passkeyJustAdded}
              </span>
            ) : null}
          </div>
          <div data-evo-passkey-dates="">
            <Moment at={passkey.createdAt} text={text.passkeyCreated} />
            {passkey.lastUsedAt === null ? <span>{text.passkeyNeverUsed}</span> : <Moment at={passkey.lastUsedAt} text={text.passkeyLastUsed} withTime />}
          </div>
        </div>
        <div data-evo-passkey-actions="">
          <button type="button" className={part("revokeButton")} aria-label={formatMessage(text.renamePasskeyLabel, { name: passkey.name })} onClick={() => startRename(passkey)}>
            {text.renamePasskey}
          </button>
          <button
            type="button"
            className={part("revokeButton")}
            aria-label={formatMessage(text.removePasskeyLabel, { name: passkey.name })}
            aria-disabled={onlyWay ? true : undefined}
            aria-describedby={onlyWay ? onlyWayId : undefined}
            onClick={(event) => openRemoval(passkey, event.currentTarget)}
          >
            {text.removePasskey}
          </button>
        </div>
      </li>
    );
  };

  const namingRow = (): ReactNode => {
    if (naming === null) return null;
    const empty = naming.name.trim() === "";
    return (
      <li className={part("passkeyEdit")} data-evo-fresh={list.length > 0 ? "" : undefined}>
        <PasskeyTile />
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <div data-evo-edit-head="">
            <label htmlFor={nameFieldId}>{text.namePasskeyField}</label>
            {naming.confirmed === null ? null : (
              <span data-evo-confirmed="">
                <Icon name="shieldCheck" size={13} />
                {naming.confirmed === "passkey"
                  ? text.passkeyConfirmedWithPasskey
                  : naming.confirmed === "password"
                    ? text.confirmedWithPassword
                    : naming.confirmed === "code"
                      ? text.confirmedWithCode
                      : formatMessage(text.passkeyConfirmedWith, { provider: provider?.label ?? "" })}
              </span>
            )}
          </div>
          <div data-evo-edit-line="">
            <input
              id={nameFieldId}
              className={part("passkeyField")}
              value={naming.name}
              maxLength={MAX_NAME}
              aria-describedby={nameHintId}
              autoComplete="off"
              autoFocus
              onChange={(event) => setNaming({ ...naming, name: event.target.value })}
              onKeyDown={cancelOnEscape(() => setNaming(null))}
            />
            <button type="submit" className={part("confirmButton")} data-evo-variant="primary" aria-disabled={creating || empty ? true : undefined} aria-busy={creating ? true : undefined}>
              {creating ? text.passkeyWaiting : text.createPasskey}
            </button>
            <button type="button" className={part("revokeButton")} onClick={() => !creating && setNaming(null)}>
              {text.cancel}
            </button>
          </div>
          <div data-evo-edit-hint="" id={nameHintId}>
            <span>{text.passkeyCreateHint}</span>
            {counter(naming.name)}
          </div>
        </form>
      </li>
    );
  };

  const addButton = (): ReactNode => (
    <button ref={addRef} type="button" className={part("revokeButton")} data-evo-add="" aria-busy={probing ? true : undefined} aria-disabled={probing ? true : undefined} onClick={() => void startAdd()}>
      <Icon name="plus" size={14} />
      {text.addPasskey}
    </button>
  );

  return (
    <div className={part("section")}>
      <h3 id={titleId} className={part("sectionTitle")}>
        {text.passkeysTitle}
      </h3>
      {passkeys.isLoaded && list.length === 0 && naming === null ? (
        <div className={part("list")}>
          <div className={part("passkeyEmpty")}>
            <span data-evo-halo="" aria-hidden="true">
              <Icon name="passkey" size={20} />
            </span>
            <div>
              <b>{text.passkeysEmptyTitle}</b>
              <p>{text.passkeysEmptyBody}</p>
            </div>
            {supported ? addButton() : null}
          </div>
        </div>
      ) : null}
      {passkeys.isLoaded && (list.length > 0 || naming !== null) ? (
        <ul className={part("list")} aria-labelledby={titleId}>
          {list.map(row)}
          {namingRow()}
        </ul>
      ) : null}
      {line !== null ? (
        <p role="status" className={part("notice")} data-evo-line="ok">
          <Icon name="checkCircle" size={14} />
          <span>{line === "added" ? text.passkeyAddedLine : line === "renamed" ? text.passkeyRenamedLine : text.passkeyRemovedLine}</span>
        </p>
      ) : null}
      {onlyWay ? (
        <p className={part("notice")} data-evo-line="" id={onlyWayId}>
          <Icon name="lock" size={14} />
          <span>{text.passkeyOnlyWay}</span>
        </p>
      ) : null}
      {problem !== null ? (
        <p role="alert" className={part("message")}>
          {problem}
        </p>
      ) : null}
      {passkeys.failed ? (
        <p role="alert" className={part("notice")}>
          {text.loadFailed}{" "}
          <button type="button" className={part("retryButton")} onClick={passkeys.reload}>
            {text.retry}
          </button>
        </p>
      ) : null}
      {!passkeys.isLoaded && !passkeys.failed ? <p className={part("notice")}>{text.loading}</p> : null}
      {supported && list.length > 0 && naming === null && editing === null ? addButton() : null}

      {addDialog ? (
        <Dialog
          compact
          icon={
            <span data-evo-tone="accent">
              <Icon name="passkey" size={18} />
            </span>
          }
          title={text.addPasskeyTitle}
          onClose={closeAddDialog}
          returnFocus={addRef}
          initialFocus={cancelRef}
          footer={
            <>
              {inPlace ? addConfirm.footerStart : null}
              <button ref={cancelRef} type="button" className={part("cancelButton")} onClick={closeAddDialog}>
                {text.cancel}
              </button>
              {inPlace ? addConfirm.footerEnd : null}
              {!inPlace && provider !== null ? (
                <button type="button" className={part("confirmButton")} data-evo-variant="primary" onClick={confirmAddWithProvider}>
                  {formatMessage(text.reverifyStart, { provider: provider.label })}
                </button>
              ) : null}
            </>
          }
        >
          {inPlace ? addConfirm.body : provider !== null ? <p>{formatMessage(text.addPasskeyBodyProvider, { provider: provider.label })}</p> : null}
          {dialogUnavailable || (!inPlace && provider === null) ? (
            <p role="alert" className={part("message")}>
              {text.accountActionUnavailable}
            </p>
          ) : null}
        </Dialog>
      ) : null}

      {removal !== null ? (
        <Dialog
          role="alertdialog"
          icon={<Icon name="trash" size={18} />}
          title={formatMessage(text.removePasskeyTitle, { name: removal.passkey.name })}
          onClose={closeRemoval}
          returnFocus={openerRef}
          initialFocus={cancelRef}
          footer={
            <>
              <button ref={cancelRef} type="button" className={part("cancelButton")} onClick={closeRemoval}>
                {text.cancel}
              </button>
              {removal.choose ? removeConfirm.footerStart : null}
              {removal.choose ? removeConfirm.footerEnd : (
                <button type="button" className={part("confirmButton")} aria-disabled={removing ? true : undefined} aria-busy={removing ? true : undefined} onClick={() => void confirmRemove()}>
                  <Icon name="trash" />
                  {removing ? text.removingPasskey : text.removePasskeyConfirm}
                </button>
              )}
            </>
          }
        >
          <p>{text.removePasskeyBody}</p>
          <p>{text.otherDevicesSignedOut}</p>
          <div data-evo-passkey-card="">
            <PasskeyTile />
            <div>
              <b>{removal.passkey.name}</b>
              <Moment
                at={removal.passkey.createdAt}
                text={formatMessage(text.passkeySummary, { kind: removal.passkey.synced ? text.passkeySynced : text.passkeyDeviceOnly, date: "{date}" })}
              />
            </div>
          </div>
          {removal.returned && provider !== null && removeProblem === null && !removal.choose ? (
            <p className={part("notice")}>{formatMessage(text.removePasskeyReturned, { provider: provider.label })}</p>
          ) : null}
          {removal.choose ? removeConfirm.body : null}
          {removeProblem === "failed" ? (
            <p role="alert" className={part("message")}>
              {text.passkeyRemoveFailed}
            </p>
          ) : null}
          {removeProblem === "unavailable" ? (
            <p role="alert" className={part("message")}>
              {text.accountActionUnavailable}
            </p>
          ) : null}
          {removeProblem === "again" && provider !== null ? (
            <p role="alert" className={part("message")}>
              {formatMessage(text.deleteReverifyAgain, { provider: provider.label })}{" "}
              <button type="button" className={part("reverifyButton")} onClick={confirmRemoveWithProvider}>
                {formatMessage(text.reverifyStart, { provider: provider.label })}
              </button>
            </p>
          ) : null}
        </Dialog>
      ) : null}
    </div>
  );
}
