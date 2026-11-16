// SPDX-License-Identifier: MIT
// The admin's organisations (ARC-0086, REQ-0148): a page of organisations with next and previous, and one
// organisation's page with its members, its open invitations, its details and its public metadata. The admin acts on
// any organisation whatever their own role in it: adds a user by id with a role, changes a role, removes a member,
// creates an invitation (its link shown once) and revokes one, and deletes the organisation. The server keeps the rule
// that an organisation always has someone who can manage its members, and the page says so in a plain sentence when a
// change is refused for it.
//
// Deleting needs a recent confirmation of identity, as banning a user does: on 403 reverification_required the panel
// stores the admin's id, the organisation's id and a nonce in this tab's sessionStorage under its own key, and goes to
// the provider with a redirect whose evo_reverified marker carries only that nonce (admin-org-{nonce}). Back on the
// page, a matching entry opens this organisation's delete confirmation, which sends nothing until it is clicked again.

import { type FormEvent, type KeyboardEvent, type ReactNode, type RefObject, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { Avatar, avatarHue } from "../components/avatar.js";
import { IdentityChoices } from "../components/confirmIdentity.js";
import { Dialog } from "../components/dialog.js";
import { useIdentityConfirm } from "../components/identityConfirm.js";
import { Banner, Field, OrgMark, RoleBadge, memberCount, roleLabel } from "../components/organizations/shared.js";
import { forgetPending, readStoredPending, returnPathWith, reverifyProvider, reverifyUrl, storePending } from "../components/reverify.js";
import { navigation } from "../controls/navigate.js";
import { looksLikeAddress } from "../email/address.js";
import type { UserAccount } from "../hooks/index.js";
import { formatMessage } from "../localization/index.js";
import { useAuthContext } from "../provider/index.js";
import type { AdminCreatedInvitation, AdminInvitation, AdminMember, AdminOrganizationDetail, OrganizationsPage, Outcome, Refusal } from "./api.js";
import { Badge, Button, EmptyState, IdChip, JsonView, Skeleton } from "./bits.js";
import { type PanelSection, labelOf, placeOf, usePanel } from "./context.js";
import { day, dayTime, isoOf } from "./format.js";
import { AdminIcon } from "./icons.js";
import type { PasskeyConfirm } from "./user.js";
import { PanelHeader } from "./users.js";

// ---- the pending delete -----------------------------------------------------------------------------------------------

/** The sessionStorage key of the admin's pending organisation delete. */
export const ORGANIZATION_PENDING_KEY = "evo-auth:admin-organization-pending";

const ORGANIZATION_MARKER = /^admin-org-([A-Za-z0-9_-]{22})$/;
const ID = /^[\x21-\x7e]{1,64}$/;

/** Stores the pending delete for this tab and returns the evo_reverified value for the way back. */
export function rememberOrganizationPending(me: string, organizationId: string): string {
  return `admin-org-${storePending(ORGANIZATION_PENDING_KEY, { me, organizationId })}`;
}

/** The organisation a return marker stands for, when it matches the stored entry exactly and is `me`'s; otherwise null. */
export function readOrganizationReturned(value: string, me: string): string | null {
  const nonce = ORGANIZATION_MARKER.exec(value)?.[1];
  if (nonce === undefined) return null;
  const entry = readStoredPending(ORGANIZATION_PENDING_KEY, nonce);
  if (entry === null) return null;
  const { me: owner, organizationId } = entry;
  if (typeof owner !== "string" || owner !== me || typeof organizationId !== "string" || !ID.test(organizationId)) return null;
  return organizationId;
}

export function forgetOrganizationReturned(): void {
  forgetPending(ORGANIZATION_PENDING_KEY);
}

// ---- shared -----------------------------------------------------------------------------------------------------------

type FailReason = "rate-limited" | "unavailable" | "failed";
const reasonOf = (kind: string): FailReason => (kind === "rate-limited" || kind === "unavailable" ? kind : "failed");

const DAY = 86_400;
const EXPIRIES = [1, 7, 14, 30] as const;

/** The sentence for an answer that was not a success: a refusal's own, or the plain one for its kind. */
function useProblemText(): (outcome: Outcome<unknown> | Refusal) => string {
  const { text } = usePanel();
  return (outcome) => {
    if (outcome.kind === "refused") {
      if (outcome.reason === "last_manager") return text.organizationLastManager;
      if (outcome.reason === "not_member") return text.organizationNotMember;
      if (outcome.reason === "unknown_role") return text.organizationUnknownRole;
      if (outcome.reason === "already_member") return text.addMemberAlready;
      return text.actionFailed;
    }
    const reason = reasonOf(outcome.kind);
    return reason === "rate-limited" ? text.rateLimited : reason === "unavailable" ? text.serverUnavailable : text.actionFailed;
  };
}

// ---- the list ---------------------------------------------------------------------------------------------------------

/** The list's place, kept by the panel so it survives opening an organisation and coming back. */
export interface OrganizationsQuery {
  /** The cursor of each page shown so far: [null] on the first page; the last entry is the current page's. */
  readonly cursors: readonly (string | null)[];
}

export const FIRST_ORGANIZATIONS: OrganizationsQuery = Object.freeze({ cursors: Object.freeze([null]) });

type ListLoad = { readonly state: "loading" } | { readonly state: "done"; readonly page: OrganizationsPage } | { readonly state: "failed"; readonly reason: FailReason };

function ListHead(): ReactNode {
  const { text } = usePanel();
  return (
    <>
      <colgroup>
        <col data-evo-col="organization" />
        <col data-evo-col="members" />
        <col data-evo-col="organization-created" />
        <col data-evo-col="open" />
      </colgroup>
      <thead>
        <tr>
          <th scope="col">{text.columnOrganization}</th>
          <th scope="col">{text.columnMembers}</th>
          <th scope="col">{text.columnCreated}</th>
          <th scope="col">
            <span data-evo-visually-hidden="">{text.columnOpen}</span>
          </th>
        </tr>
      </thead>
    </>
  );
}

const SKELETON_ROWS = [0, 1, 2, 3, 4, 5];

export function OrganizationsView({ query, onQuery, onSection }: { readonly query: OrganizationsQuery; readonly onQuery: (next: OrganizationsQuery) => void; readonly onSection: (section: PanelSection) => void }): ReactNode {
  const { api, part, text, base, lost, openOrganization } = usePanel();
  const [load, setLoad] = useState<ListLoad>({ state: "loading" });
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const cursor = query.cursors[query.cursors.length - 1] ?? null;

  useEffect(() => {
    let live = true;
    setBusy(true);
    void api.organizations(cursor).then((outcome) => {
      if (!live) return;
      setBusy(false);
      if (outcome.kind === "ok") setLoad({ state: "done", page: outcome.value });
      else if (outcome.kind === "not-found" || outcome.kind === "signed-out") lost();
      else setLoad({ state: "failed", reason: reasonOf(outcome.kind) });
    });
    return () => {
      live = false;
    };
  }, [api, lost, cursor, attempt]);

  const onRowKey = (event: KeyboardEvent<HTMLTableRowElement>, id: string): void => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openOrganization(id);
    }
  };

  let body: ReactNode;
  if (load.state === "loading") {
    body = (
      <>
        <table className={part("table")}>
          <ListHead />
          <tbody>
            {SKELETON_ROWS.map((row) => (
              <tr key={row} data-evo-loading="">
                <td>
                  <div className={part("person")}>
                    <Skeleton shape="avatar" />
                    <div data-evo-skeleton-lines="">
                      <Skeleton shape={`name-${row % 3}`} />
                      <Skeleton shape={`login-${row % 3}`} />
                    </div>
                  </div>
                </td>
                <td>
                  <Skeleton shape="status" />
                </td>
                <td>
                  <Skeleton shape="date" />
                </td>
                <td />
              </tr>
            ))}
          </tbody>
        </table>
        <div className={part("footer")}>
          <span role="status" data-evo-visually-hidden="">
            {text.loadingOrganizations}
          </span>
          <Skeleton shape="footer" />
        </div>
      </>
    );
  } else if (load.state === "failed") {
    body = (
      <EmptyState icon="alertCircle" danger title={text.failedOrganizationsTitle} role="alert">
        <p>{load.reason === "rate-limited" ? text.rateLimited : load.reason === "unavailable" ? text.serverUnavailable : text.failedBodyPlain}</p>
        <Button variant="secondary" icon="retry" onClick={() => setAttempt((n) => n + 1)}>
          {base.retry}
        </Button>
      </EmptyState>
    );
  } else {
    const { organizations, nextCursor } = load.page;
    body = (
      <>
        {organizations.length > 0 ? (
          <table className={part("table")}>
            <ListHead />
            <tbody>
              {organizations.map((organization) => (
                <tr
                  key={organization.id}
                  className={part("orgListRow")}
                  tabIndex={0}
                  aria-label={formatMessage(text.openOrganization, { name: organization.name })}
                  onClick={() => openOrganization(organization.id)}
                  onKeyDown={(event) => onRowKey(event, organization.id)}
                >
                  <td>
                    <div className={part("person")}>
                      <OrgMark name={organization.name} imageUrl={organization.imageUrl} size={32} />
                      <div>
                        <div className={part("personName")}>
                          <span data-evo-name="">{organization.name}</span>
                        </div>
                        <div className={part("personLogin")} data-evo-mono="">
                          {organization.slug}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td data-evo-numeric="">{organization.memberCount}</td>
                  <td data-evo-cell="muted" data-evo-numeric="">
                    <time dateTime={isoOf(organization.createdAt)}>{day(organization.createdAt)}</time>
                  </td>
                  <td>
                    <span data-evo-chevron="">
                      <AdminIcon name="chevronRight" />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <EmptyState icon="building" title={text.organizationsEmptyTitle}>
            <p>{text.organizationsEmptyBody}</p>
          </EmptyState>
        )}
        <div className={part("footer")}>
          <AdminIcon name="clock" size={14} />
          <span>{text.organizationsFooter}</span>
          <span data-evo-grow="" />
          <Button variant="secondary" small icon="chevronLeft" disabled={query.cursors.length <= 1} onClick={() => onQuery({ cursors: query.cursors.slice(0, -1) })}>
            {text.previousPage}
          </Button>
          <Button variant="secondary" small trailing="chevronRight" disabled={nextCursor === null} onClick={() => nextCursor !== null && onQuery({ cursors: [...query.cursors, nextCursor] })}>
            {text.nextPage}
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      <PanelHeader section="organizations" onSection={onSection} />
      <section className={part("surface")} data-evo-clip="" aria-label={text.adminOrganizationsSection} aria-busy={busy ? true : undefined}>
        {body}
      </section>
    </>
  );
}

// ---- one organisation: the role menu ----------------------------------------------------------------------------------

function RoleMenu({
  member,
  open,
  busy,
  onOpen,
  onPick,
}: {
  readonly member: AdminMember;
  readonly open: boolean;
  readonly busy: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly onPick: (role: string) => void;
}): ReactNode {
  const { part, base, config } = usePanel();
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLUListElement | null>(null);
  const roles = config.organizations.roles.some((role) => role.key === member.role) ? config.organizations.roles : [...config.organizations.roles, { key: member.role, label: member.role }];
  const items = (): HTMLButtonElement[] => [...(menuRef.current?.querySelectorAll<HTMLButtonElement>("button[role=menuitemradio]") ?? [])];

  useLayoutEffect(() => {
    if (!open) return;
    const list = items();
    (list.find((item) => item.getAttribute("aria-checked") === "true") ?? list[0])?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event): void => {
      if (event.target instanceof Node && rootRef.current !== null && !rootRef.current.contains(event.target)) onOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open, onOpen]);

  const onMenuKey = (event: KeyboardEvent<HTMLUListElement>): void => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onOpen(false);
      buttonRef.current?.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? (at + 1) % list.length : (at - 1 + list.length) % list.length;
      list[next]?.focus();
    } else if (event.key === "Tab") onOpen(false);
  };

  const label = roleLabel(config, member.role);
  return (
    <span ref={rootRef} data-evo-role-cell="">
      <button
        ref={buttonRef}
        type="button"
        className={part("roleMenuButton")}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={formatMessage(base.orgRoleOf, { name: member.displayName, role: label })}
        aria-disabled={busy ? true : undefined}
        onClick={() => !busy && onOpen(!open)}
      >
        {label}
        <AdminIcon name="chevronDown" size={14} />
      </button>
      {open ? (
        <ul ref={menuRef} className={part("scopeMenu")} role="menu" aria-label={base.orgRoleMenu} onKeyDown={onMenuKey}>
          <li role="none" className={part("scopeMenuLabel")}>
            {base.orgRoleMenu}
          </li>
          {roles.map((role) => (
            <li key={role.key} role="none">
              <button
                type="button"
                role="menuitemradio"
                aria-checked={role.key === member.role}
                tabIndex={-1}
                className={part("scopeMenuItem")}
                onClick={() => {
                  onOpen(false);
                  buttonRef.current?.focus();
                  onPick(role.key);
                }}
              >
                {role.label}
                {role.key === member.role ? <AdminIcon name="check" /> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </span>
  );
}

// ---- one organisation: the dialogs ------------------------------------------------------------------------------------

/** The member's or the invitation's subject line inside a confirmation. */
function Subject({ name, picture, sub }: { readonly name: string; readonly picture: string | null; readonly sub: string }): ReactNode {
  const { part } = usePanel();
  return (
    <div className={part("dialogUser")}>
      <Avatar name={name} picture={picture} />
      <div>
        <span data-evo-name="">{name}</span>
        <span data-evo-mono="">{sub}</span>
      </div>
    </div>
  );
}

function AddMemberDialog({ detail, returnFocus, onClose, onDone }: { readonly detail: AdminOrganizationDetail; readonly returnFocus: RefObject<HTMLElement | null>; readonly onClose: () => void; readonly onDone: () => void }): ReactNode {
  const { api, part, basePart, text, base, config, lost } = usePanel();
  const problemOf = useProblemText();
  const formId = useId();
  const userIdId = useId();
  const roleId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const roles = config.organizations.roles;
  const [userId, setUserId] = useState("");
  const [role, setRole] = useState(roles.find((entry) => entry.key === "member")?.key ?? roles[roles.length - 1]?.key ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ready = ID.test(userId.trim()) && role !== "" && !busy;

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setProblem(null);
    const outcome = await api.member("add", detail.organization.id, userId.trim(), role);
    setBusy(false);
    if (outcome.kind === "ok") onDone();
    else if (outcome.kind === "signed-out") lost();
    else if (outcome.kind === "not-found") setProblem(text.addMemberNotFound);
    else setProblem(problemOf(outcome));
  };

  return (
    <Dialog
      title={formatMessage(text.addMemberTitle, { name: detail.organization.name })}
      icon={
        <span data-evo-tone="accent">
          <AdminIcon name="userPlus" size={18} />
        </span>
      }
      onClose={() => !busy && onClose()}
      returnFocus={returnFocus}
      initialFocus={inputRef}
      compact
      footer={
        <>
          <button type="button" className={basePart("cancelButton")} onClick={() => !busy && onClose()}>
            {base.cancel}
          </button>
          <Button variant="primary" type="submit" form={formId} aria-disabled={ready ? undefined : true} aria-busy={busy ? true : undefined}>
            {busy ? text.addingMember : text.addMemberConfirm}
          </Button>
        </>
      }
    >
      <form id={formId} data-evo-form="" noValidate onSubmit={(event) => void submit(event)}>
        <p>{text.addMemberBody}</p>
        <div data-evo-row="">
          <Field part={basePart} id={userIdId} label={text.userIdField} help={text.userIdHelp}>
            <input
              ref={inputRef}
              id={userIdId}
              className={basePart("input")}
              data-evo-mono=""
              value={userId}
              spellCheck={false}
              autoComplete="off"
              disabled={busy}
              aria-describedby={`${userIdId}-help`}
              onChange={(event) => setUserId(event.target.value)}
            />
          </Field>
          <Field part={basePart} id={roleId} label={text.roleField}>
            <span data-evo-select="">
              <select id={roleId} className={basePart("input")} value={role} disabled={busy} onChange={(event) => setRole(event.target.value)}>
                {roles.map((entry) => (
                  <option key={entry.key} value={entry.key}>
                    {entry.label}
                  </option>
                ))}
              </select>
              <AdminIcon name="chevronDown" />
            </span>
          </Field>
        </div>
        {problem !== null ? (
          <p role="alert" className={part("adminMessage")}>
            {problem}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

function RemoveMemberDialog({
  detail,
  member,
  returnFocus,
  onClose,
  onDone,
}: {
  readonly detail: AdminOrganizationDetail;
  readonly member: AdminMember;
  readonly returnFocus: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactNode {
  const { api, part, basePart, text, base, config, lost } = usePanel();
  const problemOf = useProblemText();
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const organization = detail.organization.name;

  const confirm = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const outcome = await api.member("remove", detail.organization.id, member.userId);
    setBusy(false);
    if (outcome.kind === "ok") onDone();
    else if (outcome.kind === "signed-out") lost();
    else setProblem(problemOf(outcome));
  };

  return (
    <Dialog
      role="alertdialog"
      icon={
        <span data-evo-tone="danger">
          <AdminIcon name="trash" size={18} />
        </span>
      }
      title={formatMessage(text.removeMemberTitle, { name: member.displayName, organization })}
      onClose={() => !busy && onClose()}
      returnFocus={returnFocus}
      initialFocus={cancelRef}
      footer={
        <>
          <button ref={cancelRef} type="button" className={basePart("cancelButton")} onClick={() => !busy && onClose()}>
            {base.cancel}
          </button>
          <button type="button" className={basePart("confirmButton")} aria-disabled={busy ? true : undefined} aria-busy={busy ? true : undefined} onClick={() => void confirm()}>
            <AdminIcon name="trash" />
            {busy ? base.orgRemoving : text.removeMemberConfirm}
          </button>
        </>
      }
    >
      <p>{formatMessage(text.removeMemberBody, { organization })}</p>
      <Subject name={member.displayName} picture={member.avatarUrl} sub={roleLabel(config, member.role)} />
      {problem !== null ? (
        <p role="alert" className={part("adminMessage")}>
          {problem}
        </p>
      ) : null}
    </Dialog>
  );
}

function InviteDialog({
  detail,
  returnFocus,
  onClose,
  onMade,
}: {
  readonly detail: AdminOrganizationDetail;
  readonly returnFocus: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly onMade: (made: AdminCreatedInvitation, sentTo: string | null) => void;
}): ReactNode {
  const { api, part, basePart, base, config, lost } = usePanel();
  const problemOf = useProblemText();
  const formId = useId();
  const roleId = useId();
  const expiryId = useId();
  const toId = useId();
  const toRef = useRef<HTMLInputElement | null>(null);
  const [to, setTo] = useState("");
  const [toError, setToError] = useState(false);
  const roleRef = useRef<HTMLSelectElement | null>(null);
  const roles = config.organizations.roles;
  const [role, setRole] = useState(roles.find((entry) => entry.key === "member")?.key ?? roles[roles.length - 1]?.key ?? "");
  const [days, setDays] = useState<number>(7);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (busy || role === "") return;
    // The address is for delivery only, offered while the server can send email (REQ-0162).
    const address = config.emailDelivery ? to.trim() : "";
    if (address !== "" && !looksLikeAddress(address)) {
      setToError(true);
      toRef.current?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    const outcome = await api.createInvitation(detail.organization.id, role, days * DAY, address === "" ? undefined : address);
    setBusy(false);
    if (outcome.kind === "ok") onMade(outcome.value, address === "" ? null : address);
    else if (outcome.kind === "signed-out") lost();
    else setProblem(problemOf(outcome));
  };

  return (
    <Dialog
      title={base.orgInviteTitle}
      onClose={() => !busy && onClose()}
      returnFocus={returnFocus}
      initialFocus={roleRef}
      narrow
      footer={
        <>
          <Button variant="secondary" aria-disabled={busy ? true : undefined} onClick={() => !busy && onClose()}>
            {base.cancel}
          </Button>
          <Button variant="primary" type="submit" form={formId} icon="link" aria-disabled={busy ? true : undefined} aria-busy={busy ? true : undefined}>
            {busy ? base.orgInviting : base.orgInviteSubmit}
          </Button>
        </>
      }
    >
      <form id={formId} data-evo-form="" noValidate onSubmit={(event) => void submit(event)}>
        <p data-evo-lede="">{formatMessage(config.emailDelivery ? base.orgInviteLedeEmail : base.orgInviteLede, { name: detail.organization.name })}</p>
        <div data-evo-row="">
          <Field part={basePart} id={roleId} label={base.orgInviteRole}>
            <span data-evo-select="">
              <select ref={roleRef} id={roleId} className={basePart("input")} value={role} disabled={busy} onChange={(event) => setRole(event.target.value)}>
                {roles.map((entry) => (
                  <option key={entry.key} value={entry.key}>
                    {entry.label}
                  </option>
                ))}
              </select>
              <AdminIcon name="chevronDown" />
            </span>
          </Field>
          <Field part={basePart} id={expiryId} label={base.orgInviteExpiry}>
            <span data-evo-select="">
              <select id={expiryId} className={basePart("input")} value={days} disabled={busy} aria-describedby={`${expiryId}-note`} onChange={(event) => setDays(Number(event.target.value))}>
                {EXPIRIES.map((count) => (
                  <option key={count} value={count}>
                    {count === 1 ? base.orgExpiryOneDay : formatMessage(base.orgExpiryDays, { count: String(count) })}
                  </option>
                ))}
              </select>
              <AdminIcon name="chevronDown" />
            </span>
          </Field>
        </div>
        <p className={basePart("fieldHelp")} id={`${expiryId}-note`}>
          <time dateTime={isoOf(now + days * DAY * 1000)}>{formatMessage(base.orgInviteExpiryHelp, { date: dayTime(now + days * DAY * 1000) })}</time>
        </p>
        {config.emailDelivery ? (
          <Field part={basePart} id={toId} label={base.orgInviteTo} optional={base.orgInviteToOptional} help={base.orgInviteToHelp} error={toError ? base.orgInviteToInvalid : null}>
            <input
              ref={toRef}
              id={toId}
              className={basePart("input")}
              type="email"
              autoComplete="off"
              spellCheck={false}
              placeholder={base.emailPlaceholder}
              value={to}
              disabled={busy}
              aria-invalid={toError ? true : undefined}
              aria-describedby={`${toId}-help`}
              onChange={(event) => {
                setTo(event.target.value);
                if (toError) setToError(false);
              }}
            />
          </Field>
        ) : null}
        {problem !== null ? (
          <p role="alert" className={part("adminMessage")}>
            {problem}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

/** The new invitation's link, shown this once with a copy control; it is kept in this dialog's state only. */
function LinkDialog({
  made,
  sentTo,
  returnFocus,
  onDone,
}: {
  readonly made: AdminCreatedInvitation;
  /** The address the server was asked to send the link to, or null when none was given. */
  readonly sentTo: string | null;
  readonly returnFocus: RefObject<HTMLElement | null>;
  readonly onDone: () => void;
}): ReactNode {
  const { basePart, base, config } = usePanel();
  const linkId = useId();
  const copyRef = useRef<HTMLButtonElement | null>(null);
  const [copied, setCopied] = useState(false);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(made.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Dialog
      title={base.orgLinkTitle}
      onClose={onDone}
      returnFocus={returnFocus}
      initialFocus={copyRef}
      narrow
      footer={
        <Button variant={copied ? "primary" : "secondary"} onClick={onDone}>
          {base.orgDone}
        </Button>
      }
    >
      <div data-evo-form="">
        {sentTo === null ? (
          <Banner tone="warning" title={base.orgLinkWarnTitle}>
            {base.orgLinkWarnBody}
          </Banner>
        ) : (
          <Banner tone="success" title={formatMessage(base.orgLinkSentTitle, { address: sentTo })}>
            <span data-evo-banner-body="">{base.orgLinkSentBody}</span>
          </Banner>
        )}
        <div className={basePart("field")}>
          <span className={basePart("fieldLabel")} id={`${linkId}-label`}>
            {base.orgLinkField}
          </span>
          <div className={basePart("linkBox")}>
            <output id={linkId} aria-labelledby={`${linkId}-label`}>
              {made.url}
            </output>
            <button ref={copyRef} type="button" className={basePart("button")} data-evo-kind="secondary" data-evo-size="sm" data-evo-done={copied ? "" : undefined} onClick={() => void copy()}>
              <AdminIcon name={copied ? "check" : "copy"} size={14} />
              {copied ? base.orgCopied : base.orgCopyLink}
            </button>
          </div>
        </div>
        <dl data-evo-facts="">
          <dt>{base.orgJoinsAs}</dt>
          <dd>{roleLabel(config, made.invitation.role)}</dd>
          <dt>{base.orgWorks}</dt>
          <dd>{base.orgWorksOnce}</dd>
          <dt>{base.orgExpires}</dt>
          <dd>
            <time dateTime={isoOf(made.invitation.expiresAt)}>{formatMessage(base.orgExpiresAt, { date: dayTime(made.invitation.expiresAt) })}</time>
          </dd>
          {sentTo === null ? null : (
            <>
              <dt>{base.orgSentTo}</dt>
              <dd>{sentTo}</dd>
            </>
          )}
        </dl>
      </div>
    </Dialog>
  );
}

function RevokeDialog({
  detail,
  invitation,
  by,
  returnFocus,
  onClose,
  onDone,
}: {
  readonly detail: AdminOrganizationDetail;
  readonly invitation: AdminInvitation;
  readonly by: string;
  readonly returnFocus: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactNode {
  const { api, part, basePart, text, base, config, lost } = usePanel();
  const problemOf = useProblemText();
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const confirm = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const outcome = await api.revokeInvitation(detail.organization.id, invitation.id);
    setBusy(false);
    if (outcome.kind === "ok" || outcome.kind === "not-found") onDone();
    else if (outcome.kind === "signed-out") lost();
    else setProblem(problemOf(outcome));
  };

  return (
    <Dialog
      role="alertdialog"
      icon={
        <span data-evo-tone="danger">
          <AdminIcon name="xCircle" size={18} />
        </span>
      }
      title={base.orgRevokeTitle}
      onClose={() => !busy && onClose()}
      returnFocus={returnFocus}
      initialFocus={cancelRef}
      footer={
        <>
          <button ref={cancelRef} type="button" className={basePart("cancelButton")} onClick={() => !busy && onClose()}>
            {base.cancel}
          </button>
          <button type="button" className={basePart("confirmButton")} aria-disabled={busy ? true : undefined} aria-busy={busy ? true : undefined} onClick={() => void confirm()}>
            {busy ? base.orgRevoking : base.orgRevokeConfirm}
          </button>
        </>
      }
    >
      <p>{base.orgRevokeBody}</p>
      <div className={part("dialogUser")}>
        <span data-evo-device="" aria-hidden="true">
          <AdminIcon name="ticket" />
        </span>
        <div>
          <span data-evo-name="">
            {base.orgJoinsAs} {roleLabel(config, invitation.role)}
          </span>
          <span data-evo-sub="">{formatMessage(text.invitationMadeBy, { name: by, date: dayTime(invitation.createdAt) })}</span>
        </div>
      </div>
      {problem !== null ? (
        <p role="alert" className={part("adminMessage")}>
          {problem}
        </p>
      ) : null}
    </Dialog>
  );
}

type DeleteProblem = FailReason | "again" | "no-reverify";

function DeleteDialog({
  detail,
  returned,
  myAccounts,
  passkeyConfirm,
  returnFocus,
  onClose,
  onDone,
}: {
  readonly detail: AdminOrganizationDetail;
  readonly returned: boolean;
  readonly myAccounts: readonly UserAccount[] | undefined;
  readonly passkeyConfirm: PasskeyConfirm;
  readonly returnFocus: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactNode {
  const { api, part, basePart, text, base, config, me, lost, backToOrganizations } = usePanel();
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const mounted = useRef(true);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const [problem, setProblem] = useState<DeleteProblem | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [passkeyFailed, setPasskeyFailed] = useState(false);
  const { organization } = detail;
  const providerId = reverifyProvider(myAccounts, config);
  const provider = labelOf(config, providerId ?? config.providers[0]?.id ?? "");
  const providerChoice = providerId === null ? null : { label: labelOf(config, providerId), index: placeOf(config, providerId) };
  // An admin with an authenticator confirms in place with it, a backup code or a passkey, never the provider, which the
  // server refuses for them (review 16 section 8), as on the user's page.
  const { getToken } = useAuthContext();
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
    const back = id === null ? null : returnPathWith(pathname, search, rememberOrganizationPending(me, organization.id), false);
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
    const outcome = await api.deleteOrganization(organization.id);
    if (!mounted.current) return;
    sendingRef.current = false;
    setSending(false);
    if (outcome.kind === "ok") onDone();
    else if (outcome.kind === "reverify") {
      if (twoStep) {
        codeConfirm.reset();
        setChoosing(true);
      } else if (passkeyConfirm.offered) setChoosing(true);
      else if (returned) setProblem("again");
      else startReverification();
    } else if (outcome.kind === "signed-out") lost();
    else if (outcome.kind === "not-found") backToOrganizations();
    else setProblem(reasonOf(outcome.kind));
  };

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
    if (!waiting && !sending && !codeConfirm.busy) onClose();
  };

  return (
    <Dialog
      role="alertdialog"
      icon={
        <span data-evo-tone="danger">
          <AdminIcon name="trash" size={18} />
        </span>
      }
      title={formatMessage(base.orgDeleteConfirmTitle, { name: organization.name })}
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
            <button type="button" className={basePart("confirmButton")} aria-disabled={sending ? true : undefined} aria-busy={sending ? true : undefined} onClick={() => void confirm()}>
              <AdminIcon name="trash" />
              {sending ? base.orgDeleting : base.orgDelete}
            </button>
          )}
        </>
      }
    >
      <p>{text.deleteOrganizationBody}</p>
      <div className={part("dialogUser")}>
        <OrgMark name={organization.name} imageUrl={organization.imageUrl} size={32} />
        <div>
          <span data-evo-name="">{organization.name}</span>
          <span data-evo-mono="">{organization.id}</span>
        </div>
      </div>
      <p className={part("consequence")} data-evo-tone="danger">
        <AdminIcon name="alert" size={14} />
        {text.deleteUserFinal}
      </p>
      {choosing && twoStep ? codeConfirm.body : null}
      {choosing && !twoStep ? (
        <IdentityChoices intro={base.confirmIdentityNeeded} provider={providerChoice} waiting={waiting} failed={passkeyFailed} onPasskey={() => void confirmWithPasskey()} onProvider={() => !waiting && startReverification()} />
      ) : null}
      {returned && problem === null && !choosing ? (
        <div className={part("banner")} data-evo-tone="info" role="status">
          <AdminIcon name="shieldCheck" />
          <div>{formatMessage(base.orgDeleteReturned, { provider, name: organization.name })}</div>
        </div>
      ) : null}
      {problem === "failed" || problem === "rate-limited" || problem === "unavailable" ? (
        <p role="alert" className={part("adminMessage")}>
          {problem === "rate-limited" ? text.rateLimited : problem === "unavailable" ? text.serverUnavailable : text.actionFailed}
        </p>
      ) : null}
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

// ---- one organisation: the page ---------------------------------------------------------------------------------------

type PageLoad = { readonly state: "loading" } | { readonly state: "done"; readonly detail: AdminOrganizationDetail } | { readonly state: "failed"; readonly reason: FailReason };

type Open =
  | { readonly kind: "add" }
  | { readonly kind: "remove"; readonly member: AdminMember }
  | { readonly kind: "invite" }
  | { readonly kind: "link"; readonly made: AdminCreatedInvitation; readonly sentTo: string | null }
  | { readonly kind: "revoke"; readonly invitation: AdminInvitation }
  | { readonly kind: "delete"; readonly returned: boolean };

interface OrganizationViewProps {
  readonly organizationId: string;
  readonly onSection: (section: PanelSection) => void;
  /** The organisation whose delete confirmation should open once it is loaded: the admin came back from reverification. */
  readonly pending: string | null;
  readonly onPendingSeen: () => void;
  readonly myAccounts: readonly UserAccount[] | undefined;
  readonly passkeyConfirm: PasskeyConfirm;
}

export function OrganizationView({ organizationId, onSection, pending, onPendingSeen, myAccounts, passkeyConfirm }: OrganizationViewProps): ReactNode {
  const { api, part, text, base, me, config, notify, lost, backToOrganizations, openUser } = usePanel();
  const problemOf = useProblemText();
  const [load, setLoad] = useState<PageLoad>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<Open | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const deleteRef = useRef<HTMLButtonElement | null>(null);
  const ids = { members: useId(), invitations: useId(), details: useId(), metadata: useId() };

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let live = true;
    void api.organization(organizationId).then((outcome) => {
      if (!live) return;
      if (outcome.kind === "ok") setLoad({ state: "done", detail: outcome.value });
      else if (outcome.kind === "signed-out") lost();
      else if (outcome.kind === "not-found") backToOrganizations();
      else setLoad({ state: "failed", reason: reasonOf(outcome.kind) });
    });
    return () => {
      live = false;
    };
  }, [api, organizationId, attempt, lost, backToOrganizations]);

  const detail = load.state === "done" ? load.detail : null;

  // Back from reverification: once the organisation is loaded, its delete confirmation opens; nothing is sent until the
  // admin clicks confirm in it.
  useEffect(() => {
    if (pending === null || detail === null) return;
    onPendingSeen();
    if (pending === detail.organization.id) setOpen({ kind: "delete", returned: true });
  }, [pending, detail, onPendingSeen]);

  const crumbs = (name: string | null): ReactNode => (
    <nav className={part("breadcrumb")} aria-label={text.breadcrumb}>
      <button type="button" onClick={backToOrganizations}>
        <AdminIcon name="chevronLeft" size={14} />
        {text.backToOrganizations}
      </button>
      {name === null ? null : (
        <>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{name}</span>
        </>
      )}
    </nav>
  );

  if (detail === null) {
    return (
      <>
        <PanelHeader section="organizations" onSection={onSection} />
        {crumbs(null)}
        <section className={part("surface")}>
          {load.state === "failed" ? (
            <EmptyState icon="alertCircle" danger title={text.failedTitle} role="alert">
              <p>{load.reason === "rate-limited" ? text.rateLimited : load.reason === "unavailable" ? text.serverUnavailable : text.failedBodyPlain}</p>
              <Button variant="secondary" icon="retry" onClick={reload}>
                {base.retry}
              </Button>
            </EmptyState>
          ) : (
            <div className={part("emptyState")} role="status">
              <p>{base.loading}</p>
            </div>
          )}
        </section>
      </>
    );
  }

  const { organization, members, invitations } = detail;
  const nameOf = (userId: string): string | null => members.find((entry) => entry.userId === userId)?.displayName ?? null;
  const creator = nameOf(organization.createdBy);
  const metadataEmpty = Object.keys(organization.publicMetadata).length === 0;

  const opener = (element: HTMLElement, next: Open): void => {
    openerRef.current = element;
    setProblem(null);
    setOpen(next);
  };

  const changeRole = async (member: AdminMember, role: string): Promise<void> => {
    if (role === member.role || changing) return;
    setChanging(true);
    setProblem(null);
    const outcome = await api.member("role", organization.id, member.userId, role);
    setChanging(false);
    if (outcome.kind === "ok") {
      notify(formatMessage(text.toastRoleChanged, { name: member.displayName, role: roleLabel(config, role) }));
      reload();
    } else if (outcome.kind === "signed-out") lost();
    else if (outcome.kind === "not-found") reload();
    else {
      setProblem(problemOf(outcome));
      if (outcome.kind === "refused" && outcome.reason === "not_member") reload();
    }
  };

  return (
    <>
      <PanelHeader section="organizations" onSection={onSection} />
      {crumbs(organization.name)}
      <section className={part("userHeader")} data-evo-hue={avatarHue(organization.name)} data-evo-organization="" aria-label={organization.name}>
        <span data-evo-band="" aria-hidden="true" />
        <div data-evo-top="">
          <OrgMark name={organization.name} imageUrl={organization.imageUrl} size={48} />
          <div data-evo-identity="">
            <div className={part("userName")}>
              <h2>{organization.name}</h2>
            </div>
            <div className={part("userMeta")}>
              <span data-evo-mono="">
                <AdminIcon name="hash" size={14} />
                {organization.slug}
              </span>
              <span>
                <AdminIcon name="users" size={14} />
                {memberCount(base, organization.memberCount)}
              </span>
              <span data-evo-numeric="">
                <AdminIcon name="calendar" size={14} />
                <time dateTime={isoOf(organization.createdAt)}>
                  {creator === null ? formatMessage(base.orgCreatedOn, { date: day(organization.createdAt) }) : formatMessage(text.organizationCreatedBy, { date: day(organization.createdAt), name: creator })}
                </time>
              </span>
            </div>
            <div data-evo-chips="">
              <IdChip id={organization.id} label={text.organizationIdLabel} copyLabel={text.copyOrganizationId} />
            </div>
          </div>
          <div className={part("userActions")}>
            <Button variant="danger-soft" icon="trash" buttonRef={deleteRef} onClick={() => setOpen({ kind: "delete", returned: false })}>
              {text.actionDeleteOrganization}
            </Button>
          </div>
        </div>
      </section>
      <div data-evo-grid="">
        <div data-evo-stack="">
          <section className={part("adminCard")} aria-labelledby={ids.members}>
            <div className={part("cardHeader")}>
              <h3 id={ids.members} className={part("cardTitle")}>
                <AdminIcon name="users" />
                {text.membersTitle}
              </h3>
              <span data-evo-sub="" data-evo-numeric="">
                {members.length}
              </span>
              <div data-evo-end="">
                <Button variant="secondary" small icon="userPlus" onClick={(event) => opener(event.currentTarget, { kind: "add" })}>
                  {text.addMember}
                </Button>
              </div>
            </div>
            {problem !== null ? (
              <p role="alert" className={part("adminMessage")} data-evo-card-pad="">
                {problem}
              </p>
            ) : null}
            <div className={part("orgMemberRow")} data-evo-head="">
              <span />
              <span>{text.columnMember}</span>
              <span>{text.columnJoined}</span>
              <span>{text.columnRole}</span>
              <span />
            </div>
            <ul data-evo-org-members="">
              {members.map((member) => (
                <li key={member.userId} className={part("orgMemberRow")}>
                  <Avatar name={member.displayName} picture={member.avatarUrl} />
                  <div data-evo-who="">
                    <button type="button" data-evo-text-link="" onClick={() => openUser(member.userId)}>
                      {member.displayName}
                    </button>
                    {member.userId === me ? (
                      <Badge tone="accent" small>
                        {text.badgeYou}
                      </Badge>
                    ) : null}
                  </div>
                  <time dateTime={isoOf(member.createdAt)} data-evo-cell="muted" data-evo-numeric="">
                    {formatMessage(text.joined, { date: day(member.createdAt) })}
                  </time>
                  <RoleMenu member={member} open={menu === member.userId} busy={changing} onOpen={(next) => setMenu(next ? member.userId : null)} onPick={(role) => void changeRole(member, role)} />
                  <button
                    type="button"
                    data-evo-icon-button=""
                    aria-label={formatMessage(base.orgRemoveLabel, { name: member.displayName })}
                    title={base.orgRemove}
                    onClick={(event) => opener(event.currentTarget, { kind: "remove", member })}
                  >
                    <AdminIcon name="trash" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section className={part("adminCard")} aria-labelledby={ids.invitations}>
            <div className={part("cardHeader")}>
              <h3 id={ids.invitations} className={part("cardTitle")}>
                <AdminIcon name="ticket" />
                {text.invitationsTitle}
              </h3>
              <span data-evo-sub="" data-evo-numeric="">
                {invitations.length}
              </span>
              <div data-evo-end="">
                <Button variant="secondary" small icon="plus" onClick={(event) => opener(event.currentTarget, { kind: "invite" })}>
                  {base.orgCreateInvitation}
                </Button>
              </div>
            </div>
            {invitations.length > 0 ? (
              <ul data-evo-org-invitations="">
                {invitations.map((invitation) => {
                  const by = nameOf(invitation.invitedBy) ?? base.orgFormerMember;
                  const role = roleLabel(config, invitation.role);
                  return (
                    <li key={invitation.id} className={part("orgInvitationRow")}>
                      <span data-evo-device="" aria-hidden="true">
                        <AdminIcon name="ticket" />
                      </span>
                      <div>
                        <div data-evo-joins="">
                          <b>{base.orgJoinsAs}</b>
                          <RoleBadge label={role} />
                        </div>
                        <div data-evo-sub="" data-evo-numeric="">
                          {formatMessage(text.invitationMadeBy, { name: by, date: dayTime(invitation.createdAt) })}
                        </div>
                      </div>
                      <time dateTime={isoOf(invitation.expiresAt)} data-evo-cell="muted" data-evo-numeric="">
                        {formatMessage(text.invitationExpires, { date: dayTime(invitation.expiresAt) })}
                      </time>
                      <button
                        type="button"
                        className={part("adminRevokeButton")}
                        aria-label={formatMessage(base.orgRevokeLabel, { role, name: by })}
                        onClick={(event) => opener(event.currentTarget, { kind: "revoke", invitation })}
                      >
                        {base.orgRevoke}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p data-evo-notice="" data-evo-card-pad="">
                {text.invitationsEmpty}
              </p>
            )}
            <div data-evo-card-footer="" data-evo-note="">
              <AdminIcon name="info" size={13} />
              <span>{detail.invitationsTruncated ? base.orgInvitationsTruncated : base.orgInvitationsFoot}</span>
            </div>
          </section>
        </div>
        <div data-evo-stack="">
          <section className={part("adminCard")} aria-labelledby={ids.details}>
            <div className={part("cardHeader")}>
              <h3 id={ids.details} className={part("cardTitle")}>
                <AdminIcon name="building" />
                {text.organizationDetailsTitle}
              </h3>
            </div>
            <dl className={part("details")}>
              <dt>{text.organizationName}</dt>
              <dd>{organization.name}</dd>
              <dt>{text.organizationSlug}</dt>
              <dd data-evo-mono="">{organization.slug}</dd>
              <dt>{text.organizationImage}</dt>
              <dd data-evo-truncate="">{organization.imageUrl === null ? <span data-evo-none="">{text.organizationNoImage}</span> : <span data-evo-mono="">{organization.imageUrl}</span>}</dd>
              <dt>{text.created}</dt>
              <dd data-evo-numeric="">
                <time dateTime={isoOf(organization.createdAt)}>{dayTime(organization.createdAt)}</time>
              </dd>
              <dt>{text.updated}</dt>
              <dd data-evo-numeric="">
                <time dateTime={isoOf(organization.updatedAt)}>{dayTime(organization.updatedAt)}</time>
              </dd>
            </dl>
          </section>
          <section className={part("adminCard")} aria-labelledby={ids.metadata}>
            <div className={part("cardHeader")}>
              <h3 id={ids.metadata} className={part("cardTitle")}>
                <AdminIcon name="braces" />
                {text.metadataTitle}
              </h3>
              <div data-evo-end="">
                <Badge icon="lock">{text.readOnly}</Badge>
              </div>
            </div>
            {metadataEmpty ? (
              <div className={part("metadata")} data-evo-empty="">
                <AdminIcon name="braces" />
                <span>{text.organizationMetadataEmpty}</span>
              </div>
            ) : (
              <JsonView value={organization.publicMetadata} label={text.metadataLabel} />
            )}
          </section>
        </div>
      </div>
      {open?.kind === "add" ? (
        <AddMemberDialog
          detail={detail}
          returnFocus={openerRef}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            notify(text.toastMemberAdded);
            reload();
          }}
        />
      ) : null}
      {open?.kind === "remove" ? (
        <RemoveMemberDialog
          detail={detail}
          member={open.member}
          returnFocus={openerRef}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            notify(formatMessage(text.toastMemberRemoved, { name: open.member.displayName, organization: organization.name }));
            reload();
          }}
        />
      ) : null}
      {open?.kind === "invite" ? (
        <InviteDialog
          detail={detail}
          returnFocus={openerRef}
          onClose={() => setOpen(null)}
          onMade={(made, sentTo) => {
            setOpen({ kind: "link", made, sentTo });
            reload();
          }}
        />
      ) : null}
      {open?.kind === "link" ? <LinkDialog made={open.made} sentTo={open.sentTo} returnFocus={openerRef} onDone={() => setOpen(null)} /> : null}
      {open?.kind === "revoke" ? (
        <RevokeDialog
          detail={detail}
          invitation={open.invitation}
          by={nameOf(open.invitation.invitedBy) ?? base.orgFormerMember}
          returnFocus={openerRef}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            notify(base.orgRevoked);
            reload();
          }}
        />
      ) : null}
      {open?.kind === "delete" ? (
        <DeleteDialog
          detail={detail}
          returned={open.returned}
          myAccounts={myAccounts}
          passkeyConfirm={passkeyConfirm}
          returnFocus={deleteRef}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            notify(formatMessage(base.orgDeleted, { name: organization.name }));
            backToOrganizations();
          }}
        />
      ) : null}
    </>
  );
}
