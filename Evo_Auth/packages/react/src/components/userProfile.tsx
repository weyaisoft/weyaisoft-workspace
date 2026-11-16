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
//
// The pending action is carried as every pending action in the product is (REQ-0028, ARC-0018, reverify.ts): before
// leaving, the profile stores the signed-in user's id, the action and a random nonce in this tab's sessionStorage, and
// the return marker carries only the nonce. Back on the page the confirmation and its "You confirmed with ..." line open
// only when the nonce matches the stored entry, unexpired and this user's, and the action is one the profile offers
// now; the entry is deleted once read and the marker removed, matched or not. Anything else is a plain visit, so a link
// someone else made opens nothing. When sessionStorage refuses the entry, reverification still starts and the return
// opens nothing; the user's next click goes through because the confirmation with the provider is fresh.
//
// Connecting and disconnecting accounts (ARC-0048, review 11 section F): each configured provider the user holds no
// account at has Connect, and each account has Disconnect while another remains. Each opens a confirmation; its confirm
// sends POST {basePath}/{provider}/link with {redirect} or POST {basePath}/account/unlink with {provider,
// providerUserId}. A link's 200 {url} is the provider's authorize address, which the browser then goes to; a 403
// reverification_required goes through the same reverification round trip as deleting, and the return reopens that
// confirmation and sends nothing until the user confirms again. Back from a link with evo_linked=1, the profile says
// which account was connected, so a wrong one can be disconnected at once: the account GET /me lists with the latest
// linkedAt, never one the address names, so a crafted address cannot choose the account that line names.
//
// Passkeys (ARC-0079, REQ-0136): with passkeys on in the public config the profile shows its Passkeys section
// (passkeysSection.tsx). For every confirmed action alike (deleting, connecting, disconnecting, adding or removing a
// passkey), a reverification_required answer offers "Use a passkey" beside the provider when the user has a passkey
// this browser can use; the passkey confirms in place and the action is sent again. Without one, nothing changes.
//
// Two-step sign-in (ARC-0123, REQ-0190): while publicConfig's secondFactor member says enabled, the profile shows its
// "Two-step sign-in" section (twoStepSection.tsx) after Passkeys. For a person with an authenticator, every
// confirmation of identity in the profile offers a passkey, the authenticator code and a backup code, and nothing else
// (review 16 section 8).
//
// Usernames (ARC-0138, review 18 section 7): while publicConfig.usernames is true and GET /me sends the username, the
// "Username" section (accountSections.tsx) follows Password. Its change and removal come back from the provider's
// confirmation as username-change and username-remove, as the email actions do.

import { type ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from "react";

import { ROOT_CLASS, type PartClass, usePartClass, useVariablesRef } from "../appearance/index.js";
import { navigation } from "../controls/navigate.js";
import { type SessionEntry, usePasskeys, useSessions, useUser } from "../hooks/index.js";
import { authedRequest, isRecord } from "../hooks/request.js";
import { type ResolvedLocalization, formatMessage, useLocalization } from "../localization/index.js";
import { passkeysSupported } from "../passkeys/webauthn.js";
import { useAuthContext } from "../provider/index.js";
import { EmailSection, NameSection, PasswordSection, type SectionShared, UsernameSection } from "./accountSections.js";
import { Avatar } from "./avatar.js";
import { Dialog } from "./dialog.js";
import { confirmsInPlace, identityMethods, useIdentityConfirm } from "./identityConfirm.js";
import { ProfileHostContext } from "./host.js";
import { Icon, ProviderTile } from "./icons.js";
import { useIdentity } from "./identity.js";
import { EMAIL_PROVIDER } from "../email/address.js";
import { PasskeysSection, type PasskeysSectionProps } from "./passkeysSection.js";
import { TwoStepSection } from "./twoStepSection.js";
import { type ProfileAction, connectPath, forgetPending, isProfileMarker, readMarkers, readProfileReturn, rememberProfileAction } from "./reverify.js";
import { PROFILE_PENDING_KEY, removeMarkers, returnPathWith, reverifyProvider, reverifyUrl } from "./reverify.js";
import { Moment } from "./time.js";
import { describeUserAgent } from "./userAgent.js";

/** UserProfile takes no props; its look comes from the provider's appearance and its text from the localization. */
export type UserProfileProps = Record<string, never>;

/** What the confirmation dialog says after a refused delete. */
type DeleteProblem = "failed" | "again" | "unavailable";

/** A connect or disconnect waiting for its confirmation: the kind and the provider id. */
type AccountAction = { readonly kind: "link" | "unlink"; readonly provider: string };

/**
 * The account GET /me lists as the most recently linked: the one with the latest linkedAt, or undefined when there is
 * none or two share the latest time, so the line never names an account that may not be the one just linked.
 */
function latestLinked<T extends { readonly linkedAt: number }>(accounts: readonly T[] | undefined): T | undefined {
  let latest: T | undefined;
  let tied = false;
  for (const account of accounts ?? []) {
    if (latest === undefined || account.linkedAt > latest.linkedAt) {
      latest = account;
      tied = false;
    } else if (account.linkedAt === latest.linkedAt) tied = true;
  }
  return tied ? undefined : latest;
}

/** The provider's authorize address from a link start's 200 body, or null when it is not an http or https address. */
function authorizeAddress(body: unknown): string | null {
  if (!isRecord(body) || typeof body.url !== "string") return null;
  try {
    const url = new URL(body.url);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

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
  const { getToken, markSigningOut, publicConfig } = useAuthContext();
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
  const inMenu = host !== null;
  const hostReturned = host?.returned === true;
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
  const [action, setAction] = useState<AccountAction | null>(null);
  const [actionReturned, setActionReturned] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionProblem, setActionProblem] = useState<DeleteProblem | null>(null);
  // A connect or disconnect the stored entry asked for, waiting for GET /me to tell whether the profile offers it now.
  const [awaiting, setAwaiting] = useState<AccountAction | null>(null);
  const [linkedReturn, setLinkedReturn] = useState(false);
  const actionBusyRef = useRef(false);
  const actionOpenerRef = useRef<HTMLButtonElement | null>(null);
  const actionCancelRef = useRef<HTMLButtonElement | null>(null);
  const connectId = useId();
  const user = userResult.user;
  const passkeys = usePasskeys();
  const [supported, setSupported] = useState(false);
  // A passkey action the profile came back to from the provider: the Passkeys section opens it.
  const [passkeyReturn, setPasskeyReturn] = useState<PasskeysSectionProps["returned"]>(null);
  // The confirm-identity choices shown in the delete or the account dialog.
  const [choosing, setChoosing] = useState(false);
  const passkeyOffered = publicConfig.passkeys && supported && passkeys.passkeys.length > 0;
  const clearPasskeyReturn = useCallback(() => setPasskeyReturn(null), []);
  // An email or password action the profile came back to from the provider: its section opens it.
  const [emailReturn, setEmailReturn] = useState<"email-change" | "email-remove" | null>(null);
  const [passwordReturn, setPasswordReturn] = useState(false);
  const clearEmailReturn = useCallback(() => setEmailReturn(null), []);
  const clearPasswordReturn = useCallback(() => setPasswordReturn(false), []);
  // A username action the profile came back to from the provider: the Username section opens it.
  const [usernameReturn, setUsernameReturn] = useState<"username-change" | "username-remove" | null>(null);
  const clearUsernameReturn = useCallback(() => setUsernameReturn(null), []);
  // Two-step set-up the profile came back to from the provider: its section opens it.
  const [twoStepReturn, setTwoStepReturn] = useState(false);
  const clearTwoStepReturn = useCallback(() => setTwoStepReturn(false), []);
  // A passkey is a way to sign in like an account: an account can be disconnected while another way remains.
  const passkeyCount = publicConfig.passkeys ? passkeys.passkeys.length : 0;

  useEffect(() => {
    latestAccounts.current = accounts;
  });

  useEffect(() => {
    mounted.current = true;
    setSupported(passkeysSupported());
    return () => {
      mounted.current = false;
    };
  }, []);

  // Back from reverification or from a link, read once after the first render (the server and the first browser render
  // show a plain profile) and only by the first identity this profile knew. On a page of its own the profile reads the
  // address only without evo_profile; inside UserButton's dialog only with evo_profile=menu, when UserButton opened the
  // dialog for that return. No other component reads the profile's stored entry. The entry is deleted and the markers
  // leave the address once read, matched or not; the ref keeps React's development double effect from reading again.
  useEffect(() => {
    if (!mayReturn || checkedReturn.current) return;
    checkedReturn.current = true;
    if (inMenu && !hostReturned) return;
    const markers = readMarkers(window.location.search);
    if (markers.profile !== (inMenu ? "menu" : null)) return;
    const marker = isProfileMarker(markers.reverified) ? markers.reverified : null;
    if (marker === null && markers.linked === null && markers.connect === null) return;
    const back = marker === null ? null : readProfileReturn(marker, userId);
    if (marker !== null) forgetPending(PROFILE_PENDING_KEY);
    removeMarkers();
    if (markers.linked === "1") setLinkedReturn(true);
    if (back?.kind === "delete") {
      setReturned(true);
      setConfirmOpen(true);
    } else if (back?.kind === "passkey-add" || back?.kind === "passkey-remove") {
      setPasskeyReturn(back);
    } else if (back?.kind === "email-change" || back?.kind === "email-remove") {
      setEmailReturn(back.kind);
    } else if (back?.kind === "password-change") {
      setPasswordReturn(true);
    } else if (back?.kind === "two-step-setup") {
      setTwoStepReturn(true);
    } else if (back?.kind === "username-change" || back?.kind === "username-remove") {
      setUsernameReturn(back.kind);
    } else if (back !== null) setAwaiting(back);
  }, [mayReturn, inMenu, hostReturned, userId]);

  // A returned connect or disconnect opens only when the profile offers it now: the provider is still configured, and
  // the user holds no account there (connect), or holds one there and another besides (disconnect).
  useEffect(() => {
    // With passkeys on, a passkey counts as a way in, so the list must have answered too.
    if (awaiting === null || accounts === undefined || (publicConfig.passkeys && !passkeys.isLoaded)) return;
    setAwaiting(null);
    const configured = publicConfig.providers.some((provider) => provider.id === awaiting.provider);
    const held = accounts.some((account) => account.provider === awaiting.provider);
    if (!configured || (awaiting.kind === "link" ? held : !held || accounts.length + passkeyCount < 2)) return;
    setAction(awaiting);
    setActionReturned(true);
  }, [awaiting, accounts, publicConfig, passkeys.isLoaded, passkeyCount]);

  const { basePath, providers, emailAuth } = publicConfig;
  const labelOf = (id: string): string => providers.find((provider) => provider.id === id)?.label ?? id;
  const placeOf = (id: string): number => providers.findIndex((provider) => provider.id === id);

  // A token is used only while this user's profile is still mounted: after a change of user it is not sent.
  const tokenForThisUser: typeof getToken = async (options) => {
    const token = await getToken(options);
    return mounted.current ? token : null;
  };

  // What the person can confirm it is them with (review 15 section 5): a passkey this browser can use, their password
  // unless it is turned off, their provider, a code sent to their address. The address is the email account's login.
  // With an authenticator: a passkey, the authenticator code and a backup code only (review 16 section 8).
  const emailAccount = accounts?.find((account) => account.provider === EMAIL_PROVIDER);
  const emailRoutes = emailAuth.code || emailAuth.link || emailAuth.password;
  const reverifyIdEarly = reverifyProvider(accounts, publicConfig);
  const methods = identityMethods({
    accounts,
    // A leftover factor restricts nothing while two-step sign-in is off (review 16 section 17 point 13).
    authenticator: publicConfig.secondFactor?.enabled === true && userResult.user?.secondFactor?.authenticator === true,
    passkey: passkeyOffered,
    emailAuth,
    provider: reverifyIdEarly === null ? null : { label: labelOf(reverifyIdEarly), index: placeOf(reverifyIdEarly) },
  });
  // The confirmation inside the delete and the account dialogs; each ends by sending its action again.
  const deleteRetry = useRef<() => void>(() => undefined);
  const deleteProvider = useRef<() => void>(() => undefined);
  const actionRetry = useRef<() => void>(() => undefined);
  const actionProvider = useRef<() => void>(() => undefined);
  const deleteConfirm = useIdentityConfirm({
    methods,
    intro: text.confirmIdentityNeeded,
    getToken: tokenForThisUser,
    basePath,
    reverifyWithPasskey: passkeys.reverify,
    onConfirmed: () => deleteRetry.current(),
    onProvider: () => deleteProvider.current(),
  });
  const actionConfirm = useIdentityConfirm({
    methods,
    intro: text.confirmIdentityNeeded,
    getToken: tokenForThisUser,
    basePath,
    reverifyWithPasskey: passkeys.reverify,
    onConfirmed: () => actionRetry.current(),
    onProvider: () => actionProvider.current(),
  });

  if (user === null) return null;

  const reverifyLabel = labelOf(reverifyProvider(accounts, publicConfig) ?? providers[0]?.id ?? "");
  // One account per provider (ARC-0048): Connect is offered for each configured provider the user holds none at.
  const unheld = providers.filter((provider) => !(accounts ?? []).some((account) => account.provider === provider.id));
  const connectedAccount = linkedReturn ? latestLinked(accounts) : undefined;
  const actionAccount = action === null ? undefined : accounts?.find((account) => account.provider === action.provider);
  const actionTitle =
    action === null
      ? ""
      : action.kind === "link"
        ? formatMessage(text.connectConfirmTitle, { provider: labelOf(action.provider) })
        : formatMessage(text.unlinkConfirmTitle, { login: actionAccount?.login ?? "", provider: labelOf(action.provider) });

  const reverifyId = reverifyProvider(accounts, publicConfig);
  const providerChoice = reverifyId === null ? null : { label: labelOf(reverifyId), index: placeOf(reverifyId) };

  const resetChoices = (): void => {
    setChoosing(false);
    deleteConfirm.reset();
    actionConfirm.reset();
  };
  const choosingBusy = deleteConfirm.busy || actionConfirm.busy;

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

  // The reverification start for a pending action, with the action stored for this tab and a return marker carrying
  // only its nonce; null, with nothing left stored, when there is no provider to reverify with or the page's address is
  // not one the redirect rule accepts.
  const reverifyFor = (pending: ProfileAction): string | null => {
    const provider = reverifyProvider(latestAccounts.current, publicConfig);
    if (provider === null) return null;
    const { pathname, search } = window.location;
    const target = returnPathWith(pathname, search, rememberProfileAction(userId, pending), inMenu);
    const url = target === null ? null : reverifyUrl(publicConfig, provider, target);
    if (url === null) forgetPending(PROFILE_PENDING_KEY);
    return url;
  };

  // Only ever called from a click: on the confirm button of a first attempt, or on the control shown after a second 403.
  const startReverification = (): void => {
    const url = reverifyFor({ kind: "delete" });
    if (url === null) {
      setProblem("unavailable");
      return;
    }
    navigation.assign(url);
  };

  // A connect or disconnect: only ever started from a click on its confirm button, or on the control after a second 403.
  const startAccountReverification = (pending: AccountAction): void => {
    const url = reverifyFor(pending);
    if (url === null) {
      setActionProblem("unavailable");
      return;
    }
    navigation.assign(url);
  };

  const openAction = (next: AccountAction, opener: HTMLButtonElement): void => {
    actionOpenerRef.current = opener;
    setActionReturned(false);
    setActionProblem(null);
    resetChoices();
    setAction(next);
  };

  const closeAction = (): void => {
    if (choosingBusy) return;
    setAction(null);
    setActionProblem(null);
    resetChoices();
  };

  const confirmAction = async (): Promise<void> => {
    const pending = action;
    if (pending === null || actionBusyRef.current) return;
    if (!providers.some((provider) => provider.id === pending.provider)) {
      setActionProblem("unavailable");
      return;
    }
    let path: string;
    let json: string;
    if (pending.kind === "link") {
      const redirect = connectPath(window.location.pathname, window.location.search, pending.provider, inMenu);
      if (redirect === null) {
        setActionProblem("unavailable");
        return;
      }
      path = `${basePath}/${encodeURIComponent(pending.provider)}/link`;
      json = JSON.stringify({ redirect });
    } else {
      const account = latestAccounts.current?.find((entry) => entry.provider === pending.provider);
      if (account === undefined) {
        setActionProblem("unavailable");
        return;
      }
      path = `${basePath}/account/unlink`;
      json = JSON.stringify({ provider: account.provider, providerUserId: account.providerUserId });
    }
    actionBusyRef.current = true;
    setActionBusy(true);
    setActionProblem(null);
    let answer;
    try {
      answer = await authedRequest(tokenForThisUser, path, "POST", json);
    } catch {
      answer = null;
    }
    if (!mounted.current) return;
    if (answer !== null && answer.status === 200) {
      if (pending.kind === "link") {
        const address = authorizeAddress(answer.body);
        if (address !== null) {
          // The provider's page; the busy state stays until the browser leaves.
          navigation.assign(address);
          return;
        }
      } else {
        actionBusyRef.current = false;
        setActionBusy(false);
        setAction(null);
        setLinkedReturn(false);
        userResult.reload();
        // The unlink signed the user's other devices out (review 14 section 16.2).
        sessions.reload();
        return;
      }
    }
    actionBusyRef.current = false;
    setActionBusy(false);
    const code = answer !== null && isRecord(answer.body) ? answer.body.error : undefined;
    if (answer !== null && answer.status === 403 && code === "reverification_required") {
      if (confirmsInPlace(methods)) {
        actionConfirm.reset();
        setChoosing(true);
      } else if (actionReturned) setActionProblem("again");
      else startAccountReverification(pending);
      return;
    }
    setActionProblem("failed");
  };

  const openConfirm = (): void => {
    setProblem(null);
    resetChoices();
    setConfirmOpen(true);
  };

  const closeConfirm = (): void => {
    if (choosingBusy) return;
    setConfirmOpen(false);
    setProblem(null);
    resetChoices();
  };

  const confirmDelete = async (): Promise<void> => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setProblem(null);
    let answer;
    try {
      answer = await authedRequest(tokenForThisUser, `${basePath}/account/delete`, "POST");
    } catch {
      answer = null;
    }
    // The user changed or signed out while the request was in flight: nothing more is shown or started for it.
    if (!mounted.current) return;
    if (answer !== null && answer.status === 200) {
      // This tab navigates to afterSignOutUrl below: signingOut is set first, so the signed-out snapshot already carries
      // it and a framework's refresh component (Next.js's AuthRefresh) or RedirectToSignIn leaves that navigation alone.
      markSigningOut();
      // The cookies are gone, so this refresh is refused and the provider signs the tab out and tells the other tabs.
      await getToken({ force: true }).catch(() => null);
      navigation.assign(publicConfig.afterSignOutUrl);
      return;
    }
    deletingRef.current = false;
    setDeleting(false);
    const code = answer !== null && isRecord(answer.body) ? answer.body.error : undefined;
    if (answer !== null && answer.status === 403 && code === "reverification_required") {
      if (confirmsInPlace(methods)) {
        deleteConfirm.reset();
        setChoosing(true);
      } else if (returned) setProblem("again");
      else startReverification();
      return;
    }
    setProblem("failed");
  };

  // What the two dialogs' confirmations do once the person has confirmed: send the action again, or start the round trip.
  deleteRetry.current = () => {
    setChoosing(false);
    void confirmDelete();
  };
  deleteProvider.current = startReverification;
  actionRetry.current = () => {
    setChoosing(false);
    void confirmAction();
  };
  actionProvider.current = () => {
    if (action !== null) startAccountReverification(action);
  };

  const shared: SectionShared = {
    getToken: tokenForThisUser,
    basePath,
    methods,
    reverifyWithPasskey: passkeys.reverify,
    startProviderReverification: (pending) => {
      const url = reverifyFor(pending);
      if (url === null) return false;
      navigation.assign(url);
      return true;
    },
    providerLabel: methods.provider?.label ?? null,
    onChanged: () => {
      userResult.reload();
      sessions.reload();
    },
  };
  // The email account has its own section; Linked accounts lists the providers' accounts.
  const linked = accounts?.filter((account) => account.provider !== EMAIL_PROVIDER);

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

      {accounts !== undefined ? <NameSection name={user.name} appName={publicConfig.appName} getToken={tokenForThisUser} basePath={basePath} /> : null}
      {accounts !== undefined && emailRoutes ? (
        <EmailSection
          shared={shared}
          account={emailAccount}
          canRemove={accounts.length + passkeyCount > 1}
          passwordOn={emailAuth.password}
          returned={emailReturn}
          onReturnSeen={clearEmailReturn}
        />
      ) : null}
      {accounts !== undefined && emailAuth.password ? <PasswordSection shared={shared} account={emailAccount} returned={passwordReturn} onReturnSeen={clearPasswordReturn} /> : null}
      {accounts !== undefined && publicConfig.usernames && user.username !== undefined ? (
        <UsernameSection shared={shared} username={user.username} account={emailAccount} returned={usernameReturn} onReturnSeen={clearUsernameReturn} />
      ) : null}

      <div className={part("section")}>
        <h3 id={accountsId} className={part("sectionTitle")}>
          {text.accountsTitle}
        </h3>
        {linked !== undefined && accounts !== undefined ? (
          <ul className={part("list")} aria-labelledby={accountsId}>
            {linked.length === 0 ? (
              <li className={part("notice")} data-evo-quiet-row="">
                {text.noLinkedAccounts}
              </li>
            ) : null}
            {linked.map((account) => (
              <li key={`${account.provider}\n${account.login}`} className={part("accountRow")}>
                <ProviderTile index={placeOf(account.provider)} label={labelOf(account.provider)} />
                <div>
                  <span className={part("rowLabel")}>{labelOf(account.provider)}</span>
                  <span className={part("rowText")}>{account.login}</span>
                </div>
                <Moment className={part("meta")} at={account.linkedAt} text={text.accountLinked} />
                {accounts.length + passkeyCount > 1 ? (
                  <button
                    type="button"
                    className={part("revokeButton")}
                    aria-label={formatMessage(text.unlinkAccountLabel, { login: account.login, provider: labelOf(account.provider) })}
                    onClick={(event) => openAction({ kind: "unlink", provider: account.provider }, event.currentTarget)}
                  >
                    {text.unlinkAccount}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {connectedAccount !== undefined ? (
          <p role="status" className={part("notice")}>
            <Avatar name={connectedAccount.login} picture={null} />{" "}
            {formatMessage(text.accountConnected, { login: connectedAccount.login, provider: labelOf(connectedAccount.provider) })}
          </p>
        ) : null}
        {userResult.failed ? <LoadFailed part={part} text={text} onRetry={userResult.reload} /> : null}
        {accounts === undefined && !userResult.failed ? <p className={part("notice")}>{text.loading}</p> : null}
      </div>

      {accounts !== undefined && unheld.length > 0 ? (
        <div className={part("section")}>
          <h3 id={connectId} className={part("sectionTitle")}>
            {text.connectTitle}
          </h3>
          <ul className={part("list")} aria-labelledby={connectId}>
            {unheld.map((provider) => (
              <li key={provider.id} className={part("accountRow")}>
                <ProviderTile index={placeOf(provider.id)} label={provider.label} />
                <div>
                  <span className={part("rowLabel")}>{provider.label}</span>
                </div>
                <button
                  type="button"
                  className={part("revokeButton")}
                  aria-label={formatMessage(text.connectAccountLabel, { provider: provider.label })}
                  onClick={(event) => openAction({ kind: "link", provider: provider.id }, event.currentTarget)}
                >
                  {text.connectAccount}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {publicConfig.passkeys ? (
        <PasskeysSection
          passkeys={passkeys}
          supported={supported}
          accountCount={accounts?.length}
          provider={providerChoice}
          returned={passkeyReturn}
          onReturnSeen={clearPasskeyReturn}
          startProviderReverification={(pending) => {
            const url = reverifyFor(pending);
            if (url === null) return false;
            navigation.assign(url);
            return true;
          }}
          methods={methods}
          getToken={getToken}
          basePath={basePath}
          onRemoved={sessions.reload}
        />
      ) : null}

      {publicConfig.secondFactor?.enabled === true ? (
        <TwoStepSection
          secondFactor={user.secondFactor}
          required={publicConfig.secondFactor.required}
          hasPasskey={publicConfig.passkeys && passkeys.passkeys.length > 0}
          methods={methods}
          reverifyWithPasskey={passkeys.reverify}
          provider={methods.provider}
          getToken={tokenForThisUser}
          basePath={basePath}
          appName={publicConfig.appName}
          account={emailAccount?.login ?? user.name}
          returned={twoStepReturn}
          onReturnSeen={clearTwoStepReturn}
          startProviderReverification={(pending) => {
            const url = reverifyFor(pending);
            if (url === null) return false;
            navigation.assign(url);
            return true;
          }}
          onChanged={() => {
            userResult.reload();
            sessions.reload();
          }}
        />
      ) : null}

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
              {choosing ? deleteConfirm.footerStart : null}
              <button ref={cancelRef} type="button" className={part("cancelButton")} onClick={closeConfirm}>
                {text.cancel}
              </button>
              {choosing ? deleteConfirm.footerEnd : (
                <button type="button" className={part("confirmButton")} aria-disabled={deleting ? true : undefined} aria-busy={deleting ? true : undefined} onClick={() => void confirmDelete()}>
                  <Icon name="trash" />
                  {deleting ? text.deleting : text.deleteConfirm}
                </button>
              )}
            </>
          }
        >
          <p>{text.deleteConfirmBody}</p>
          {returned && problem === null && !choosing ? <p className={part("notice")}>{formatMessage(text.deleteReturned, { provider: reverifyLabel })}</p> : null}
          {choosing ? deleteConfirm.body : null}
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

      {action !== null ? (
        <Dialog
          role={action.kind === "unlink" ? "alertdialog" : "dialog"}
          icon={action.kind === "unlink" ? <Icon name="link" size={18} /> : undefined}
          title={actionTitle}
          onClose={closeAction}
          returnFocus={actionOpenerRef}
          initialFocus={actionCancelRef}
          footer={
            <>
              {choosing ? actionConfirm.footerStart : null}
              <button ref={actionCancelRef} type="button" className={part("cancelButton")} onClick={closeAction}>
                {text.cancel}
              </button>
              {choosing ? actionConfirm.footerEnd : (
                <button
                  type="button"
                  className={part("confirmButton")}
                  aria-disabled={actionBusy ? true : undefined}
                  aria-busy={actionBusy ? true : undefined}
                  onClick={() => void confirmAction()}
                >
                  {actionBusy ? (action.kind === "link" ? text.connecting : text.unlinking) : action.kind === "link" ? formatMessage(text.connectConfirm, { provider: labelOf(action.provider) }) : text.unlinkConfirm}
                </button>
              )}
            </>
          }
        >
          <p>{action.kind === "link" ? formatMessage(text.connectConfirmBody, { provider: labelOf(action.provider) }) : text.unlinkConfirmBody}</p>
          {action.kind === "link" ? null : <p>{text.otherDevicesSignedOut}</p>}
          {choosing ? actionConfirm.body : null}
          {actionReturned && actionProblem === null && !choosing ? (
            <p className={part("notice")}>
              {action.kind === "link"
                ? formatMessage(text.connectReturned, { provider: reverifyLabel, target: labelOf(action.provider) })
                : formatMessage(text.unlinkReturned, { provider: reverifyLabel, login: actionAccount?.login ?? "" })}
            </p>
          ) : null}
          {actionProblem === "failed" ? (
            <p role="alert" className={part("message")}>
              {action.kind === "link" ? text.connectFailed : text.unlinkFailed}
            </p>
          ) : null}
          {actionProblem === "unavailable" ? (
            <p role="alert" className={part("message")}>
              {text.accountActionUnavailable}
            </p>
          ) : null}
          {actionProblem === "again" ? (
            <p role="alert" className={part("message")}>
              {formatMessage(text.deleteReverifyAgain, { provider: reverifyLabel })}{" "}
              <button type="button" className={part("reverifyButton")} onClick={() => startAccountReverification(action)}>
                {formatMessage(text.reverifyStart, { provider: reverifyLabel })}
              </button>
            </p>
          ) : null}
        </Dialog>
      ) : null}
    </div>
  );
}
