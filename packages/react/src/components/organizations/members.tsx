// SPDX-License-Identifier: MIT
// OrganizationProfile's Members tab: every member with their join date and role. A person whose role holds
// org:memberships:manage gets a role menu on each row and Remove on every row but their own; anyone else sees the list
// read-only. Everyone can leave. The roles offered are the app's roles from publicConfig; the route refuses one the
// person may not give (role_above_own) and a change that would leave nobody able to manage members (last_manager),
// each with its own sentence.

import { type KeyboardEvent, type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";

import { formatMessage } from "../../localization/index.js";
import { type OrganizationMemberData, type OrganizationResult, leaveOrganization, removeMember, setMemberRole } from "../../organizations/api.js";
import { Avatar } from "../avatar.js";
import { Dialog } from "../dialog.js";
import { Icon } from "../icons.js";
import { Moment } from "../time.js";
import { type ProfileScope, ProfileScopeContext } from "./scope.js";
import { OrgMark, RoleBadge, roleLabel } from "./shared.js";

type Confirm = { readonly kind: "remove"; readonly member: OrganizationMemberData; readonly opener: HTMLButtonElement } | { readonly kind: "leave"; readonly opener: HTMLButtonElement };

export function MembersTab({ heading }: { readonly heading: boolean }): ReactNode {
  const scope = useContext(ProfileScopeContext) as ProfileScope;
  const { organizationId, me, detail, members, can, call, basePath, config, text, part, notify, refusal, reloadMembers, reloadDetail, ended } = scope;
  const { organization } = detail;
  const [menu, setMenu] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  const run = async (action: () => Promise<OrganizationResult<null>>, fallback: string, done: () => void): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setProblem(null);
    const result = await action();
    busyRef.current = false;
    setBusy(false);
    if (result.ok) {
      done();
      return true;
    }
    setProblem(refusal(result.error, fallback));
    return false;
  };

  const changeRole = (member: OrganizationMemberData, role: string): void => {
    setMenu(null);
    if (role === member.role) return;
    void run(
      () => setMemberRole(call, basePath, organizationId, member.userId, role),
      text.loadFailed,
      () => {
        notify(formatMessage(text.orgRoleChanged, { name: member.displayName, role: roleLabel(config, role) }));
        reloadMembers();
        if (member.userId === me) reloadDetail();
      },
    );
  };

  const confirmAction = async (): Promise<void> => {
    if (confirm === null) return;
    if (confirm.kind === "remove") {
      const { member } = confirm;
      await run(() => removeMember(call, basePath, organizationId, member.userId), text.loadFailed, () => {
        notify(formatMessage(text.orgRemoved, { name: member.displayName }));
        reloadMembers();
        reloadDetail();
      });
      setConfirm(null);
      return;
    }
    const ok = await run(() => leaveOrganization(call, basePath, organizationId), text.loadFailed, () => ended("left"));
    if (!ok) setConfirm(null);
  };

  const ask = (next: Confirm): void => {
    openerRef.current = next.opener;
    setProblem(null);
    setConfirm(next);
  };

  return (
    <div data-evo-members="">
      {heading ? <h3 className={part("sectionTitle")}>{text.orgMembersTab}</h3> : null}
      {problem !== null ? (
        <p role="alert" className={part("message")}>
          {problem}
        </p>
      ) : null}
      {members !== null ? (
        <ul className={part("list")} aria-label={text.orgMembersTab}>
          {members.map((member) => (
            <li key={member.userId} className={part("memberRow")} data-evo-read-only={can.manageMembers ? undefined : ""}>
              <Avatar name={member.displayName} picture={member.avatarUrl} />
              <div data-evo-who="">
                <span className={part("rowLabel")}>{member.displayName}</span>
                {member.userId === me ? <span className={part("currentBadge")}>{text.orgYou}</span> : null}
              </div>
              <Moment at={member.createdAt} text={text.orgJoined} className={part("meta")} />
              {can.manageMembers ? (
                <RoleMenu member={member} open={menu === member.userId} onOpen={(open) => setMenu(open ? member.userId : null)} onPick={(role) => changeRole(member, role)} busy={busy} />
              ) : (
                <span data-evo-role-cell="">
                  <RoleBadge label={roleLabel(config, member.role)} />
                </span>
              )}
              {can.manageMembers ? (
                member.userId === me ? (
                  <span aria-hidden="true" />
                ) : (
                  <button
                    type="button"
                    className={part("revokeButton")}
                    aria-label={formatMessage(text.orgRemoveLabel, { name: member.displayName })}
                    onClick={(event) => ask({ kind: "remove", member, opener: event.currentTarget })}
                  >
                    {text.orgRemove}
                  </button>
                )
              ) : null}
            </li>
          ))}
        </ul>
      ) : can.read ? (
        <p className={part("notice")}>{text.loading}</p>
      ) : null}
      {!can.manageMembers ? (
        <p data-evo-foot="">
          <Icon name="lock" size={14} />
          <span>{text.orgReadOnly}</span>
        </p>
      ) : null}
      <div data-evo-leave="">
        <p>
          <b>{text.orgLeaveTitle}</b>
          {formatMessage(text.orgLeaveBody, { name: organization.name })}
        </p>
        <button type="button" className={part("button")} data-evo-kind="danger-soft" onClick={(event) => ask({ kind: "leave", opener: event.currentTarget })}>
          <Icon name="logOut" size={14} />
          {text.orgLeave}
        </button>
      </div>
      {confirm !== null ? (
        <Dialog
          title={confirm.kind === "remove" ? formatMessage(text.orgRemoveConfirmTitle, { name: confirm.member.displayName }) : formatMessage(text.orgLeaveConfirmTitle, { name: organization.name })}
          role="alertdialog"
          icon={<Icon name={confirm.kind === "remove" ? "user" : "logOut"} />}
          onClose={() => !busy && setConfirm(null)}
          returnFocus={openerRef}
          initialFocus={cancelRef}
          footer={
            <>
              <button ref={cancelRef} type="button" className={part("cancelButton")} onClick={() => !busy && setConfirm(null)}>
                {text.cancel}
              </button>
              <button type="button" className={part("confirmButton")} aria-disabled={busy ? true : undefined} aria-busy={busy ? true : undefined} onClick={() => void confirmAction()}>
                {confirm.kind === "remove" ? (busy ? text.orgRemoving : text.orgRemoveConfirm) : busy ? text.orgLeaving : text.orgLeaveConfirm}
              </button>
            </>
          }
        >
          {confirm.kind === "remove" ? (
            <>
              <p>{formatMessage(text.orgRemoveConfirmBody, { organization: organization.name })}</p>
              <div data-evo-subject="">
                <Avatar name={confirm.member.displayName} picture={confirm.member.avatarUrl} />
                <div>
                  <b>{confirm.member.displayName}</b>
                  <span>
                    <Moment at={confirm.member.createdAt} text={formatMessage(text.orgRemoveSummary, { role: roleLabel(config, confirm.member.role) })} />
                  </span>
                </div>
              </div>
            </>
          ) : (
            <>
              <p>{text.orgLeaveConfirmBody}</p>
              <div data-evo-subject="">
                <OrgMark name={organization.name} imageUrl={organization.imageUrl} size={32} />
                <div>
                  <b>{organization.name}</b>
                  <span>{organization.slug}</span>
                </div>
              </div>
            </>
          )}
          {problem !== null && confirm.kind === "leave" ? (
            <p role="alert" className={part("message")}>
              {problem}
            </p>
          ) : null}
        </Dialog>
      ) : null}
    </div>
  );
}

/** A member's role as a menu button, listing the app's roles with the current one checked. */
function RoleMenu({
  member,
  open,
  onOpen,
  onPick,
  busy,
}: {
  readonly member: OrganizationMemberData;
  readonly open: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly onPick: (role: string) => void;
  readonly busy: boolean;
}): ReactNode {
  const { config, text, part } = useContext(ProfileScopeContext) as ProfileScope;
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const itemsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const roles = config.organizations.roles.some((role) => role.key === member.role) ? config.organizations.roles : [...config.organizations.roles, { key: member.role, label: member.role }];

  useLayoutEffect(() => {
    if (!open) return;
    const items = itemsRef.current.filter((item): item is HTMLButtonElement => item !== null);
    (items.find((item) => item.getAttribute("aria-checked") === "true") ?? items[0])?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: Event): void => {
      const root = rootRef.current;
      if (root !== null && event.target instanceof Node && !root.contains(event.target)) onOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open, onOpen]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const items = itemsRef.current.filter((item): item is HTMLButtonElement => item !== null);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? index + 1 : index - 1;
      items[(next + items.length) % items.length]?.focus();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onOpen(false);
      buttonRef.current?.focus();
    } else if (event.key === "Tab") onOpen(false);
  };

  const label = roleLabel(config, member.role);
  return (
    <span ref={rootRef} data-evo-role-cell="">
      <button
        ref={buttonRef}
        type="button"
        className={part("roleButton")}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={formatMessage(text.orgRoleOf, { name: member.displayName, role: label })}
        aria-disabled={busy ? true : undefined}
        onClick={() => !busy && onOpen(!open)}
      >
        {label}
        <Icon name="chevronDown" size={14} />
      </button>
      {open ? (
        <div role="menu" aria-label={text.orgRoleMenu} className={part("menu")} data-evo-role-menu="" onKeyDown={onKeyDown}>
          <p data-evo-menu-label="" role="none">
            {text.orgRoleMenu}
          </p>
          {roles.map((role, index) => (
            <button
              key={role.key}
              ref={(element) => {
                itemsRef.current[index] = element;
              }}
              type="button"
              role="menuitemradio"
              aria-checked={role.key === member.role}
              tabIndex={-1}
              className={part("menuItem")}
              onClick={() => onPick(role.key)}
            >
              {role.label}
              {role.key === member.role ? <Icon name="check" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}
