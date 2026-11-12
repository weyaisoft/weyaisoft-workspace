// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019
// UserProfile (ARC-0018, REQ-0028): the user's name and picture, their own id with a copy control (REQ-0098), linked
// accounts, live sessions with revoke and sign out everywhere, and delete account behind a confirmation dialog. It works on a page of its own or inside UserButton's
// dialog.
//
// Sign out everywhere: one click sends POST {basePath}/sessions/revoke-all through useSessions().revokeAll(), with no
// confirmation, since it only ends sessions and signing in again undoes it. On 200 the provider signs the tab out and
// the profile unmounts with the user; any other answer shows the error line and the tab stays signed in.
//
// Deleting: confirm sends POST {basePath}/account/delete. On 200 the server has deleted the account and cleared the
// cookies, so a forced token refresh is refused and the provider signs the tab out through its own path; then the
// browser goes to afterSignOutUrl. On 403 reverification_required the browser goes to the provider's reverification
// start with a redirect back here (ARC-0037); back on the page the confirmation reopens and nothing is sent until the
// user confirms again. A second 403 shows a control to start reverification again and never navigates by itself.

import { type ReactNode, useContext, useEffect, useId, useRef, useState } from "react";

import { ROOT_CLASS, type PartClass, usePartClass, useVariablesRef } from "../appearance/index.js";
import { navigation } from "../controls/navigate.js";
import { type SessionEntry, useSessions, useUser } from "../hooks/index.js";
import { authedRequest, isRecord } from "../hooks/request.js";
import { type ResolvedLocalization, formatMessage, useLocalization } from "../localization/index.js";
import { useAuthContext } from "../provider/index.js";
import { Avatar } from "./avatar.js";
import { Dialog } from "./dialog.js";
import { ProfileHostContext } from "./host.js";
import { Icon, ProviderTile } from "./icons.js";
import { useIdentity } from "./identity.js";
import { readMarkers, removeMarkers, returnPath, reverifyProvider, reverifyUrl } from "./reverify.js";
import { Moment } from "./time.js";
import { describeUserAgent } from "./userAgent.js";

/** UserProfile takes no props; its look comes from the provider's appearance and its text from the localization. */
export type UserProfileProps = Record<string, never>;

/** What the confirmation dialog says after a refused delete. */
type DeleteProblem = "failed" | "again" | "unavailable";

/** The text describing a session's device: browser and system, one of them, or the raw user agent. */
export function deviceText(userAgent: string, text: ResolvedLocalization): string {
  const { browser, system } = describeUserAgent(userAgent);
  if (browser !== null && system !== null) return formatMessage(text.sessionDevice, { browser, system });
  if (browser !== null || system !== null) return (browser ?? system) as string;
  const raw = userAgent.trim();
  return raw === "" ? text.sessionUnknown : raw;
}

/** The tile beside a session: a phone for the phone systems, a laptop for everything else. */
function deviceIcon(userAgent: string): "phone" | "laptop" {
  const { system } = describeUserAgent(userAgent);
  return system === "iOS" || system === "Android" ? "phone" : "laptop";
}

function LoadFailed({ part, text, onRetry }: { part: PartClass; text: ResolvedLocalization; onRetry: () => void }): ReactNode {
  return (
    <p role="alert" className={part("notice")}>
      {text.loadFailed}{" "}
      <button type="button" className={part("retryButton")} onClick={onRetry}>
        {text.retry}
      </button>
    </p>
  );
}

/**
 * Renders the profile for the signed-in user, keyed by the user id, so everything the profile holds (dialogs, messages,
 * lists, requests in flight) is discarded when the user changes or signs out. Nothing while loading or signed out.
 */
export function UserProfile(_props: UserProfileProps): ReactNode {
  const { userId, mayReturn } = useIdentity();
  if (userId === null) return null;
  return <ProfileBody key={userId} userId={userId} mayReturn={mayReturn} />;
}

/**
 * The signed-in user's own id (REQ-0098), small and in monospace with a copy control on its row, so an operator can put
 * it in admins.userIds.
 */
function UserIdLine({ userId, part, text }: { readonly userId: string; readonly part: PartClass; readonly text: ResolvedLocalization }): ReactNode {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = (): void => {
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    void clipboard?.writeText(userId).catch(() => undefined);
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1400);
  };
  return (
    <p className={part("profileId")}>
      <span data-evo-label="">{text.userIdLabel}</span>
      <span>{userId}</span>
      <button type="button" className={part("copyButton")} aria-label={copied ? text.copiedUserId : text.copyUserId} data-evo-copied={copied ? "" : undefined} onClick={copy}>
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          {copied ? (
            <path d="M3.25 8.5 6.5 11.5l6.25-7" />
          ) : (
            <>
              <rect x="5.25" y="5.25" width="8.5" height="8.5" rx="1.75" />
              <path d="M10.75 5.25v-1.5a1.5 1.5 0 0 0-1.5-1.5h-5.5a1.5 1.5 0 0 0-1.5 1.5v5.5a1.5 1.5 0 0 0 1.5 1.5h1.5" />
            </>
          )}
        </svg>
      </button>
    </p>
  );
}

function ProfileBody({ userId, mayReturn }: { readonly userId: string; readonly mayReturn: boolean }): ReactNode {
  const { getToken, publicConfig } = useAuthContext();
  const host = useContext(ProfileHostContext);
  const userResult = useUser();
  const sessions = useSessions();
  const part = usePartClass();
  const text = useLocalization();
  const rootRef = useVariablesRef();
  const nameId = useId();
  const accountsId = useId();
  const sessionsId = useId();
  const [revoking, setRevoking] = useState<readonly string[]>([]);
  const [revokeFailed, setRevokeFailed] = useState(false);
  const [revokingAll, setRevokingAll] = useState(false);
  const [revokeAllFailed, setRevokeAllFailed] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [returned, setReturned] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [problem, setProblem] = useState<DeleteProblem | null>(null);
  const deleteRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const deletingRef = useRef(false);
  const mounted = useRef(true);
  const checkedReturn = useRef(false);
  const accounts = userResult.user?.accounts;
  const latestAccounts = useRef(accounts);
  const user = userResult.user;
  const inMenu = host !== null;
  const hostReturned = host?.returned === true;

  useEffect(() => {
    latestAccounts.current = accounts;
  });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Back from reverification: on a page of its own the profile reacts to evo_reverified=delete only without evo_profile;
  // inside UserButton's dialog, UserButton has read and removed the markers and says so through the host. Only the
  // first identity this profile knew may act on them.
  useEffect(() => {
    if (!mayReturn || checkedReturn.current) return;
    checkedReturn.current = true;
    if (inMenu) {
      if (!hostReturned) return;
    } else {
      const markers = readMarkers(window.location.search);
      if (markers.reverified !== "delete" || markers.profile !== null) return;
      removeMarkers();
    }
    setReturned(true);
    setConfirmOpen(true);
  }, [mayReturn, inMenu, hostReturned]);

  if (user === null) return null;

  const { basePath, providers } = publicConfig;
  const labelOf = (id: string): string => providers.find((provider) => provider.id === id)?.label ?? id;
  const placeOf = (id: string): number => providers.findIndex((provider) => provider.id === id);
  const reverifyLabel = labelOf(reverifyProvider(accounts, publicConfig) ?? providers[0]?.id ?? "");

  const revoke = (id: string): void => {
    if (revoking.includes(id)) return;
    setRevoking((current) => [...current, id]);
    setRevokeFailed(false);
    const done = (failed: boolean): void => {
      if (!mounted.current) return;
      setRevoking((current) => current.filter((entry) => entry !== id));
      if (failed) setRevokeFailed(true);
    };
    sessions.revoke(id).then(
      () => done(false),
      () => done(true),
    );
  };

  // Disabled while any revoke of this profile is in flight, its own included.
  const revokeAllDisabled = revokingAll || revoking.length > 0;
  const revokeAll = (): void => {
    if (revokeAllDisabled) return;
    setRevokingAll(true);
    setRevokeAllFailed(false);
    const done = (failed: boolean): void => {
      if (!mounted.current) return;
      setRevokingAll(false);
      if (failed) setRevokeAllFailed(true);
    };
    sessions.revokeAll().then(
      () => done(false),
      () => done(true),
    );
  };

  // Only ever called from a click: on the confirm button of a first attempt, or on the control shown after a second 403.
  const startReverification = (): void => {
    const provider = reverifyProvider(latestAccounts.current, publicConfig);
    const { pathname, search } = window.location;
    const target = provider === null ? null : returnPath(pathname, search, inMenu);
    const url = provider === null || target === null ? null : reverifyUrl(publicConfig, provider, target);
    if (url === null) {
      setProblem("unavailable");
      return;
    }
    navigation.assign(url);
  };

  const openConfirm = (): void => {
    setProblem(null);
    setConfirmOpen(true);
  };

  const closeConfirm = (): void => {
    setConfirmOpen(false);
    setProblem(null);
  };

  const confirmDelete = async (): Promise<void> => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setProblem(null);
    // A token is used only while this user's profile is still mounted: after a change of user it is not sent.
    const tokenForThisUser: typeof getToken = async (options) => {
      const token = await getToken(options);
      return mounted.current ? token : null;
    };
    let answer;
    try {
      answer = await authedRequest(tokenForThisUser, `${basePath}/account/delete`, "POST");
    } catch {
      answer = null;
    }
    // The user changed or signed out while the request was in flight: nothing more is shown or started for it.
    if (!mounted.current) return;
    if (answer !== null && answer.status === 200) {
      // The cookies are gone, so this refresh is refused and the provider signs the tab out and tells the other tabs.
      await getToken({ force: true }).catch(() => null);
      navigation.assign(publicConfig.afterSignOutUrl);
      return;
    }
    deletingRef.current = false;
    setDeleting(false);
    const code = answer !== null && isRecord(answer.body) ? answer.body.error : undefined;
    if (answer !== null && answer.status === 403 && code === "reverification_required") {
      if (returned) setProblem("again");
      else startReverification();
      return;
    }
    setProblem("failed");
  };

  const sessionRow = (session: SessionEntry): ReactNode => {
    const device = deviceText(session.userAgent, text);
    return (
      <li key={session.id} className={part("sessionRow")}>
        <span data-evo-device="" aria-hidden="true">
          <Icon name={deviceIcon(session.userAgent)} />
        </span>
        <div>
          <span className={part("rowLabel")}>{device}</span>
          {session.current ? <span className={part("currentBadge")}>{text.sessionThisDevice}</span> : null}
          <Moment className={part("meta")} at={session.lastActiveAt} text={text.sessionLastActive} withTime />
        </div>
        {session.current ? null : (
          <button
            type="button"
            className={part("revokeButton")}
            aria-label={formatMessage(revoking.includes(session.id) ? text.revokingSessionLabel : text.revokeSessionLabel, { device })}
            aria-disabled={revoking.includes(session.id) ? true : undefined}
            aria-busy={revoking.includes(session.id) ? true : undefined}
            onClick={() => revoke(session.id)}
          >
            {revoking.includes(session.id) ? text.revoking : text.revokeSession}
          </button>
        )}
      </li>
    );
  };

  return (
    <div ref={rootRef} className={`${ROOT_CLASS} ${part("profile")}`} role="group" aria-labelledby={nameId}>
      <div className={part("profileHeader")}>
        <Avatar name={user.name} picture={user.picture} />
        <div>
          <p id={nameId} className={part("profileName")}>
            {user.name}
          </p>
          <UserIdLine userId={userId} part={part} text={text} />
        </div>
      </div>

      <div className={part("section")}>
        <h3 id={accountsId} className={part("sectionTitle")}>
          {text.accountsTitle}
        </h3>
        {accounts !== undefined ? (
          <ul className={part("list")} aria-labelledby={accountsId}>
            {accounts.map((account) => (
              <li key={`${account.provider}\n${account.login}`} className={part("accountRow")}>
                <ProviderTile index={placeOf(account.provider)} label={labelOf(account.provider)} />
                <div>
                  <span className={part("rowLabel")}>{labelOf(account.provider)}</span>
                  <span className={part("rowText")}>{account.login}</span>
                </div>
                <Moment className={part("meta")} at={account.linkedAt} text={text.accountLinked} />
              </li>
            ))}
          </ul>
        ) : null}
        {userResult.failed ? <LoadFailed part={part} text={text} onRetry={userResult.reload} /> : null}
        {accounts === undefined && !userResult.failed ? <p className={part("notice")}>{text.loading}</p> : null}
      </div>

      <div className={part("section")}>
        <h3 id={sessionsId} className={part("sectionTitle")}>
          {text.sessionsTitle}
        </h3>
        {sessions.isLoaded ? (
          <ul className={part("list")} aria-labelledby={sessionsId}>
            {sessions.sessions.map(sessionRow)}
          </ul>
        ) : null}
        {sessions.isLoaded && sessions.truncated ? <p className={part("notice")}>{text.sessionsTruncated}</p> : null}
        {revokeFailed ? (
          <p role="alert" className={part("message")}>
            {text.revokeFailed}
          </p>
        ) : null}
        <button
          type="button"
          className={part("revokeButton")}
          aria-disabled={revokeAllDisabled ? true : undefined}
          aria-busy={revokingAll ? true : undefined}
          onClick={revokeAll}
        >
          <Icon name="logOut" size={14} />
          {revokingAll ? text.signingOutEverywhere : text.signOutEverywhere}
        </button>
        {revokeAllFailed ? (
          <p role="alert" className={part("message")}>
            {text.signOutEverywhereFailed}
          </p>
        ) : null}
        {sessions.failed ? <LoadFailed part={part} text={text} onRetry={sessions.reload} /> : null}
        {!sessions.isLoaded && !sessions.failed ? <p className={part("notice")}>{text.loading}</p> : null}
      </div>

      <div className={part("dangerZone")}>
        <p className={part("notice")}>
          <b>{text.deleteAccount}</b>
          {text.deleteDescription}
        </p>
        <button ref={deleteRef} type="button" className={part("deleteButton")} onClick={openConfirm}>
          <Icon name="trash" size={14} />
          {text.deleteAccount}
        </button>
      </div>

      {confirmOpen ? (
        <Dialog
          role="alertdialog"
          icon={<Icon name="trash" size={18} />}
          title={text.deleteConfirmTitle}
          onClose={closeConfirm}
          returnFocus={deleteRef}
          initialFocus={cancelRef}
          footer={
            <>
              <button ref={cancelRef} type="button" className={part("cancelButton")} onClick={closeConfirm}>
                {text.cancel}
              </button>
              <button type="button" className={part("confirmButton")} aria-disabled={deleting ? true : undefined} aria-busy={deleting ? true : undefined} onClick={() => void confirmDelete()}>
                <Icon name="trash" />
                {deleting ? text.deleting : text.deleteConfirm}
              </button>
            </>
          }
        >
          <p>{text.deleteConfirmBody}</p>
          {returned && problem === null ? <p className={part("notice")}>{formatMessage(text.deleteReturned, { provider: reverifyLabel })}</p> : null}
          {problem === "failed" ? (
            <p role="alert" className={part("message")}>
              {text.deleteFailed}
            </p>
          ) : null}
          {problem === "unavailable" ? (
            <p role="alert" className={part("message")}>
              {text.deleteUnavailable}
            </p>
          ) : null}
          {problem === "again" ? (
            <p role="alert" className={part("message")}>
              {formatMessage(text.deleteReverifyAgain, { provider: reverifyLabel })}{" "}
              <button type="button" className={part("reverifyButton")} onClick={startReverification}>
                {formatMessage(text.reverifyStart, { provider: reverifyLabel })}
              </button>
            </p>
          ) : null}
        </Dialog>
      ) : null}
    </div>
  );
}
