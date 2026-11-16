// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0028 REQ-0067 REQ-0091 REQ-0098 REQ-0102 ARC-0019 ARC-0047 IMP-0062
// AdminPanel (REQ-0091, ARC-0047): the page an app mounts for the users it lists in admins.userIds. It renders inside
// AuthProvider and is a client of the admin routes under publicConfig's basePath: it decides nothing, the server
// refuses, and the panel only leaves out what would be refused. It never learns the admins list; it knows only the
// isAdmin flags the routes send.
//
// When the routes answer 404 to a read that names no user (the list or the site's events), the admin check failed: the
// panel then renders only the not-available state, with no data and no sign of what exists, and keeps it until the page
// loads again. Signed out, it renders the same state and sends nothing.
//
// Everything that holds per-user state lives in an inner component keyed by the signed-in user's id, so a change of
// user in the tab discards what the previous one saw. Admin data lives in component state only.

import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { ROOT_CLASS, AppearanceScopeContext, useAppearance, usePartClass, useVariablesRef } from "../appearance/index.js";
import { useIdentity } from "../components/identity.js";
import { readMarkers, removeMarkers } from "../components/reverify.js";
import { usePasskeys, useUser } from "../hooks/index.js";
import { passkeysSupported } from "../passkeys/webauthn.js";
import { LocalizationScopeContext, mergeStrings, useLocalization, useLocalizationOverride } from "../localization/index.js";
import { type Appearance, type Localization, useAuthContext } from "../provider/index.js";
import { adminApi } from "./api.js";
import { PanelContext, type PanelContextValue, type PanelSection } from "./context.js";
import { EventList } from "./events.js";
import { FIRST_ORGANIZATIONS, OrganizationView, OrganizationsView, type OrganizationsQuery, forgetOrganizationReturned, readOrganizationReturned } from "./organizations.js";
import { AdminIcon } from "./icons.js";
import { useAdminPartClass } from "./parts.js";
import { defaultAdminLocalization } from "./strings.js";
import { type PendingAction, type UserTab, UserView, forgetReturned, isPanelMarker, readReturned } from "./user.js";
import { FIRST_QUERY, PanelHeader, type UsersQuery, UsersView } from "./users.js";

export interface AdminPanelProps {
  /**
   * Classes and --evo-* variables for the panel, merged over AuthProvider's appearance. classNames takes the panel's
   * part names (adminPanel, toolbar, userRow, badge, button and the rest) beside the other components' part names.
   */
  readonly appearance?: Appearance;
  /** Text overrides for the panel, merged over AuthProvider's localization and the English defaults. */
  readonly localization?: Localization;
}

function mergeAppearance(outer: Appearance | undefined, own: Appearance | undefined): Appearance | undefined {
  if (own === undefined) return outer;
  return {
    classNames: { ...outer?.classNames, ...own.classNames },
    variables: { ...outer?.variables, ...own.variables },
  };
}

export function AdminPanel({ appearance, localization }: AdminPanelProps): ReactNode {
  const outerAppearance = useAppearance();
  const outerLocalization = useLocalizationOverride();
  const mergedAppearance = useMemo(() => mergeAppearance(outerAppearance, appearance), [outerAppearance, appearance]);
  const mergedLocalization = useMemo(() => (localization === undefined ? outerLocalization : { ...outerLocalization, ...localization }), [outerLocalization, localization]);
  return (
    <AppearanceScopeContext.Provider value={mergedAppearance}>
      <LocalizationScopeContext.Provider value={mergedLocalization}>
        <PanelRoot />
      </LocalizationScopeContext.Provider>
    </AppearanceScopeContext.Provider>
  );
}

function NotAvailable(): ReactNode {
  const part = useAdminPartClass();
  const text = useAdminText();
  const titleId = useId();
  return (
    <section className={part("surface")} data-evo-not-available="" aria-labelledby={titleId}>
      <div className={part("emptyState")}>
        <span data-evo-halo="" aria-hidden="true">
          <AdminIcon name="lock" size={20} />
        </span>
        <h3 id={titleId}>{text.notAvailableTitle}</h3>
        <p>{text.notAvailableBody}</p>
      </div>
    </section>
  );
}

function useAdminText(): ReturnType<typeof mergeStrings<keyof typeof defaultAdminLocalization>> {
  const override = useLocalizationOverride();
  return useMemo(() => mergeStrings(defaultAdminLocalization, override), [override]);
}

const noSubscription = (): (() => void) => () => undefined;

/**
 * False on the server and in the hydrating render, true after: the body reads the address bar in its first render, so
 * it renders in the browser only, and the server's markup and the hydrating render agree.
 */
function useInBrowser(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

function PanelRoot(): ReactNode {
  const { userId, mayReturn } = useIdentity();
  const inBrowser = useInBrowser();
  const { isLoaded } = useAuthContext();
  const part = useAdminPartClass();
  const rootRef = useVariablesRef();
  return (
    <div ref={rootRef} className={`${ROOT_CLASS} ${part("adminPanel")}`}>
      {userId !== null ? inBrowser ? <PanelBody key={userId} me={userId} mayReturn={mayReturn} /> : null : isLoaded ? <NotAvailable /> : null}
    </div>
  );
}

type View =
  | { readonly kind: "users" }
  | { readonly kind: "organizations" }
  | { readonly kind: "events" }
  | { readonly kind: "user"; readonly userId: string; readonly tab: UserTab }
  | { readonly kind: "organization"; readonly organizationId: string };

function PanelBody({ me, mayReturn }: { readonly me: string; readonly mayReturn: boolean }): ReactNode {
  const { getToken, publicConfig } = useAuthContext();
  const part = useAdminPartClass();
  const basePart = usePartClass();
  const base = useLocalization();
  const text = useAdminText();
  const myself = useUser().user;
  const myAccounts = myself?.accounts;
  // A leftover factor restricts nothing while two-step sign-in is off (review 16 section 17 point 13).
  const mySecondFactor = publicConfig.secondFactor?.enabled === true && myself?.secondFactor?.authenticator === true;
  // The signed-in admin's own passkeys: a confirmation offers one when there is one this browser can use.
  const myPasskeys = usePasskeys();
  const [supported, setSupported] = useState(false);
  useEffect(() => setSupported(passkeysSupported()), []);
  const passkeyConfirm = useMemo(
    () => ({ offered: publicConfig.passkeys && supported && myPasskeys.passkeys.length > 0, reverify: myPasskeys.reverify, secondFactor: mySecondFactor }),
    [publicConfig.passkeys, supported, myPasskeys.passkeys.length, myPasskeys.reverify, mySecondFactor],
  );
  // Back from reverification: the panel's marker carries only a nonce. It opens that user's confirmation only when the
  // nonce matches the pending action this tab stored before it left, unexpired and this admin's, and only for the first
  // identity this panel knew; any other marker is a plain visit. It is read before the first render, so no list loads
  // first, and the stored entry and the marker are both removed once the page is mounted, matched or not.
  const [marker] = useState<string | null>(() => {
    const markers = readMarkers(window.location.search);
    return markers.profile === null && isPanelMarker(markers.reverified) ? markers.reverified : null;
  });
  const [returned] = useState<PendingAction | null>(() => (marker !== null && mayReturn ? readReturned(marker, me) : null));
  // The same for an organisation's delete, whose marker is admin-org-{nonce}.
  const [returnedOrganization] = useState<string | null>(() => (marker !== null && mayReturn && publicConfig.organizations.enabled ? readOrganizationReturned(marker, me) : null));
  const [available, setAvailable] = useState(true);
  const [view, setView] = useState<View>(
    returned !== null ? { kind: "user", userId: returned.userId, tab: "overview" } : returnedOrganization !== null ? { kind: "organization", organizationId: returnedOrganization } : { kind: "users" },
  );
  const [query, setQuery] = useState<UsersQuery>(FIRST_QUERY);
  const [organizationsQuery, setOrganizationsQuery] = useState<OrganizationsQuery>(FIRST_ORGANIZATIONS);
  const [pending, setPending] = useState<PendingAction | null>(returned);
  const [pendingOrganization, setPendingOrganization] = useState<string | null>(returnedOrganization);
  const [toast, setToast] = useState<{ readonly id: number; readonly message: string } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // The token is read inside each request and dropped when it ends; this only binds getToken and the base path.
  const api = useMemo(() => adminApi(getToken, publicConfig.basePath), [getToken, publicConfig.basePath]);

  useEffect(() => {
    if (marker === null) return;
    forgetReturned();
    forgetOrganizationReturned();
    removeMarkers();
  }, [marker]);

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const notify = useCallback((message: string) => {
    clearTimeout(toastTimer.current);
    setToast((current) => ({ id: (current?.id ?? 0) + 1, message }));
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);
  const lost = useCallback(() => setAvailable(false), []);
  const openUser = useCallback((userId: string) => setView({ kind: "user", userId, tab: "overview" }), []);
  const backToUsers = useCallback(() => setView({ kind: "users" }), []);
  const openOrganization = useCallback((organizationId: string) => setView({ kind: "organization", organizationId }), []);
  const backToOrganizations = useCallback(() => setView({ kind: "organizations" }), []);
  const onSection = useCallback((section: PanelSection) => setView({ kind: section }), []);
  const onPendingSeen = useCallback(() => setPending(null), []);
  const onPendingOrganizationSeen = useCallback(() => setPendingOrganization(null), []);

  const value = useMemo<PanelContextValue>(
    () => ({ api, text, base, part, basePart, me, config: publicConfig, notify, lost, openUser, backToUsers, openOrganization, backToOrganizations }),
    [api, text, base, part, basePart, me, publicConfig, notify, lost, openUser, backToUsers, openOrganization, backToOrganizations],
  );

  if (!available) {
    return (
      <PanelContext.Provider value={value}>
        <NotAvailable />
      </PanelContext.Provider>
    );
  }

  return (
    <PanelContext.Provider value={value}>
      {view.kind === "users" ? <UsersView query={query} onQuery={setQuery} onSection={onSection} /> : null}
      {view.kind === "organizations" ? <OrganizationsView query={organizationsQuery} onQuery={setOrganizationsQuery} onSection={onSection} /> : null}
      {view.kind === "organization" ? (
        <OrganizationView
          key={view.organizationId}
          organizationId={view.organizationId}
          onSection={onSection}
          pending={pendingOrganization}
          onPendingSeen={onPendingOrganizationSeen}
          myAccounts={myAccounts}
          passkeyConfirm={passkeyConfirm}
        />
      ) : null}
      {view.kind === "events" ? (
        <>
          <PanelHeader section="events" onSection={onSection} />
          <section className={part("surface")} data-evo-clip="" aria-label={text.adminEventsSection}>
            <EventList userId={null} />
          </section>
        </>
      ) : null}
      {view.kind === "user" ? (
        <UserView
          key={view.userId}
          userId={view.userId}
          tab={view.tab}
          onTab={(tab) => setView({ kind: "user", userId: view.userId, tab })}
          onSection={onSection}
          pending={pending}
          onPendingSeen={onPendingSeen}
          myAccounts={myAccounts}
          passkeyConfirm={passkeyConfirm}
        />
      ) : null}
      <div role="status" data-evo-toast-region="">
        {toast !== null ? (
          <div key={toast.id} className={part("toast")}>
            <AdminIcon name="checkCircle" />
            {toast.message}
          </div>
        ) : null}
      </div>
    </PanelContext.Provider>
  );
}
