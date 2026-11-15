// SPDX-License-Identifier: MIT
// OrganizationProfile's Invitations tab, shown to a role holding org:invitations:manage: the open invitations with their
// role, who made them and when, and when they expire; Revoke on each; and Create invitation, which takes a role and an
// expiry and shows the link once, with a copy control. The link holds the invitation's token: it is kept in this
// dialog's state only while the dialog is open, and never logged, stored or put in an address.
//
// When the server can send email (publicConfig.emailDelivery, REQ-0162), the form has an optional address to send the
// link to as well. It is delivery only: the link is still shown for copying, and nothing here ties acceptance to it.

import { type FormEvent, type ReactNode, useContext, useId, useRef, useState } from "react";

import { formatMessage } from "../../localization/index.js";
import { type CreatedInvitation, type OrganizationInvitationData, createInvitation, revokeInvitation } from "../../organizations/api.js";
import { Avatar } from "../avatar.js";
import { Dialog } from "../dialog.js";
import { Icon } from "../icons.js";
import { Moment } from "../time.js";
import { type ProfileScope, ProfileScopeContext } from "./scope.js";
import { looksLikeAddress } from "../../email/address.js";
import { Banner, Field, RoleBadge, roleLabel } from "./shared.js";

const DAY = 86_400;
const EXPIRIES = [1, 7, 14, 30] as const;

export function InvitationsTab(): ReactNode {
  const scope = useContext(ProfileScopeContext) as ProfileScope;
  const { organizationId, invitations, members, call, basePath, config, text, part, notify, refusal, reloadInvitations } = scope;
  const [creating, setCreating] = useState(false);
  const [made, setMade] = useState<{ readonly created: CreatedInvitation; readonly sentTo: string | null } | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<OrganizationInvitationData | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  const inviter = (userId: string): string => members?.find((member) => member.userId === userId)?.displayName ?? text.orgFormerMember;

  const revoke = async (): Promise<void> => {
    if (revoking === null || busy) return;
    setBusy(true);
    const result = await revokeInvitation(call, basePath, organizationId, revoking.id);
    setBusy(false);
    setRevoking(null);
    if (result.ok) {
      notify(text.orgRevoked);
      if (fresh === revoking.id) setFresh(null);
    } else setProblem(refusal(result.error, text.loadFailed));
    reloadInvitations();
  };

  const openCreate = (opener: HTMLButtonElement): void => {
    openerRef.current = opener;
    setProblem(null);
    setFresh(null);
    setCreating(true);
  };

  const list = invitations?.invitations ?? null;
  return (
    <div data-evo-invitations="">
      {problem !== null ? (
        <p role="alert" className={part("message")}>
          {problem}
        </p>
      ) : null}
      {list === null ? (
        <p className={part("notice")}>{text.loading}</p>
      ) : list.length === 0 ? (
        <div className={part("list")}>
          <div data-evo-empty="">
            <span data-evo-halo="" aria-hidden="true">
              <Icon name="ticket" size={20} />
            </span>
            <div>
              <b>{text.orgNoInvitationsTitle}</b>
              <p>{text.orgNoInvitationsBody}</p>
            </div>
            <button type="button" className={part("button")} data-evo-kind="secondary" data-evo-size="sm" onClick={(event) => openCreate(event.currentTarget)}>
              <Icon name="plus" size={14} />
              {text.orgCreateInvitation}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div data-evo-intro="">
            <p>{text.orgInvitationsIntro}</p>
            <button type="button" className={part("button")} data-evo-kind="secondary" data-evo-size="sm" onClick={(event) => openCreate(event.currentTarget)}>
              <Icon name="plus" size={14} />
              {text.orgCreateInvitation}
            </button>
          </div>
          <ul className={part("list")} aria-label={text.orgInvitationsTab}>
            {list.map((invitation) => {
              const by = inviter(invitation.invitedBy);
              const role = roleLabel(config, invitation.role);
              return (
                <li key={invitation.id} className={part("invitationRow")} data-evo-fresh={fresh === invitation.id ? "" : undefined}>
                  <span data-evo-device="" aria-hidden="true">
                    <Icon name="ticket" />
                  </span>
                  <div data-evo-what="">
                    <span>
                      <b>{text.orgJoinsAs}</b>
                      <RoleBadge label={role} />
                      {fresh === invitation.id ? <span data-evo-new="">{text.orgJustCreated}</span> : null}
                    </span>
                    <span data-evo-by="">
                      <Avatar name={by} picture={null} />
                      <Moment at={invitation.createdAt} withTime text={formatMessage(text.orgInvitedBy, { name: by })} />
                    </span>
                  </div>
                  <span data-evo-expires="">
                    <b>{text.orgExpires}</b>
                    <Moment at={invitation.expiresAt} withTime text={text.orgExpiresAt} />
                  </span>
                  <button
                    type="button"
                    className={part("revokeButton")}
                    aria-label={formatMessage(text.orgRevokeLabel, { role, name: by })}
                    onClick={(event) => {
                      openerRef.current = event.currentTarget;
                      setProblem(null);
                      setRevoking(invitation);
                    }}
                  >
                    {text.orgRevoke}
                  </button>
                </li>
              );
            })}
          </ul>
          <p data-evo-foot="">
            <Icon name="info" size={14} />
            <span>{invitations?.truncated === true ? text.orgInvitationsTruncated : text.orgInvitationsFoot}</span>
          </p>
        </>
      )}
      {creating ? (
        <CreateInvitationDialog
          returnFocus={openerRef}
          onClose={() => setCreating(false)}
          onMade={(created, sentTo) => {
            setCreating(false);
            setMade({ created, sentTo });
            setFresh(created.invitation.id);
            reloadInvitations();
          }}
        />
      ) : null}
      {made !== null ? <LinkDialog made={made.created} sentTo={made.sentTo} returnFocus={openerRef} onDone={() => setMade(null)} /> : null}
      {revoking !== null ? (
        <Dialog
          title={text.orgRevokeTitle}
          role="alertdialog"
          icon={<Icon name="xCircle" />}
          onClose={() => !busy && setRevoking(null)}
          returnFocus={openerRef}
          initialFocus={cancelRef}
          footer={
            <>
              <button ref={cancelRef} type="button" className={part("cancelButton")} onClick={() => !busy && setRevoking(null)}>
                {text.cancel}
              </button>
              <button type="button" className={part("confirmButton")} aria-disabled={busy ? true : undefined} aria-busy={busy ? true : undefined} onClick={() => void revoke()}>
                {busy ? text.orgRevoking : text.orgRevokeConfirm}
              </button>
            </>
          }
        >
          <p>{text.orgRevokeBody}</p>
          <div data-evo-subject="">
            <span data-evo-device="" aria-hidden="true">
              <Icon name="ticket" />
            </span>
            <div>
              <b>
                {text.orgJoinsAs} {roleLabel(config, revoking.role)}
              </b>
              <span>{inviter(revoking.invitedBy)}</span>
              <span>
                <Moment at={revoking.expiresAt} withTime text={text.orgRevokeSummary} />
              </span>
            </div>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}

function CreateInvitationDialog({
  returnFocus,
  onClose,
  onMade,
}: {
  readonly returnFocus: { readonly current: HTMLElement | null };
  readonly onClose: () => void;
  readonly onMade: (created: CreatedInvitation, sentTo: string | null) => void;
}): ReactNode {
  const { organizationId, detail, call, basePath, config, text, part, refusal } = useContext(ProfileScopeContext) as ProfileScope;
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

  const submit = async (event?: FormEvent): Promise<void> => {
    event?.preventDefault();
    if (busy || role === "") return;
    const address = config.emailDelivery ? to.trim() : "";
    if (address !== "" && !looksLikeAddress(address)) {
      setToError(true);
      toRef.current?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    const result = await createInvitation(call, basePath, organizationId, role, days * DAY, address === "" ? undefined : address);
    setBusy(false);
    if (result.ok) onMade(result.value, address === "" ? null : address);
    else setProblem(refusal(result.error, text.orgInviteFailed));
  };

  return (
    <Dialog
      title={text.orgInviteTitle}
      onClose={() => !busy && onClose()}
      returnFocus={returnFocus}
      initialFocus={roleRef}
      narrow
      footer={
        <>
          <button type="button" className={part("button")} data-evo-kind="secondary" aria-disabled={busy ? true : undefined} onClick={() => !busy && onClose()}>
            {text.cancel}
          </button>
          <button type="submit" form={formId} className={part("button")} data-evo-kind="primary" aria-disabled={busy ? true : undefined} aria-busy={busy ? true : undefined}>
            <Icon name={busy ? "spinner" : "link"} size={14} />
            {busy ? text.orgInviting : text.orgInviteSubmit}
          </button>
        </>
      }
    >
      <form id={formId} data-evo-form="" noValidate onSubmit={(event) => void submit(event)}>
        <p data-evo-lede="">{formatMessage(config.emailDelivery ? text.orgInviteLedeEmail : text.orgInviteLede, { name: detail.organization.name })}</p>
        {problem !== null ? (
          <p role="alert" className={part("message")}>
            {problem}
          </p>
        ) : null}
        <div data-evo-row="">
          <Field part={part} id={roleId} label={text.orgInviteRole}>
            <span data-evo-select="">
              <select ref={roleRef} id={roleId} className={part("input")} value={role} disabled={busy} onChange={(event) => setRole(event.target.value)}>
                {roles.map((entry) => (
                  <option key={entry.key} value={entry.key}>
                    {entry.label}
                  </option>
                ))}
              </select>
              <Icon name="chevronDown" />
            </span>
          </Field>
          <Field part={part} id={expiryId} label={text.orgInviteExpiry}>
            <span data-evo-select="">
              <select id={expiryId} className={part("input")} value={days} disabled={busy} aria-describedby={`${expiryId}-note`} onChange={(event) => setDays(Number(event.target.value))}>
                {EXPIRIES.map((count) => (
                  <option key={count} value={count}>
                    {count === 1 ? text.orgExpiryOneDay : formatMessage(text.orgExpiryDays, { count: String(count) })}
                  </option>
                ))}
              </select>
              <Icon name="chevronDown" />
            </span>
          </Field>
        </div>
        <p className={part("fieldHelp")} id={`${expiryId}-note`}>
          <Moment at={now + days * DAY * 1000} withTime text={text.orgInviteExpiryHelp} />
        </p>
        {config.emailDelivery ? (
          <Field part={part} id={toId} label={text.orgInviteTo} optional={text.orgInviteToOptional} help={text.orgInviteToHelp} error={toError ? text.orgInviteToInvalid : null}>
            <input
              ref={toRef}
              id={toId}
              className={part("input")}
              type="email"
              autoComplete="off"
              spellCheck={false}
              placeholder={text.emailPlaceholder}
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
      </form>
    </Dialog>
  );
}

function LinkDialog({
  made,
  sentTo,
  returnFocus,
  onDone,
}: {
  readonly made: CreatedInvitation;
  /** The address the server was asked to send the link to, or null when none was given. */
  readonly sentTo: string | null;
  readonly returnFocus: { readonly current: HTMLElement | null };
  readonly onDone: () => void;
}): ReactNode {
  const { config, text, part } = useContext(ProfileScopeContext) as ProfileScope;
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
      title={text.orgLinkTitle}
      onClose={onDone}
      returnFocus={returnFocus}
      initialFocus={copyRef}
      narrow
      footer={
        <button type="button" className={part("button")} data-evo-kind={copied ? "primary" : "secondary"} onClick={onDone}>
          {text.orgDone}
        </button>
      }
    >
      <div data-evo-form="">
        {sentTo === null ? (
          <Banner tone="warning" title={text.orgLinkWarnTitle}>
            {text.orgLinkWarnBody}
          </Banner>
        ) : (
          <Banner tone="success" title={formatMessage(text.orgLinkSentTitle, { address: sentTo })}>
            <span data-evo-banner-body="">{text.orgLinkSentBody}</span>
          </Banner>
        )}
        <div className={part("field")}>
          <span className={part("fieldLabel")} id={`${linkId}-label`}>
            {text.orgLinkField}
          </span>
          <div className={part("linkBox")}>
            <output id={linkId} aria-labelledby={`${linkId}-label`}>
              {made.url}
            </output>
            <button ref={copyRef} type="button" className={part("button")} data-evo-kind="secondary" data-evo-size="sm" data-evo-done={copied ? "" : undefined} onClick={() => void copy()}>
              <Icon name={copied ? "check" : "copy"} size={14} />
              {copied ? text.orgCopied : text.orgCopyLink}
            </button>
          </div>
        </div>
        <dl data-evo-facts="">
          <dt>{text.orgJoinsAs}</dt>
          <dd>{roleLabel(config, made.invitation.role)}</dd>
          <dt>{text.orgWorks}</dt>
          <dd>{text.orgWorksOnce}</dd>
          <dt>{text.orgExpires}</dt>
          <dd>
            <Moment at={made.invitation.expiresAt} withTime text={text.orgExpiresAt} />
          </dd>
          {sentTo === null ? null : (
            <>
              <dt>{text.orgSentTo}</dt>
              <dd>{sentTo}</dd>
            </>
          )}
        </dl>
      </div>
    </Dialog>
  );
}
