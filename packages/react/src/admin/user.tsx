// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0028 REQ-0091 REQ-0098 REQ-0102 ARC-0037 ARC-0047 IMP-0062
// One user's page (ARC-0047): the header with the id, the providers and the write controls, and three tabs: the
// overview (details, public metadata read-only, linked accounts, a summary of the sessions), the live sessions with
// revoke one and revoke all, and the user's events.
//
// The page offers no write control on the signed-in admin or on a user the detail marks isAdmin; the server refuses
// those writes anyway. Ban, unban and delete open a confirmation. Its confirm click sends the action; on 403
// reverification_required the panel stores the admin's id, the action, the user's id and a random nonce in this tab's
// sessionStorage and the browser goes at once to the provider's reverification start (REQ-0028, ARC-0037) with a
// redirect back to this page whose evo_reverified marker carries only that nonce. Back on the page, a marker whose nonce
// matches a stored entry that is unexpired and the signed-in admin's opens this user's page and the same confirmation,
// which says the admin has confirmed, and sends nothing until it is clicked again; anything else is a plain visit, so
// no link opens a confirmation and no address alone performs an action. Revoking sessions needs no reverification.
//
// Passkeys (ARC-0079, REQ-0133): while the server has passkeys on, the overview lists the user's passkeys in a card
// between linked accounts and sessions, each with a remove control behind a confirmation. Like revoking a session, the
// removal asks no reverification. The server refuses the user's last way to sign in, and the dialog then says so and
// points to ban or delete (review 14 section 8). When ban, unban or delete is refused with
// reverification_required and the signed-in admin has a passkey this browser can use, the confirmation offers "Use a
// passkey" beside the provider (section 8); a passkey confirms in place and the action is sent again.
//
// Two-step sign-in (ARC-0123, REQ-0190): the overview shows the user's two-step sign-in in a block after Passkeys: On
// with since when and the backup codes left, or the no-factor line, and Remove behind a confirmation that needs the
// admin's recent confirmation of identity, like ban and delete. There is no Remove on the admin's own account or
// another admin's. The confirmation says "They'll get an email." only when the user has an email address and
// publicConfig's emailDelivery is true. An admin with an authenticator confirms with a passkey, the authenticator code
// or a backup code (review 16 section 8).
//
// Usernames (ARC-0141, review 18 section 12 point 9): the details show a Username row whenever the user holds a name or
// publicConfig's usernames is on: the name, or "No username". While usernames is on, a held name has Clear, which opens
// the confirmation, "Clear the username {username}?" with the name kept on one line (review 18 section 16, S3), and needs the admin's recent confirmation of identity, as ban does.
// The admin never sets a name for someone. There is no Clear on the admin's own account or another admin's.

import { type KeyboardEvent, type ReactNode, type RefObject, useCallback, useEffect, useId, useRef, useState } from "react";

import { Avatar, avatarHue } from "../components/avatar.js";
import { Dialog } from "../components/dialog.js";
import { IdentityChoices } from "../components/confirmIdentity.js";
import { useIdentityConfirm } from "../components/identityConfirm.js";
import { OutlineTile, PasskeyTile, ProviderTile } from "../components/icons.js";
import { forgetPending, readStoredPending, returnPathWith, reverifyProvider, reverifyUrl, storePending } from "../components/reverify.js";
import { describeUserAgent } from "../components/userAgent.js";
import { navigation } from "../controls/navigate.js";
import type { PasskeyActionResult, UserAccount } from "../hooks/index.js";
import { formatMessage } from "../localization/index.js";
import { useAuthContext } from "../provider/index.js";
import { OrgMark, RoleBadge, roleLabel } from "../components/organizations/shared.js";
import type { AdminMembership, AdminPasskey, AdminSession, DetailAccount, Outcome, SessionList, UserDetail, WriteAction } from "./api.js";
import { Badge, Button, EmptyState, IdChip, JsonView, ProviderChip, StatusBadge } from "./bits.js";
import { type PanelSection, accountLabelOf, labelOf, placeOf, usePanel } from "./context.js";
import { EventList } from "./events.js";
import { day, dayTime, isoOf, loginText, shortId } from "./format.js";
import { AdminIcon } from "./icons.js";
import { PanelHeader } from "./users.js";

export type UserTab = "overview" | "sessions" | "events";

/** Confirming the signed-in admin's identity with a passkey: offered when they have one this browser can use. */
export interface PasskeyConfirm {
  readonly offered: boolean;
  readonly reverify: () => Promise<PasskeyActionResult>;
  /** True when the signed-in admin has an authenticator: they confirm with it or a backup code, and no provider. */
  readonly secondFactor?: boolean;
}

/** A confirmation the page should open once the user is loaded: one the admin came back to from reverification. */
export interface PendingAction {
  readonly action: WriteAction;
  readonly userId: string;
}

/** The sessionStorage key of the admin's pending action: the only thing the panel stores. */
export const PENDING_KEY = "evo-auth:admin-pending";

/** A user id as the panel accepts one: 1 to 64 printable ASCII characters. */
const USER_ID = /^[\x21-\x7e]{1,64}$/;
const NONCE_MARKER = /^admin-([A-Za-z0-9_-]{22})$/;

/**
 * Stores the admin's pending action for this tab and returns the evo_reverified value for the way back, which carries
 * only the nonce. When the storage refuses, nothing is stored and the return opens nothing.
 */
export function rememberPending(me: string, action: WriteAction, userId: string): string {
  return `admin-${storePending(PENDING_KEY, { me, action, userId })}`;
}

/** Whether an evo_reverified value is the panel's, in any shape, so that it is removed from the address on load. */
export function isPanelMarker(value: string | null): value is string {
  return value !== null && value.startsWith("admin-");
}

/**
 * The pending action a return marker stands for: the stored entry's action and user when the marker's nonce matches
 * it exactly, it has not expired, its admin is `me` and its fields have the shape the panel writes; otherwise null.
 * Reads only; forgetReturned deletes the entry.
 */
export function readReturned(value: string, me: string): PendingAction | null {
  const nonce = NONCE_MARKER.exec(value)?.[1];
  if (nonce === undefined) return null;
  const entry = readStoredPending(PENDING_KEY, nonce);
  if (entry === null) return null;
  const { me: owner, action, userId } = entry;
  if (typeof owner !== "string" || !USER_ID.test(owner) || owner !== me) return null;
  if (action !== "ban" && action !== "unban" && action !== "delete" && action !== "second-factor/remove" && action !== "username") return null;
  if (typeof userId !== "string" || !USER_ID.test(userId)) return null;
  return { action, userId };
}

/** Deletes the stored pending action, matched or not. */
export function forgetReturned(): void {
  forgetPending(PENDING_KEY);
}

type Problem = "failed" | "rate-limited" | "unavailable" | "again" | "no-reverify";
type FailReason = "rate-limited" | "unavailable" | "failed";
const reasonOf = (kind: Outcome<unknown>["kind"]): FailReason => (kind === "rate-limited" || kind === "unavailable" ? kind : "failed");

function deviceOf(userAgent: string, sessionDevice: string, unknown: string): string {
  const { browser, system } = describeUserAgent(userAgent);
  if (browser !== null && system !== null) return formatMessage(sessionDevice, { browser, system });
  if (browser !== null || system !== null) return (browser ?? system) as string;
  const raw = userAgent.trim();
  return raw === "" ? unknown : raw;
}

function deviceIcon(userAgent: string): "phone" | "laptop" {
  const { system } = describeUserAgent(userAgent);
  return system === "iOS" || system === "Android" ? "phone" : "laptop";
}

/** Whether a response carried the email fields for any account; when it did not, nothing is shown in their place. */
const carriesEmail = (detail: UserDetail): boolean => detail.accounts.some((account) => account.email !== undefined);

function ErrorLine({ reason }: { readonly reason: FailReason }): ReactNode {
  const { part, text } = usePanel();
  return (
    <p role="alert" className={part("adminMessage")}>
      {reason === "rate-limited" ? text.rateLimited : reason === "unavailable" ? text.serverUnavailable : text.actionFailed}
    </p>
  );
}

// ---- the confirmation ------------------------------------------------------------------------------------------------

interface ConfirmProps {
  readonly action: WriteAction;
  readonly detail: UserDetail;
  readonly liveSessions: number;
  readonly returned: boolean;
  readonly myAccounts: readonly UserAccount[] | undefined;
  readonly passkeyConfirm: PasskeyConfirm;
  readonly returnFocus: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly onDone: (action: WriteAction) => void;
}

function Confirm({ action, detail, liveSessions, returned, myAccounts, passkeyConfirm, returnFocus, onClose, onDone }: ConfirmProps): ReactNode {
  const { api, part, basePart, text, base, config, me, lost, backToUsers } = usePanel();
  const { getToken } = useAuthContext();
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const sendingRef = useRef(false);
  const mounted = useRef(true);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [choosing, setChoosing] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [passkeyFailed, setPasskeyFailed] = useState(false);
  const name = detail.displayName;
  const provider = labelOf(config, reverifyProvider(myAccounts, config) ?? config.providers[0]?.id ?? "");
  const providerId = reverifyProvider(myAccounts, config);
  const providerChoice = providerId === null ? null : { label: labelOf(config, providerId), index: placeOf(config, providerId) };
  // An admin with an authenticator confirms in place with it, a backup code or a passkey (review 16 section 8).
  const twoStep = passkeyConfirm.secondFactor === true;
  const retry = useRef<() => void>(() => undefined);
  const codeConfirm = useIdentityConfirm({
    methods: { passkey: passkeyConfirm.offered, password: null, provider: null, code: null, secondFactor: true },
    intro: base.confirmIdentityNeeded,
    getToken,
    basePath: config.basePath,
    reverifyWithPasskey: passkeyConfirm.reverify,
    onConfirmed: () => retry.current(),
    onProvider: () => undefined,
  });

  // Set again on each mount: React's development double mount runs the cleanup once before the real mount.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Only ever called from a click: the confirm button of a first attempt, or the control shown after a second 403.
  const startReverification = (): void => {
    const id = reverifyProvider(myAccounts, config);
    const { pathname, search } = window.location;
    const back = id === null ? null : returnPathWith(pathname, search, rememberPending(me, action, detail.id), false);
    const url = id === null || back === null ? null : reverifyUrl(config, id, back);
    if (url === null) {
      setProblem("no-reverify");
      return;
    }
    navigation.assign(url);
  };

  const confirm = async (): Promise<void> => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setProblem(null);
    const outcome = await api.write(action, detail.id);
    if (!mounted.current) return;
    sendingRef.current = false;
    setSending(false);
    if (outcome.kind === "ok") onDone(action);
    else if (outcome.kind === "not-found" && action === "second-factor/remove") onDone(action);
    else if (outcome.kind === "reverify") {
      if (twoStep) {
        codeConfirm.reset();
        setChoosing(true);
      } else if (passkeyConfirm.offered) setChoosing(true);
      else if (returned) setProblem("again");
      else startReverification();
    } else if (outcome.kind === "signed-out") lost();
    else if (outcome.kind === "not-found") backToUsers();
    else setProblem(reasonOf(outcome.kind));
  };

  // "Use a passkey": on success the action is sent again at once.
  const confirmWithPasskey = async (): Promise<void> => {
    if (waiting) return;
    setWaiting(true);
    setPasskeyFailed(false);
    const result = await passkeyConfirm.reverify();
    if (!mounted.current) return;
    setWaiting(false);
    if (result.ok) {
      setChoosing(false);
      await confirm();
    } else if (result.error !== "cancelled") setPasskeyFailed(true);
  };

  retry.current = () => {
    setChoosing(false);
    void confirm();
  };

  const close = (): void => {
    if (!waiting && !codeConfirm.busy) onClose();
  };

  const copy = {
    ban: { icon: "ban", tone: "danger", title: text.banTitle, body: text.banBody, ok: text.banConfirm, busy: text.banning, returnedText: text.banReturned },
    unban: { icon: "checkCircle", tone: "success", title: text.unbanTitle, body: text.unbanBody, ok: text.unbanConfirm, busy: text.unbanning, returnedText: text.unbanReturned },
    delete: {
      icon: "trash",
      tone: "danger",
      title: text.deleteUserTitle,
      body: detail.accounts.length === 1 ? text.deleteUserBodyOne : text.deleteUserBodyMany,
      ok: text.deleteUserConfirm,
      busy: text.deletingUser,
      returnedText: text.deleteUserReturned,
    },
    "second-factor/remove": {
      icon: "trash",
      tone: "danger",
      title: text.removeTwoStepTitle,
      body: text.removeTwoStepBody,
      ok: text.removeTwoStepConfirm,
      busy: text.removingTwoStep,
      returnedText: text.removeTwoStepReturned,
    },
    username: {
      icon: "x",
      tone: "danger",
      title: text.clearUsernameTitle,
      body: text.clearUsernameBody,
      ok: text.clearUsernameConfirm,
      busy: text.clearingUsername,
      returnedText: text.clearUsernameReturned,
    },
  } as const;
  const factor = detail.secondFactor;
  const emailed = config.emailDelivery && detail.accounts.some((account) => account.provider === "email");
  const c = copy[action];

  return (
    <Dialog
      role="alertdialog"
      icon={
        <span data-evo-tone={c.tone}>
          <AdminIcon name={c.icon} size={18} />
        </span>
      }
      title={action === "username" && typeof detail.username === "string" ? withUsername(c.title, detail.username) : formatMessage(c.title, { name })}
      onClose={close}
      returnFocus={returnFocus}
      initialFocus={cancelRef}
      footer={
        <>
          <button ref={cancelRef} type="button" className={basePart("cancelButton")} onClick={close}>
            {base.cancel}
          </button>
          {choosing && twoStep ? codeConfirm.footerStart : null}
          {choosing && twoStep ? codeConfirm.footerEnd : null}
          {choosing ? null : (
            <button
              type="button"
              className={basePart("confirmButton")}
              data-evo-variant={action === "unban" ? "primary" : undefined}
              aria-disabled={sending ? true : undefined}
              aria-busy={sending ? true : undefined}
              onClick={() => void confirm()}
            >
              <AdminIcon name={c.icon} />
              {sending ? c.busy : c.ok}
            </button>
          )}
        </>
      }
    >
      <p>{formatMessage(c.body, { name, count: String(detail.accounts.length) })}</p>
      <div className={part("dialogUser")}>
        <Avatar name={name} picture={detail.avatarUrl} />
        <div>
          <span data-evo-name="">{name}</span>
          <span data-evo-mono="">{detail.id}</span>
        </div>
      </div>
      {action === "ban" ? (
        <p className={part("consequence")} data-evo-tone="warning">
          <AdminIcon name="logOut" size={14} />
          {liveSessions === 1 ? text.banEndsOne : formatMessage(text.banEndsMany, { count: String(liveSessions) })}
        </p>
      ) : null}
      {action === "delete" ? (
        <p className={part("consequence")} data-evo-tone="danger">
          <AdminIcon name="alert" size={14} />
          {text.deleteUserFinal}
        </p>
      ) : null}
      {action === "second-factor/remove" && factor !== undefined ? (
        <>
          <div className={part("dialogUser")}>
            <OutlineTile name="phone" />
            <div>
              <span data-evo-name="">{text.twoStepAuthenticator}</span>
              <span data-evo-sub="">
                {factor.enabledAt === undefined
                  ? codesLeft(factor.backupCodesRemaining, text)
                  : formatMessage(text.removeTwoStepSummary, { date: day(factor.enabledAt), codes: codesLeft(factor.backupCodesRemaining, text) })}
              </span>
            </div>
          </div>
          <p className={part("consequence")} data-evo-tone="warning">
            <AdminIcon name="laptop" size={14} />
            {text.removeTwoStepEverywhere}
          </p>
          {emailed ? (
            <p className={part("consequence")} data-evo-tone="warning">
              <AdminIcon name="mail" size={14} />
              {text.removeTwoStepEmail}
            </p>
          ) : null}
        </>
      ) : null}
      {choosing && twoStep ? codeConfirm.body : null}
      {choosing && !twoStep ? (
        <IdentityChoices
          intro={base.confirmIdentityNeeded}
          provider={providerChoice}
          waiting={waiting}
          failed={passkeyFailed}
          onPasskey={() => void confirmWithPasskey()}
          onProvider={() => !waiting && startReverification()}
        />
      ) : null}
      {returned && problem === null && !choosing ? (
        <div className={part("banner")} data-evo-tone="info" role="status">
          <AdminIcon name="shieldCheck" />
          <div>
            {action === "username" && typeof detail.username === "string"
              ? withUsername(formatMessage(c.returnedText, { provider, name }), detail.username)
              : formatMessage(c.returnedText, { provider, name })}
          </div>
        </div>
      ) : null}
      {problem === "failed" || problem === "rate-limited" || problem === "unavailable" ? <ErrorLine reason={problem} /> : null}
      {problem === "no-reverify" ? (
        <p role="alert" className={part("adminMessage")}>
          {text.reverifyUnavailable}
        </p>
      ) : null}
      {problem === "again" ? (
        <p role="alert" className={part("adminMessage")}>
          {formatMessage(base.deleteReverifyAgain, { provider })}{" "}
          <button type="button" className={basePart("reverifyButton")} onClick={startReverification}>
            {formatMessage(base.reverifyStart, { provider })}
          </button>
        </p>
      ) : null}
    </Dialog>
  );
}

// ---- sessions ----------------------------------------------------------------------------------------------------------

function SessionsCard({ detail, sessions, locked, onChanged }: { readonly detail: UserDetail; readonly sessions: SessionList; readonly locked: boolean; readonly onChanged: () => void }): ReactNode {
  const { api, part, text, base, notify, lost, backToUsers } = usePanel();
  const [revoking, setRevoking] = useState<readonly string[]>([]);
  const [revokingAll, setRevokingAll] = useState(false);
  const [failed, setFailed] = useState<FailReason | null>(null);
  const titleId = useId();
  const mounted = useRef(true);
  // Set again on each mount: React's development double mount runs the cleanup once before the real mount.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const settle = (outcome: Outcome<true>, done: () => void): void => {
    if (!mounted.current) return;
    if (outcome.kind === "ok") {
      done();
      onChanged();
    } else if (outcome.kind === "signed-out") lost();
    else if (outcome.kind === "not-found") backToUsers();
    else setFailed(reasonOf(outcome.kind));
  };

  const revoke = (session: AdminSession): void => {
    if (revoking.includes(session.sessionId) || revokingAll) return;
    setRevoking((current) => [...current, session.sessionId]);
    setFailed(null);
    void api.revoke(detail.id, session.sessionId).then((outcome) => {
      if (mounted.current) setRevoking((current) => current.filter((id) => id !== session.sessionId));
      settle(outcome, () => notify(text.toastSessionRevoked));
    });
  };

  const revokeAll = (): void => {
    if (revokingAll || revoking.length > 0) return;
    const count = sessions.sessions.length;
    setRevokingAll(true);
    setFailed(null);
    void api.revokeAll(detail.id).then((outcome) => {
      if (mounted.current) setRevokingAll(false);
      settle(outcome, () => notify(count === 1 ? text.toastRevokedOne : formatMessage(text.toastRevokedMany, { count: String(count) })));
    });
  };

  const list = sessions.sessions;
  return (
    <section className={part("adminCard")} data-evo-clip="" aria-labelledby={titleId}>
      <div className={part("cardHeader")}>
        <h3 id={titleId} className={part("cardTitle")}>
          <AdminIcon name="laptop" />
          {text.liveSessionsTitle}
        </h3>
        <span data-evo-sub="">{text.liveSessionsSource}</span>
        <div data-evo-end="">
          {!locked && list.length > 0 ? (
            <Button variant="danger-soft" small icon="logOut" aria-disabled={revokingAll || revoking.length > 0 ? true : undefined} aria-busy={revokingAll ? true : undefined} onClick={revokeAll}>
              {revokingAll ? text.revokingAll : text.revokeAll}
            </Button>
          ) : null}
        </div>
      </div>
      {failed !== null ? <ErrorLine reason={failed} /> : null}
      {list.length > 0 ? (
        <>
          <div className={part("adminSessionRow")} data-evo-head="">
            <span />
            <span>{text.columnDevice}</span>
            <span>{text.created}</span>
            <span>{text.columnExpires}</span>
            <span />
          </div>
          <ul data-evo-sessions="">
            {list.map((session) => {
              const device = deviceOf(session.userAgent, base.sessionDevice, base.sessionUnknown);
              const busy = revoking.includes(session.sessionId);
              return (
                <li key={session.sessionId} className={part("adminSessionRow")}>
                  <span data-evo-device="" aria-hidden="true">
                    <AdminIcon name={deviceIcon(session.userAgent)} />
                  </span>
                  <div>
                    <div data-evo-device-name="">{device}</div>
                    <div data-evo-mono="">{shortId(session.sessionId)}</div>
                  </div>
                  <time dateTime={isoOf(session.createdAt)}>{dayTime(session.createdAt)}</time>
                  <time dateTime={isoOf(session.expiresAt)}>{dayTime(session.expiresAt)}</time>
                  <div data-evo-action="">
                    {locked ? null : (
                      <button
                        type="button"
                        className={part("adminRevokeButton")}
                        aria-label={formatMessage(busy ? base.revokingSessionLabel : base.revokeSessionLabel, { device })}
                        aria-disabled={busy || revokingAll ? true : undefined}
                        aria-busy={busy ? true : undefined}
                        onClick={() => revoke(session)}
                      >
                        {busy ? base.revoking : base.revokeSession}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {sessions.truncated ? <p data-evo-notice="">{text.sessionsTruncatedAdmin}</p> : null}
        </>
      ) : (
        <EmptyState icon="laptop" title={text.sessionsEmptyTitle}>
          <p>{detail.bannedAt !== null ? text.sessionsEmptyBanned : text.sessionsEmptyBody}</p>
        </EmptyState>
      )}
    </section>
  );
}

// ---- passkeys ----------------------------------------------------------------------------------------------------------

function RemovePasskey({ detail, passkey, returnFocus, onClose, onDone }: { readonly detail: UserDetail; readonly passkey: AdminPasskey; readonly returnFocus: RefObject<HTMLElement | null>; readonly onClose: () => void; readonly onDone: () => void }): ReactNode {
  const { api, part, basePart, text, base, lost, backToUsers } = usePanel();
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<FailReason | "last-method" | null>(null);
  const sendingRef = useRef(false);
  const mounted = useRef(true);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const name = detail.displayName;
  const others = (detail.passkeys?.length ?? 1) - 1;
  const kind = passkey.synced ? base.passkeySynced : base.passkeyDeviceOnly;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const confirm = async (): Promise<void> => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setProblem(null);
    const outcome = await api.removePasskey(detail.id, passkey.id);
    if (!mounted.current) return;
    sendingRef.current = false;
    setSending(false);
    if (outcome.kind === "ok") onDone();
    else if (outcome.kind === "last-method") setProblem("last-method");
    else if (outcome.kind === "signed-out") lost();
    else if (outcome.kind === "not-found") backToUsers();
    else setProblem(reasonOf(outcome.kind));
  };

  const body = others <= 0 ? text.removeUserPasskeyBodyNone : others === 1 ? text.removeUserPasskeyBodyOne : text.removeUserPasskeyBodyMany;
  return (
    <Dialog
      role="alertdialog"
      icon={
        <span data-evo-tone="danger">
          <AdminIcon name="trash" size={18} />
        </span>
      }
      title={formatMessage(text.removeUserPasskeyTitle, { name })}
      onClose={onClose}
      returnFocus={returnFocus}
      initialFocus={cancelRef}
      footer={
        <>
          <button ref={cancelRef} type="button" className={basePart("cancelButton")} onClick={onClose}>
            {base.cancel}
          </button>
          <button type="button" className={basePart("confirmButton")} aria-disabled={sending ? true : undefined} aria-busy={sending ? true : undefined} onClick={() => void confirm()}>
            <AdminIcon name="trash" />
            {sending ? base.removingPasskey : base.removePasskeyConfirm}
          </button>
        </>
      }
    >
      <p>{formatMessage(body, { name })}</p>
      <div className={part("dialogUser")} data-evo-stack-pair="">
        <div>
          <Avatar name={name} picture={detail.avatarUrl} />
          <div>
            <span data-evo-name="">{name}</span>
            <span data-evo-mono="">{detail.id}</span>
          </div>
        </div>
        <div>
          <PasskeyTile />
          <div>
            <span data-evo-name="">{passkey.name}</span>
            <span data-evo-sub="">{formatMessage(base.passkeySummary, { kind, date: day(passkey.createdAt) })}</span>
          </div>
        </div>
      </div>
      {problem === "last-method" ? (
        <p role="alert" className={part("adminMessage")}>
          {formatMessage(text.removePasskeyLastMethod, { name })}
        </p>
      ) : problem !== null ? (
        <ErrorLine reason={problem} />
      ) : null}
    </Dialog>
  );
}

function PasskeysCard({ detail, passkeys, locked, onChanged }: { readonly detail: UserDetail; readonly passkeys: readonly AdminPasskey[]; readonly locked: boolean; readonly onChanged: () => void }): ReactNode {
  const { part, text, base, notify } = usePanel();
  const titleId = useId();
  const [removing, setRemoving] = useState<AdminPasskey | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  return (
    <section className={part("adminCard")} aria-labelledby={titleId}>
      <div className={part("cardHeader")}>
        <h3 id={titleId} className={part("cardTitle")}>
          <AdminIcon name="passkey" />
          {base.passkeysTitle}
        </h3>
        <div data-evo-end="">
          <span data-evo-sub="" data-evo-numeric="">
            {passkeys.length}
          </span>
        </div>
      </div>
      {passkeys.length > 0 ? (
        <ul data-evo-accounts="">
          {passkeys.map((passkey) => {
            const help = passkey.synced ? base.passkeySyncedHelp : base.passkeyDeviceOnlyHelp;
            return (
              <li key={passkey.id} className={part("account")} data-evo-passkey="">
                <PasskeyTile />
                <div>
                  <div data-evo-account-top="">
                    <b>{passkey.name}</b>
                    <span className={part("badge")} data-evo-size="sm" title={help}>
                      {passkey.synced ? base.passkeySynced : base.passkeyDeviceOnly}
                      <span data-evo-visually-hidden="">. {help}</span>
                    </span>
                  </div>
                  <div data-evo-account-line="" data-evo-numeric="">
                    <AdminIcon name="calendar" size={13} />
                    <time dateTime={isoOf(passkey.createdAt)}>{formatMessage(base.passkeyCreated, { date: day(passkey.createdAt) })}</time>
                  </div>
                  <div data-evo-account-line="" data-evo-numeric="">
                    <AdminIcon name="clock" size={13} />
                    {passkey.lastUsedAt === null ? (
                      <span>{base.passkeyNeverUsed}</span>
                    ) : (
                      <time dateTime={isoOf(passkey.lastUsedAt)}>{formatMessage(base.passkeyLastUsed, { date: dayTime(passkey.lastUsedAt) })}</time>
                    )}
                  </div>
                </div>
                {locked ? null : (
                  <button
                    type="button"
                    data-evo-icon-button=""
                    aria-label={formatMessage(base.removePasskeyLabel, { name: passkey.name })}
                    title={text.removePasskeyTooltip}
                    onClick={(event) => {
                      openerRef.current = event.currentTarget;
                      setRemoving(passkey);
                    }}
                  >
                    <AdminIcon name="trash" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p data-evo-notice="" data-evo-card-pad="">
          {text.passkeysEmpty}
        </p>
      )}
      <div data-evo-card-footer="" data-evo-note="">
        <AdminIcon name="info" size={13} />
        <span>{formatMessage(text.passkeysNote, { name: detail.displayName })}</span>
      </div>
      {removing !== null && !locked ? (
        <RemovePasskey
          detail={detail}
          passkey={removing}
          returnFocus={openerRef}
          onClose={() => setRemoving(null)}
          onDone={() => {
            setRemoving(null);
            notify(text.toastPasskeyRemoved);
            onChanged();
          }}
        />
      ) : null}
    </section>
  );
}

// ---- two-step sign-in ---------------------------------------------------------------------------------------------------

function codesLeft(count: number, text: ReturnType<typeof usePanel>["text"]): string {
  return count === 0 ? text.twoStepCodesNone : count === 1 ? text.twoStepCodesLeftOne : formatMessage(text.twoStepCodesLeft, { count: String(count) });
}

/** The user's two-step sign-in: On with since when and the codes left, or the no-factor line; Remove unless locked. */
function TwoStepCard({ detail, factor, locked, removed, onRemove }: { readonly detail: UserDetail; readonly factor: NonNullable<UserDetail["secondFactor"]>; readonly locked: boolean; readonly removed: boolean; readonly onRemove: (opener: HTMLButtonElement) => void }): ReactNode {
  const { part, text, config } = usePanel();
  const titleId = useId();
  const emailed = config.emailDelivery && detail.accounts.some((account) => account.provider === "email");
  return (
    <section className={part("adminCard")} aria-labelledby={titleId}>
      <div className={part("cardHeader")}>
        <h3 id={titleId} className={part("cardTitle")}>
          <AdminIcon name="shieldCheck" />
          {text.twoStepTitle}
        </h3>
        <div data-evo-end="">
          {factor.authenticator ? (
            <Badge tone="success" small dot>
              {text.twoStepOn}
            </Badge>
          ) : (
            <Badge small>{text.twoStepOff}</Badge>
          )}
        </div>
      </div>
      {factor.authenticator ? (
        <ul data-evo-accounts="">
          <li className={part("account")} data-evo-passkey="" data-evo-two-step-row="">
            <OutlineTile name="phone" />
            <div>
              <div data-evo-account-top="">
                <b>{text.twoStepAuthenticator}</b>
              </div>
              {factor.enabledAt === undefined ? null : (
                <div data-evo-account-line="" data-evo-numeric="">
                  <AdminIcon name="calendar" size={13} />
                  <time dateTime={isoOf(factor.enabledAt)}>{formatMessage(text.twoStepOnSince, { date: day(factor.enabledAt) })}</time>
                </div>
              )}
              <div data-evo-account-line="" data-evo-numeric="">
                <AdminIcon name="key" size={13} />
                <span>{codesLeft(factor.backupCodesRemaining, text)}</span>
              </div>
            </div>
            {locked ? null : (
              <button type="button" className={part("button")} data-evo-variant="danger-quiet" data-evo-size="sm" aria-label={formatMessage(text.twoStepRemoveLabel, { name: detail.displayName })} onClick={(event) => onRemove(event.currentTarget)}>
                <AdminIcon name="trash" size={14} />
                {text.twoStepRemove}
              </button>
            )}
          </li>
        </ul>
      ) : (
        <>
          <p data-evo-notice="" data-evo-card-pad="">
            {text.twoStepNone}
          </p>
          {removed ? (
            <p role="status" data-evo-card-pad="" data-evo-removed-line="">
              <AdminIcon name="checkCircle" size={14} />
              <span>{formatMessage(emailed ? text.twoStepRemovedLineEmail : text.twoStepRemovedLine, { name: detail.displayName })}</span>
            </p>
          ) : null}
        </>
      )}
      <div data-evo-card-footer="" data-evo-note="">
        <AdminIcon name="info" size={13} />
        <span>{formatMessage(text.twoStepNote, { name: detail.displayName })}</span>
      </div>
    </section>
  );
}

// ---- organisations -----------------------------------------------------------------------------------------------------

/**
 * The user's organisations and role in each, while organisations are on. Each opens the organisation's page, and each
 * can be removed after a confirmation; the server refuses to remove the last member who can manage an organisation's
 * members, and the card says so. A membership is not the user, so this is offered for every user, an admin included.
 */
function MembershipsCard({ detail, memberships, onChanged }: { readonly detail: UserDetail; readonly memberships: readonly AdminMembership[]; readonly onChanged: () => void }): ReactNode {
  const { api, part, basePart, text, base, config, notify, lost, openOrganization } = usePanel();
  const titleId = useId();
  const [removing, setRemoving] = useState<AdminMembership | null>(null);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  const confirm = async (): Promise<void> => {
    if (removing === null || sending) return;
    setSending(true);
    const outcome = await api.member("remove", removing.organizationId, detail.id);
    setSending(false);
    const target = removing;
    setRemoving(null);
    if (outcome.kind === "ok" || outcome.kind === "not-found") {
      if (outcome.kind === "ok") notify(formatMessage(text.toastMemberRemoved, { name: detail.displayName, organization: target.name }));
      onChanged();
    } else if (outcome.kind === "signed-out") lost();
    else if (outcome.kind === "refused") setProblem(outcome.reason === "last_manager" ? text.organizationLastManager : outcome.reason === "not_member" ? text.organizationNotMember : text.actionFailed);
    else setProblem(reasonOf(outcome.kind) === "rate-limited" ? text.rateLimited : reasonOf(outcome.kind) === "unavailable" ? text.serverUnavailable : text.actionFailed);
  };

  return (
    <section className={part("adminCard")} aria-labelledby={titleId}>
      <div className={part("cardHeader")}>
        <h3 id={titleId} className={part("cardTitle")}>
          <AdminIcon name="building" />
          {text.membershipsTitle}
        </h3>
        <div data-evo-end="">
          <span data-evo-sub="" data-evo-numeric="">
            {memberships.length}
          </span>
        </div>
      </div>
      {memberships.length > 0 ? (
        <ul data-evo-accounts="">
          {memberships.map((membership) => (
            <li key={membership.organizationId} className={part("account")} data-evo-membership="">
              <OrgMark name={membership.name} imageUrl={membership.imageUrl} size={32} />
              <div>
                <div data-evo-account-top="">
                  <button type="button" data-evo-text-link="" onClick={() => openOrganization(membership.organizationId)}>
                    {membership.name}
                  </button>
                  <RoleBadge label={roleLabel(config, membership.role)} />
                </div>
                <div data-evo-account-line="" data-evo-mono="">
                  {membership.slug}
                </div>
              </div>
              <button
                type="button"
                data-evo-icon-button=""
                aria-label={formatMessage(text.removeMembershipLabel, { name: detail.displayName, organization: membership.name })}
                title={text.removeMembershipTooltip}
                onClick={(event) => {
                  openerRef.current = event.currentTarget;
                  setProblem(null);
                  setRemoving(membership);
                }}
              >
                <AdminIcon name="trash" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p data-evo-notice="" data-evo-card-pad="">
          {text.membershipsEmpty}
        </p>
      )}
      {problem !== null ? (
        <div data-evo-card-footer="" data-evo-note="" role="alert">
          <AdminIcon name="lock" size={13} />
          <span>{problem}</span>
        </div>
      ) : null}
      {removing !== null ? (
        <Dialog
          role="alertdialog"
          icon={
            <span data-evo-tone="danger">
              <AdminIcon name="trash" size={18} />
            </span>
          }
          title={formatMessage(text.removeMemberTitle, { name: detail.displayName, organization: removing.name })}
          onClose={() => !sending && setRemoving(null)}
          returnFocus={openerRef}
          initialFocus={cancelRef}
          footer={
            <>
              <button ref={cancelRef} type="button" className={basePart("cancelButton")} onClick={() => !sending && setRemoving(null)}>
                {base.cancel}
              </button>
              <button type="button" className={basePart("confirmButton")} aria-disabled={sending ? true : undefined} aria-busy={sending ? true : undefined} onClick={() => void confirm()}>
                <AdminIcon name="trash" />
                {sending ? base.orgRemoving : text.removeMemberConfirm}
              </button>
            </>
          }
        >
          <p>{formatMessage(text.removeMemberBody, { organization: removing.name })}</p>
          <div className={part("dialogUser")}>
            <OrgMark name={removing.name} imageUrl={removing.imageUrl} size={32} />
            <div>
              <span data-evo-name="">{removing.name}</span>
              <span data-evo-mono="">{removing.slug}</span>
            </div>
          </div>
        </Dialog>
      ) : null}
    </section>
  );
}

// ---- the overview ------------------------------------------------------------------------------------------------------

/**
 * The email account's password, as the admin read gives it: set, none, or turned off after 100 failed sign-ins in a row,
 * which no admin control turns back on; the person resets it by email. Never a hash.
 */
function PasswordState({ account, name }: { readonly account: DetailAccount; readonly name: string }): ReactNode {
  const { text } = usePanel();
  if (account.passwordSet === true && account.passwordDisabled === true) {
    const first = name.trim().split(/\s+/)[0] ?? name;
    return (
      <>
        <div data-evo-account-line="" data-evo-password-state="off">
          <Badge tone="danger" small icon="lock">
            {text.passwordTurnedOff}
          </Badge>
        </div>
        <p data-evo-account-note="">
          <AdminIcon name="info" size={13} />
          <span>{formatMessage(text.passwordTurnedOffNote, { name: first })}</span>
        </p>
      </>
    );
  }
  return (
    <div data-evo-account-line="" data-evo-password-state={account.passwordSet === true ? "set" : "none"}>
      <AdminIcon name="lock" size={13} />
      {account.passwordSet === true ? text.passwordSet : text.passwordNone}
    </div>
  );
}

/** The template with {username} as the name in data-evo-username, which never breaks at its dots or dashes. */
function withUsername(template: string, username: string): ReactNode {
  const [before, after] = template.split("{username}");
  if (after === undefined) return template;
  return (
    <>
      {before}
      <span data-evo-username="">{username}</span>
      {after}
    </>
  );
}

/**
 * The details' Username row (ARC-0141): the name in plain text, or "No username", with Clear while usernames are on and
 * the page offers writes on this user. Shown whenever a name is held, and while usernames are on.
 */
function UsernameRow({ detail, locked, onClear }: { readonly detail: UserDetail; readonly locked: boolean; readonly onClear: (opener: HTMLButtonElement) => void }): ReactNode {
  const { part, text, config } = usePanel();
  const held = detail.username;
  if (held === undefined || (held === null && !config.usernames)) return null;
  return (
    <>
      <dt>{text.username}</dt>
      <dd data-evo-username-row="">
        {held === null ? <span data-evo-none="">{text.usernameNone}</span> : <span data-evo-username="">{held}</span>}
        {held !== null && config.usernames && !locked ? (
          <button
            type="button"
            className={part("button")}
            data-evo-variant="danger-quiet"
            data-evo-size="sm"
            aria-label={formatMessage(text.usernameClearLabel, { name: detail.displayName })}
            onClick={(event) => onClear(event.currentTarget)}
          >
            <AdminIcon name="x" size={14} />
            {text.usernameClear}
          </button>
        ) : null}
      </dd>
    </>
  );
}

function Overview({
  detail,
  sessions,
  locked,
  onChanged,
  onTab,
  twoStepRemoved,
  onRemoveTwoStep,
  onClearUsername,
}: {
  readonly detail: UserDetail;
  readonly sessions: SessionList;
  readonly locked: boolean;
  readonly onChanged: () => void;
  readonly onTab: (tab: UserTab) => void;
  readonly twoStepRemoved: boolean;
  readonly onRemoveTwoStep: (opener: HTMLButtonElement) => void;
  readonly onClearUsername: (opener: HTMLButtonElement) => void;
}): ReactNode {
  const { part, text, base, config } = usePanel();
  const ids = { details: useId(), metadata: useId(), accounts: useId(), sessions: useId() };
  const primary = detail.accounts[0];
  const withEmail = carriesEmail(detail);
  const metadataEmpty = Object.keys(detail.publicMetadata).length === 0;
  const verifiedBadge = (verified: boolean | undefined): ReactNode =>
    verified === true ? (
      <Badge tone="success" small icon="check">
        {text.verified}
      </Badge>
    ) : (
      <Badge small>{text.notVerified}</Badge>
    );
  const live = sessions.sessions;

  return (
    <div data-evo-grid="">
      <div data-evo-stack="">
        <section className={part("adminCard")} aria-labelledby={ids.details}>
          <div className={part("cardHeader")}>
            <h3 id={ids.details} className={part("cardTitle")}>
              <AdminIcon name="user" />
              {text.detailsTitle}
            </h3>
          </div>
          <dl className={part("details")}>
            <dt>{text.displayName}</dt>
            <dd>{detail.displayName}</dd>
            <dt>{text.login}</dt>
            <dd>
              {primary !== undefined && primary.login !== "" ? loginText(primary.login) : <span data-evo-none="">{text.noLogin}</span>}
              {primary !== undefined ? <span data-evo-sub="">{formatMessage(text.loginFrom, { provider: accountLabelOf(config, primary.provider, text.emailAccount) })}</span> : null}
            </dd>
            <UsernameRow detail={detail} locked={locked} onClear={onClearUsername} />
            {withEmail && primary !== undefined ? (
              <>
                <dt>{text.primaryEmail}</dt>
                <dd>
                  {typeof primary.email === "string" ? (
                    <>
                      {primary.email}
                      {verifiedBadge(primary.emailVerified)}
                    </>
                  ) : (
                    <span data-evo-none="">{formatMessage(text.primaryEmailNone, { provider: accountLabelOf(config, primary.provider, text.emailAccount) })}</span>
                  )}
                </dd>
              </>
            ) : null}
            <dt>{text.created}</dt>
            <dd data-evo-numeric="">
              <time dateTime={isoOf(detail.createdAt)}>{dayTime(detail.createdAt)}</time>
            </dd>
            <dt>{text.status}</dt>
            <dd>
              <StatusBadge banned={detail.bannedAt !== null} />
            </dd>
            <dt>{text.role}</dt>
            <dd>
              {detail.isAdmin ? (
                <Badge tone="violet" icon="shield">
                  {text.badgeAdmin}
                </Badge>
              ) : (
                <span data-evo-cell="muted">{text.roleUser}</span>
              )}
            </dd>
          </dl>
        </section>
        <section className={part("adminCard")} aria-labelledby={ids.metadata}>
          <div className={part("cardHeader")}>
            <h3 id={ids.metadata} className={part("cardTitle")}>
              <AdminIcon name="braces" />
              {text.metadataTitle}
            </h3>
            <span data-evo-sub="">{text.metadataSource}</span>
            <div data-evo-end="">
              <Badge icon="lock">{text.readOnly}</Badge>
            </div>
          </div>
          {metadataEmpty ? (
            <div className={part("metadata")} data-evo-empty="">
              <AdminIcon name="braces" />
              <span>{text.metadataEmpty}</span>
            </div>
          ) : (
            <JsonView value={detail.publicMetadata} label={text.metadataLabel} />
          )}
        </section>
      </div>
      <div data-evo-stack="">
        {detail.memberships === undefined ? null : <MembershipsCard detail={detail} memberships={detail.memberships} onChanged={onChanged} />}
        <section className={part("adminCard")} aria-labelledby={ids.accounts}>
          <div className={part("cardHeader")}>
            <h3 id={ids.accounts} className={part("cardTitle")}>
              <AdminIcon name="link" />
              {base.accountsTitle}
            </h3>
            <div data-evo-end="">
              <span data-evo-sub="" data-evo-numeric="">
                {detail.accounts.length}
              </span>
            </div>
          </div>
          <ul data-evo-accounts="">
            {detail.accounts.map((account, index) => {
              // The email account (review 15 section 5): its address is its login, so it is shown once, with the
              // password's state under it; a provider's account says nothing about passwords.
              const isEmail = account.provider === "email" && !config.providers.some((provider) => provider.id === "email");
              return (
              <li key={`${account.provider}\n${account.login}\n${index}`} className={part("account")}>
                {isEmail ? <OutlineTile name="mail" /> : <ProviderTile index={placeOf(config, account.provider)} label={labelOf(config, account.provider)} />}
                <div>
                  <div data-evo-account-top="">
                    <b>{accountLabelOf(config, account.provider, text.emailAccount)}</b>
                    {index === 0 ? <Badge small>{text.primaryAccount}</Badge> : null}
                  </div>
                  {isEmail && typeof account.email === "string" ? null : (
                    <div data-evo-account-line="">{account.login !== "" ? loginText(account.login) : <span data-evo-none="">{text.noLogin}</span>}</div>
                  )}
                  {account.email === undefined ? null : (
                    <div data-evo-account-line="">
                      {typeof account.email === "string" ? (
                        <>
                          {account.email}
                          {verifiedBadge(account.emailVerified)}
                        </>
                      ) : (
                        <span data-evo-none="">{text.accountNoEmail}</span>
                      )}
                    </div>
                  )}
                  {isEmail && account.passwordSet !== undefined ? <PasswordState account={account} name={detail.displayName} /> : null}
                  <div data-evo-account-line="" data-evo-numeric="">
                    <AdminIcon name="calendar" size={13} />
                    <time dateTime={isoOf(account.linkedAt)}>{formatMessage(base.accountLinked, { date: day(account.linkedAt) })}</time>
                  </div>
                </div>
              </li>
              );
            })}
          </ul>
        </section>
        {detail.passkeys === undefined ? null : <PasskeysCard detail={detail} passkeys={detail.passkeys} locked={locked} onChanged={onChanged} />}
        {detail.secondFactor === undefined || config.secondFactor === undefined ? null : (
          <TwoStepCard detail={detail} factor={detail.secondFactor} locked={locked} removed={twoStepRemoved} onRemove={onRemoveTwoStep} />
        )}
        <section className={part("adminCard")} aria-labelledby={ids.sessions}>
          <div className={part("cardHeader")}>
            <h3 id={ids.sessions} className={part("cardTitle")}>
              <AdminIcon name="laptop" />
              {base.sessionsTitle}
            </h3>
          </div>
          <div data-evo-card-pad="">
            <div data-evo-stat="">
              <b>{live.length}</b>
              <span>{live.length === 1 ? text.liveSessionOne : text.liveSessionMany}</span>
            </div>
            {live.length > 0 ? (
              <ul data-evo-devices="">
                {live.map((session) => (
                  <li key={session.sessionId}>
                    <span data-evo-device="" aria-hidden="true">
                      <AdminIcon name={deviceIcon(session.userAgent)} size={14} />
                    </span>
                    {deviceOf(session.userAgent, base.sessionDevice, base.sessionUnknown)}
                    <time dateTime={isoOf(session.createdAt)}>{day(session.createdAt)}</time>
                  </li>
                ))}
              </ul>
            ) : (
              <p data-evo-notice="">{text.noLiveSessionsShort}</p>
            )}
          </div>
          <div data-evo-card-footer="">
            <button type="button" data-evo-text-link="" onClick={() => onTab("sessions")}>
              {text.viewSessions}
              <AdminIcon name="arrowRight" size={14} />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

// ---- the page ----------------------------------------------------------------------------------------------------------

type Load = { readonly state: "loading" } | { readonly state: "done"; readonly detail: UserDetail; readonly sessions: SessionList } | { readonly state: "failed"; readonly reason: FailReason };

interface UserViewProps {
  readonly userId: string;
  readonly tab: UserTab;
  readonly onTab: (tab: UserTab) => void;
  readonly onSection: (section: PanelSection) => void;
  /** A confirmation to open once the user is loaded: the admin came back from reverification for it. */
  readonly pending: PendingAction | null;
  readonly onPendingSeen: () => void;
  readonly myAccounts: readonly UserAccount[] | undefined;
  readonly passkeyConfirm: PasskeyConfirm;
}

const TABS: readonly { readonly tab: UserTab; readonly icon: "grid" | "laptop" | "activity" }[] = [
  { tab: "overview", icon: "grid" },
  { tab: "sessions", icon: "laptop" },
  { tab: "events", icon: "activity" },
];

export function UserView({ userId, tab, onTab, onSection, pending, onPendingSeen, myAccounts, passkeyConfirm }: UserViewProps): ReactNode {
  const { api, part, text, base, me, notify, lost, backToUsers } = usePanel();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [dialog, setDialog] = useState<{ readonly action: WriteAction; readonly returned: boolean } | null>(null);
  const banRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const twoStepRef = useRef<HTMLButtonElement | null>(null);
  const usernameRef = useRef<HTMLButtonElement | null>(null);
  const [twoStepRemoved, setTwoStepRemoved] = useState(false);
  const tabIds = { overview: useId(), sessions: useId(), events: useId() };
  const panelId = useId();

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let live = true;
    void Promise.all([api.user(userId), api.sessions(userId)]).then(([detail, sessions]) => {
      if (!live) return;
      if (detail.kind === "ok" && sessions.kind === "ok") {
        setLoad({ state: "done", detail: detail.value, sessions: sessions.value });
        return;
      }
      const failed = detail.kind === "ok" ? sessions : detail;
      if (failed.kind === "signed-out") lost();
      else if (failed.kind === "not-found") backToUsers();
      else setLoad({ state: "failed", reason: reasonOf(failed.kind) });
    });
    return () => {
      live = false;
    };
  }, [api, userId, attempt, lost, backToUsers]);

  const detail = load.state === "done" ? load.detail : null;
  const locked = detail === null || detail.id === me || detail.isAdmin;

  // Back from reverification: once the user is loaded, the confirmation for that action opens, if the page would offer
  // it; nothing is sent until the admin clicks confirm in it.
  useEffect(() => {
    if (pending === null || detail === null) return;
    onPendingSeen();
    if (pending.userId !== detail.id || locked) return;
    const banned = detail.bannedAt !== null;
    if ((pending.action === "ban" && banned) || (pending.action === "unban" && !banned)) return;
    if (pending.action === "second-factor/remove" && detail.secondFactor?.authenticator !== true) return;
    if (pending.action === "username" && typeof detail.username !== "string") return;
    setDialog({ action: pending.action, returned: true });
  }, [pending, detail, locked, onPendingSeen]);

  const done = (action: WriteAction): void => {
    if (detail === null) return;
    setDialog(null);
    const name = detail.displayName;
    if (action === "second-factor/remove") {
      notify(text.toastTwoStepRemoved);
      setTwoStepRemoved(true);
      reload();
      return;
    }
    if (action === "username") {
      notify(text.toastUsernameCleared);
      reload();
      return;
    }
    if (action === "delete") {
      notify(formatMessage(text.toastDeleted, { name }));
      backToUsers();
      return;
    }
    notify(formatMessage(action === "ban" ? text.toastBanned : text.toastUnbanned, { name }));
    reload();
  };

  const onTabKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const at = TABS.findIndex((entry) => entry.tab === tab);
    let next = at;
    if (event.key === "ArrowRight") next = (at + 1) % TABS.length;
    else if (event.key === "ArrowLeft") next = (at - 1 + TABS.length) % TABS.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = TABS.length - 1;
    else return;
    event.preventDefault();
    const target = TABS[next] as (typeof TABS)[number];
    onTab(target.tab);
    document.getElementById(tabIds[target.tab])?.focus();
  };

  const crumbs = (name: string | null): ReactNode => (
    <nav className={part("breadcrumb")} aria-label={text.breadcrumb}>
      <button type="button" onClick={backToUsers}>
        <AdminIcon name="chevronLeft" size={14} />
        {text.backToUsers}
      </button>
      {name === null ? null : (
        <>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{name}</span>
        </>
      )}
    </nav>
  );

  if (load.state !== "done") {
    return (
      <>
        <PanelHeader section="users" onSection={onSection} />
        {crumbs(null)}
        <section className={part("surface")}>
          {load.state === "loading" ? (
            <div className={part("emptyState")} role="status">
              <p>{base.loading}</p>
            </div>
          ) : (
            <EmptyState icon="alertCircle" danger title={text.failedTitle} role="alert">
              <p>{load.reason === "rate-limited" ? text.rateLimited : load.reason === "unavailable" ? text.serverUnavailable : text.failedBodyPlain}</p>
              <Button variant="secondary" icon="retry" onClick={reload}>
                {base.retry}
              </Button>
            </EmptyState>
          )}
        </section>
      </>
    );
  }

  const { sessions } = load;
  const user = load.detail;
  const banned = user.bannedAt !== null;
  const primary = user.accounts[0];
  const withEmail = carriesEmail(user);
  const isMe = user.id === me;

  return (
    <>
      <PanelHeader section="users" onSection={onSection} />
      {crumbs(user.displayName)}
      <section className={part("userHeader")} data-evo-hue={avatarHue(user.displayName)} aria-label={user.displayName}>
        <span data-evo-band="" aria-hidden="true" />
        <div data-evo-top="">
          <Avatar name={user.displayName} picture={user.avatarUrl} />
          <div data-evo-identity="">
            <div className={part("userName")}>
              <h2>{user.displayName}</h2>
              {banned ? (
                <Badge tone="danger" dot>
                  {text.statusBanned}
                </Badge>
              ) : null}
              {user.isAdmin ? (
                <Badge tone="violet" icon="shield">
                  {text.badgeAdmin}
                </Badge>
              ) : null}
              {isMe ? <Badge tone="accent">{text.badgeYou}</Badge> : null}
            </div>
            <div className={part("userMeta")}>
              {primary !== undefined && primary.login !== "" ? (
                <span>
                  <AdminIcon name="user" size={14} />
                  {loginText(primary.login)}
                </span>
              ) : null}
              {withEmail ? (
                typeof primary?.email === "string" ? (
                  <span>
                    <AdminIcon name="mail" size={14} />
                    {primary.email}
                  </span>
                ) : (
                  <span data-evo-none="">
                    <AdminIcon name="mail" size={14} />
                    {text.noEmail}
                  </span>
                )
              ) : null}
              <span data-evo-numeric="">
                <AdminIcon name="calendar" size={14} />
                <time dateTime={isoOf(user.createdAt)}>{formatMessage(text.joined, { date: day(user.createdAt) })}</time>
              </span>
            </div>
            <div data-evo-chips="">
              <IdChip id={user.id} />
              {user.accounts.map((account, index) => (
                <ProviderChip key={`${account.provider}\n${index}`} provider={account.provider} />
              ))}
            </div>
          </div>
          <div className={part("userActions")}>
            {isMe ? (
              <span className={part("lockLine")}>
                <AdminIcon name="lock" size={14} />
                {text.lockSelf}
              </span>
            ) : user.isAdmin ? (
              <span className={part("lockLine")}>
                <AdminIcon name="lock" size={14} />
                {text.lockAdmin}
              </span>
            ) : (
              <>
                <Button variant="secondary" icon={banned ? "checkCircle" : "ban"} buttonRef={banRef} onClick={() => setDialog({ action: banned ? "unban" : "ban", returned: false })}>
                  {banned ? text.actionUnban : text.actionBan}
                </Button>
                <Button variant="danger-soft" icon="trash" buttonRef={deleteRef} onClick={() => setDialog({ action: "delete", returned: false })}>
                  {text.actionDelete}
                </Button>
              </>
            )}
          </div>
        </div>
        <div className={part("tabs")} role="tablist" onKeyDown={onTabKey}>
          {TABS.map((entry) => (
            <button
              key={entry.tab}
              id={tabIds[entry.tab]}
              type="button"
              role="tab"
              className={part("tab")}
              aria-selected={tab === entry.tab}
              aria-controls={panelId}
              tabIndex={tab === entry.tab ? 0 : -1}
              onClick={() => onTab(entry.tab)}
            >
              <AdminIcon name={entry.icon} />
              {entry.tab === "overview" ? text.tabOverview : entry.tab === "sessions" ? text.tabSessions : text.tabEvents}
              {entry.tab === "sessions" ? <span data-evo-count="">{sessions.sessions.length}</span> : null}
            </button>
          ))}
        </div>
      </section>
      {banned ? (
        <div className={part("banner")} data-evo-tone="danger" role="status">
          <AdminIcon name="ban" />
          <div>
            <b>{formatMessage(text.bannedTitle, { name: user.displayName })}</b>
            {text.bannedBody}
          </div>
        </div>
      ) : null}
      <div id={panelId} role="tabpanel" aria-labelledby={tabIds[tab]} data-evo-tab-panel="">
        {tab === "overview" ? <Overview
            detail={user}
            sessions={sessions}
            locked={locked}
            onChanged={reload}
            onTab={onTab}
            twoStepRemoved={twoStepRemoved}
            onRemoveTwoStep={(opener) => {
              twoStepRef.current = opener;
              setTwoStepRemoved(false);
              setDialog({ action: "second-factor/remove", returned: false });
            }}
            onClearUsername={(opener) => {
              usernameRef.current = opener;
              setDialog({ action: "username", returned: false });
            }}
          /> : null}
        {tab === "sessions" ? <SessionsCard detail={user} sessions={sessions} locked={locked} onChanged={reload} /> : null}
        {tab === "events" ? (
          <section className={part("surface")} data-evo-clip="" aria-label={text.tabEvents}>
            <EventList userId={user.id} />
          </section>
        ) : null}
      </div>
      {dialog !== null && !locked ? (
        <Confirm
          action={dialog.action}
          detail={user}
          liveSessions={sessions.sessions.length}
          returned={dialog.returned}
          myAccounts={myAccounts}
          passkeyConfirm={passkeyConfirm}
          returnFocus={dialog.action === "delete" ? deleteRef : dialog.action === "second-factor/remove" ? twoStepRef : dialog.action === "username" ? usernameRef : banRef}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      ) : null}
    </>
  );
}
