// SPDX-License-Identifier: MIT
// OrganizationProfile (ARC-0090, REQ-0154): one organisation's page, with tabs for its members, its invitations and its
// settings. What the person may do comes from GET /organizations/detail: the role's permissions as the server lists them
// now, never guessed from the role's name. Each tab and action is shown only when those permissions allow it; a person
// whose role allows nothing but reading sees the members read-only and can leave. Every action is decided again by the
// route; a refusal `forbidden` means a permission changed while the page was open, so the page loads what the person
// may do again and says so.
//
// Deleting is the one action that needs a recent confirmation of identity. It goes through the confirm-identity path
// the profile uses: a passkey in place when the person has one this browser can use, otherwise the provider's round
// trip, with the pending delete carried by pending.ts; the delete itself always waits for another click.
//
// organizationId names the organisation; left out, it is the active one. Renders nothing while organisations are off
// and when signed out.

import { type ReactNode, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";

import { ROOT_CLASS, usePartClass, useVariablesRef } from "../../appearance/index.js";
import { navigation } from "../../controls/navigate.js";
import { usePasskeys, useUser } from "../../hooks/index.js";
import type { GetToken } from "../../hooks/request.js";
import { useLocalization } from "../../localization/index.js";
import { formatMessage } from "../../localization/index.js";
import {
  type InvitationList,
  type OrganizationDetailData,
  type OrganizationFailure,
  type OrganizationMemberData,
  deleteOrganization,
  getOrganizationDetail,
  listAllMembers,
  listInvitations,
} from "../../organizations/api.js";
import { passkeysSupported } from "../../passkeys/webauthn.js";
import { useAuthContext } from "../../provider/index.js";
import { useOrganizationChanges } from "../../provider/organizationChanges.js";
import { IdentityChoices } from "../confirmIdentity.js";
import { Dialog } from "../dialog.js";
import { Icon } from "../icons.js";
import { useIdentity } from "../identity.js";
import { useIdentityConfirm } from "../identityConfirm.js";
import { readMarkers, removeMarkers, reverifyProvider, reverifyUrl } from "../reverify.js";
import { Moment } from "../time.js";
import { OrganizationProfileHostContext } from "./host.js";
import { InvitationsTab } from "./invitations.js";
import { MembersTab } from "./members.js";
import { ORGANIZATION_HOST, forgetOrganizationReturn, isOrganizationMarker, organizationReturnPath, readOrganizationReturn, rememberOrganizationDelete } from "./pending.js";
import { type ProfileScope, ProfileScopeContext } from "./scope.js";
import { SettingsTab } from "./settings.js";
import { BlankMark, OrgMark, memberCount, refusalText, useToast } from "./shared.js";

export interface OrganizationProfileProps {
  /** The organisation to show; the active organisation when left out. */
  readonly organizationId?: string;
}

export function OrganizationProfile({ organizationId }: OrganizationProfileProps): ReactNode {
  const { publicConfig, organization } = useAuthContext();
  const { userId, mayReturn } = useIdentity();
  const part = usePartClass();
  const text = useLocalization();
  const variablesRef = useVariablesRef();
  // Leaving or deleting the active organisation makes none active, which unmounts its page; what ended is kept here
  // so the page says so instead of only "choose an organisation". The next organisation's page clears it.
  const [lastEnded, setLastEnded] = useState<EndedFor | null>(null);
  if (userId === null || !publicConfig.organizations.enabled) return null;
  const id = organizationId ?? organization?.id ?? null;
  if (id === null) {
    if (lastEnded !== null && lastEnded.me === userId) return <EndedPage ended={lastEnded.ended} />;
    return (
      <section ref={variablesRef} className={`${ROOT_CLASS} ${part("orgProfile")}`} data-evo-state="none">
        <p className={part("notice")}>{text.orgNoneActive}</p>
      </section>
    );
  }
  return <ProfileBody key={`${userId}\n${id}`} me={userId} organizationId={id} mayReturn={mayReturn} onEnded={setLastEnded} />;
}

type Tab = "members" | "invitations" | "settings";
type Ended = { readonly kind: "left" | "deleted"; readonly name: string } | { readonly kind: "unavailable" };
interface EndedFor {
  readonly me: string;
  readonly ended: Ended;
}

function EndedPage({ ended, toast }: { readonly ended: Ended; readonly toast?: ReactNode }): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const variablesRef = useVariablesRef();
  const title = ended.kind === "unavailable" ? text.orgUnavailableTitle : formatMessage(ended.kind === "left" ? text.orgLeft : text.orgDeleted, { name: ended.name });
  return (
    <section ref={variablesRef} className={`${ROOT_CLASS} ${part("orgProfile")}`} data-evo-state="ended">
      <div data-evo-ended="">
        <BlankMark icon="building" size={48} />
        <h3>{title}</h3>
        {ended.kind === "unavailable" ? <p>{text.orgUnavailableBody}</p> : null}
      </div>
      {toast}
    </section>
  );
}

interface ProfileBodyProps {
  readonly me: string;
  readonly organizationId: string;
  readonly mayReturn: boolean;
  /** What ended this page (left or deleted), for OrganizationProfile to keep once none is active; null when shown. */
  readonly onEnded: (ended: EndedFor | null) => void;
}

function ProfileBody({ me, organizationId, mayReturn, onEnded }: ProfileBodyProps): ReactNode {
  const { getToken, publicConfig, organization: active, setActiveOrganization } = useAuthContext();
  const host = useContext(OrganizationProfileHostContext);
  const changes = useOrganizationChanges();
  const inDialog = host !== null;
  const part = usePartClass();
  const text = useLocalization();
  const variablesRef = useVariablesRef();
  const nameId = useId();
  const mounted = useRef(true);
  const { toast, notify } = useToast();
  const [detail, setDetail] = useState<OrganizationDetailData | null>(null);
  const [members, setMembers] = useState<readonly OrganizationMemberData[] | null>(null);
  const [invitations, setInvitations] = useState<InvitationList | null>(null);
  const [failed, setFailed] = useState(false);
  const [ended, setEnded] = useState<Ended | null>(null);
  const [tab, setTab] = useState<Tab>("members");
  const [detailVersion, setDetailVersion] = useState(0);
  const [membersVersion, setMembersVersion] = useState(0);
  const [invitationsVersion, setInvitationsVersion] = useState(0);
  // Set by a matching return from confirming identity for a delete: the Settings tab opens with the confirmation.
  const [resumeDelete, setResumeDelete] = useState(false);
  const returnChecked = useRef(false);
  const { basePath } = publicConfig;

  // This page is shown: an earlier organisation's "deleted" or "left" is no longer what the page says.
  useEffect(() => {
    onEnded(null);
  }, [onEnded]);

  // Back from the provider: when the marker matches the stored entry for this organisation, open Settings and its delete
  // confirmation; the entry and the markers go either way. Read here, where the page mounts, not in the Settings tab,
  // which is not on screen yet. On a page of its own only without evo_profile, in the switcher's dialog only with it.
  useEffect(() => {
    if (!mayReturn || returnChecked.current) return;
    returnChecked.current = true;
    if (inDialog && host?.returned !== true) return;
    const markers = readMarkers(window.location.search);
    if (markers.profile !== (inDialog ? ORGANIZATION_HOST : null) || !isOrganizationMarker(markers.reverified)) return;
    const back = readOrganizationReturn(markers.reverified, me);
    forgetOrganizationReturn();
    removeMarkers();
    if (back === organizationId) {
      setResumeDelete(true);
      setTab("settings");
    }
  }, [mayReturn, inDialog, host, me, organizationId]);

  // Someone else changed this user's role here: the refreshed token names the new role, so what the person may do is
  // loaded again. Only a change of the claim's role does that; an ordinary token refresh asks nothing.
  const claimRole = active?.id === organizationId ? active.role : null;
  const seenRole = useRef(claimRole);
  useEffect(() => {
    const before = seenRole.current;
    seenRole.current = claimRole;
    if (before === null || claimRole === null || before === claimRole) return;
    setDetailVersion((current) => current + 1);
    setMembersVersion((current) => current + 1);
  }, [claimRole]);

  // A token is used only while this person's page is still mounted.
  const call = useCallback<GetToken>(
    async (options) => {
      const token = await getToken(options);
      return mounted.current ? token : null;
    },
    [getToken],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    void getOrganizationDetail(call, basePath, organizationId).then((result) => {
      if (!live) return;
      if (result.ok) {
        setDetail(result.value);
        setFailed(false);
      } else if (result.error === "not_found") setEnded({ kind: "unavailable" });
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [call, basePath, organizationId, detailVersion]);

  const permissions = detail?.permissions;
  const can = useMemo(
    () => ({
      read: permissions?.includes("org:memberships:read") === true,
      manageMembers: permissions?.includes("org:memberships:manage") === true,
      invite: permissions?.includes("org:invitations:manage") === true,
      edit: permissions?.includes("org:profile:manage") === true,
      remove: permissions?.includes("org:profile:delete") === true,
    }),
    [permissions],
  );

  useEffect(() => {
    if (!can.read) return;
    let live = true;
    void listAllMembers(call, basePath, organizationId).then((result) => {
      if (live && result.ok) setMembers(result.value);
    });
    return () => {
      live = false;
    };
  }, [can.read, call, basePath, organizationId, membersVersion]);

  useEffect(() => {
    if (!can.invite) return;
    let live = true;
    void listInvitations(call, basePath, organizationId).then((result) => {
      if (live && result.ok) setInvitations(result.value);
    });
    return () => {
      live = false;
    };
  }, [can.invite, call, basePath, organizationId, invitationsVersion]);

  // A refusal's sentence. forbidden: a permission changed while the page was open, so what the person may do is loaded
  // again; not_found: they are no longer a member, so the page says the organisation is not available.
  const refusal = useCallback(
    (error: OrganizationFailure, fallback: string, slug?: string): string => {
      if (error === "forbidden") {
        setDetailVersion((current) => current + 1);
        setMembersVersion((current) => current + 1);
      }
      if (error === "not_found") setEnded({ kind: "unavailable" });
      return refusalText(text, error, fallback, slug);
    },
    [text],
  );

  const leaveActive = useCallback(async () => {
    if (active?.id === organizationId) await setActiveOrganization(null);
  }, [active, organizationId, setActiveOrganization]);

  const scope = useMemo<ProfileScope | null>(
    () =>
      detail === null
        ? null
        : {
            organizationId,
            me,
            detail,
            members,
            invitations,
            can,
            call,
            basePath,
            config: publicConfig,
            text,
            part,
            notify,
            refusal,
            reloadDetail: () => setDetailVersion((current) => current + 1),
            reloadMembers: () => setMembersVersion((current) => current + 1),
            reloadInvitations: () => setInvitationsVersion((current) => current + 1),
            // Renamed, deleted or left: every organisation list on the page (the switcher's) loads again.
            changed: (organization) => {
              setDetail((current) => (current === null ? current : { ...current, organization }));
              changes.changed();
            },
            ended: (kind) => {
              const what = { kind, name: detail.organization.name };
              setEnded(what);
              onEnded({ me, ended: what });
              changes.changed();
              void leaveActive();
            },
          },
    [detail, organizationId, me, members, invitations, can, call, basePath, publicConfig, text, part, notify, refusal, leaveActive, onEnded, changes],
  );

  const resumed = useCallback(() => setResumeDelete(false), []);

  // A tab the person may no longer see falls back to Members.
  const tabs: Tab[] = ["members", ...(can.invite ? (["invitations"] as const) : []), ...(can.edit || can.remove ? (["settings"] as const) : [])];
  const shownTab: Tab = tabs.includes(tab) ? tab : "members";

  if (ended !== null) return <EndedPage ended={ended} toast={toast} />;

  if (scope === null) {
    return (
      <section ref={variablesRef} className={`${ROOT_CLASS} ${part("orgProfile")}`} aria-busy={failed ? undefined : true}>
        {failed ? (
          <p className={part("notice")}>
            {text.loadFailed}{" "}
            <button type="button" className={part("retryButton")} onClick={() => setDetailVersion((current) => current + 1)}>
              {text.retry}
            </button>
          </p>
        ) : (
          <p className={part("notice")}>{text.loading}</p>
        )}
      </section>
    );
  }

  const { organization } = scope.detail;
  const counts: Record<Tab, number | null> = { members: organization.memberCount, invitations: invitations?.invitations.length ?? null, settings: null };
  const icons = { members: "users", invitations: "ticket", settings: "sliders" } as const;
  const labels: Record<Tab, string> = { members: text.orgMembersTab, invitations: text.orgInvitationsTab, settings: text.orgSettingsTab };

  return (
    <ProfileScopeContext.Provider value={scope}>
      <section ref={variablesRef} className={`${ROOT_CLASS} ${part("orgProfile")}`} aria-labelledby={nameId}>
        <div className={part("orgHeader")}>
          <OrgMark name={organization.name} imageUrl={organization.imageUrl} size={48} />
          <div>
            <p id={nameId} className={part("profileName")}>
              {organization.name}
            </p>
            <div data-evo-meta="">
              <span className={part("profileId")}>
                <span data-evo-label="">{text.orgSlugLabel}</span>
                <span>{organization.slug}</span>
              </span>
              <span>
                <Icon name="users" />
                {memberCount(text, organization.memberCount)}
              </span>
              <span>
                <Icon name="calendar" />
                <Moment at={organization.createdAt} text={text.orgCreatedOn} />
              </span>
            </div>
          </div>
        </div>
        {tabs.length > 1 ? (
          <div className={part("orgTabs")} role="tablist" aria-label={organization.name}>
            {tabs.map((key) => (
              <button key={key} type="button" role="tab" className={part("orgTab")} aria-selected={shownTab === key} onClick={() => setTab(key)}>
                <Icon name={icons[key]} />
                {labels[key]}
                {counts[key] === null ? null : <span data-evo-count="">{counts[key]}</span>}
              </button>
            ))}
          </div>
        ) : null}
        <div data-evo-tab-body="" role={tabs.length > 1 ? "tabpanel" : undefined}>
          {shownTab === "members" ? <MembersTab heading={tabs.length === 1} /> : null}
          {shownTab === "invitations" ? <InvitationsTab /> : null}
          {shownTab === "settings" ? (
            <SettingsTab>{can.remove ? <DeleteZone inDialog={inDialog} resume={resumeDelete} onResumed={resumed} onDeleted={() => scope.ended("deleted")} /> : null}</SettingsTab>
          ) : null}
        </div>
        {toast}
      </section>
    </ProfileScopeContext.Provider>
  );
}

type DeleteProblem = "failed" | "again" | "unavailable" | { readonly sentence: string };

interface DeleteZoneProps {
  readonly inDialog: boolean;
  /** True after a matching return from confirming identity: the confirmation opens at once, saying so. */
  readonly resume: boolean;
  /** Called once the resumed confirmation has opened, so it does not open again when the tab is shown again. */
  readonly onResumed: () => void;
  readonly onDeleted: () => void;
}

/** The danger zone and its confirmation, with the confirm-identity path. */
function DeleteZone({ inDialog, resume, onResumed, onDeleted }: DeleteZoneProps): ReactNode {
  const scope = useContext(ProfileScopeContext) as ProfileScope;
  const { organizationId, me, detail, call, basePath, config, text, part, notify, refusal } = scope;
  const { organization } = detail;
  const { getToken } = useAuthContext();
  const user = useUser().user;
  const accounts = user?.accounts;
  const passkeys = usePasskeys();
  const [supported, setSupported] = useState(false);
  const [open, setOpen] = useState(resume);
  const [returned, setReturned] = useState(resume);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [problem, setProblem] = useState<DeleteProblem | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [passkeyFailed, setPasskeyFailed] = useState(false);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    setSupported(passkeysSupported());
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (resume) onResumed();
  }, [resume, onResumed]);

  const passkeyOffered = config.passkeys && supported && passkeys.passkeys.length > 0;
  const providerId = reverifyProvider(accounts, config);
  const providerLabel = config.providers.find((provider) => provider.id === providerId)?.label ?? config.providers[0]?.label ?? "";
  const providerChoice = providerId === null ? null : { label: providerLabel, index: config.providers.findIndex((provider) => provider.id === providerId) };
  // A person with an authenticator confirms in place with it, a backup code or a passkey, never the provider, which the
  // server refuses for them (review 16 section 8), as in UserProfile.
  // A leftover factor restricts nothing while two-step sign-in is off (section 17 point 13).
  const twoStep = config.secondFactor?.enabled === true && user?.secondFactor?.authenticator === true;
  const retry = useRef<() => void>(() => undefined);
  const codeConfirm = useIdentityConfirm({
    methods: { passkey: passkeyOffered, password: null, provider: null, code: null, secondFactor: true },
    intro: text.confirmIdentityNeeded,
    getToken,
    basePath,
    reverifyWithPasskey: passkeys.reverify,
    onConfirmed: () => retry.current(),
    onProvider: () => undefined,
  });

  const startReverification = (): void => {
    const provider = reverifyProvider(accounts, config);
    const target = provider === null ? null : organizationReturnPath(window.location.pathname, window.location.search, rememberOrganizationDelete(me, organizationId), inDialog);
    const url = provider === null || target === null ? null : reverifyUrl(config, provider, target);
    if (url === null) {
      forgetOrganizationReturn();
      setProblem("unavailable");
      return;
    }
    navigation.assign(url);
  };

  const confirm = async (): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setProblem(null);
    const result = await deleteOrganization(call, basePath, organizationId);
    if (!mounted.current) return;
    busyRef.current = false;
    setBusy(false);
    if (result.ok) {
      setOpen(false);
      notify(formatMessage(text.orgDeleted, { name: organization.name }));
      onDeleted();
      return;
    }
    if (result.error === "reverification_required") {
      if (twoStep) {
        codeConfirm.reset();
        setChoosing(true);
      } else if (passkeyOffered) setChoosing(true);
      else if (returned) setProblem("again");
      else startReverification();
      return;
    }
    setProblem(result.error === "refused" ? "failed" : { sentence: refusal(result.error, text.orgDeleteFailed) });
  };

  const withPasskey = async (): Promise<void> => {
    if (waiting) return;
    setWaiting(true);
    setPasskeyFailed(false);
    const result = await passkeys.reverify();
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
    if (waiting || busy || codeConfirm.busy) return;
    setOpen(false);
    setProblem(null);
    setChoosing(false);
    setPasskeyFailed(false);
  };

  return (
    <div className={part("dangerZone")}>
      <p className={part("notice")}>
        <b>{text.orgDeleteTitle}</b>
        {formatMessage(text.orgDeleteBody, { name: organization.name })}
      </p>
      <button
        ref={openerRef}
        type="button"
        className={part("deleteButton")}
        onClick={() => {
          setProblem(null);
          setReturned(false);
          setChoosing(false);
          setOpen(true);
        }}
      >
        <Icon name="trash" size={14} />
        {text.orgDelete}
      </button>
      {open ? (
        <Dialog
          title={formatMessage(text.orgDeleteConfirmTitle, { name: organization.name })}
          role="alertdialog"
          icon={<Icon name="trash" />}
          onClose={close}
          returnFocus={openerRef}
          initialFocus={cancelRef}
          footer={
            choosing && !twoStep ? undefined : (
              <>
                <button ref={cancelRef} type="button" className={part("cancelButton")} onClick={close}>
                  {text.cancel}
                </button>
                {choosing ? codeConfirm.footerStart : null}
                {choosing ? codeConfirm.footerEnd : null}
                {choosing ? null : (
                  <button type="button" className={part("confirmButton")} aria-disabled={busy ? true : undefined} aria-busy={busy ? true : undefined} onClick={() => void confirm()}>
                    <Icon name={busy ? "spinner" : "trash"} size={14} />
                    {busy ? text.orgDeleting : text.orgDelete}
                  </button>
                )}
              </>
            )
          }
        >
          <p>{text.orgDeleteConfirmBody}</p>
          <div data-evo-subject="">
            <OrgMark name={organization.name} imageUrl={organization.imageUrl} size={32} />
            <div>
              <b>{organization.name}</b>
              <span>
                {organization.slug}, {memberCount(text, organization.memberCount)}
              </span>
            </div>
          </div>
          {returned && problem === null && !choosing ? (
            <p className={part("notice")}>{formatMessage(text.orgDeleteReturned, { provider: providerLabel, name: organization.name })}</p>
          ) : null}
          {choosing && twoStep ? codeConfirm.body : null}
          {choosing && !twoStep ? (
            <IdentityChoices intro={text.confirmIdentityNeeded} provider={providerChoice} waiting={waiting} failed={passkeyFailed} onPasskey={() => void withPasskey()} onProvider={() => !waiting && startReverification()} />
          ) : null}
          {problem === "failed" ? (
            <p role="alert" className={part("message")}>
              {text.orgDeleteFailed}
            </p>
          ) : null}
          {problem === "unavailable" ? (
            <p role="alert" className={part("message")}>
              {text.accountActionUnavailable}
            </p>
          ) : null}
          {problem !== null && typeof problem === "object" ? (
            <p role="alert" className={part("message")}>
              {problem.sentence}
            </p>
          ) : null}
          {problem === "again" ? (
            <p role="alert" className={part("message")}>
              {formatMessage(text.deleteReverifyAgain, { provider: providerLabel })}{" "}
              <button type="button" className={part("reverifyButton")} onClick={startReverification}>
                {formatMessage(text.reverifyStart, { provider: providerLabel })}
              </button>
            </p>
          ) : null}
        </Dialog>
      ) : null}
    </div>
  );
}
