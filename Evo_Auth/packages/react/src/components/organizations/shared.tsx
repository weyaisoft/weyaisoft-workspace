// SPDX-License-Identifier: MIT
// The pieces the organisation screens share (ARC-0090): an organisation's mark, a role's label, the plain sentence for
// each refusal a person can meet, a field, a button, and a short confirmation line.

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { type PartClass, usePartClass } from "../../appearance/index.js";
import { type ResolvedLocalization, formatMessage } from "../../localization/index.js";
import type { OrganizationFailure } from "../../organizations/api.js";
import type { PublicConfig } from "../../provider/index.js";
import { avatarHue, initials } from "../avatar.js";
import { Icon, type IconName } from "../icons.js";

/** The rules core keeps for an organisation's name, slug and image, so the form can say what is wrong before sending. */
export const NAME_MAX = 64;
export const SLUG_MAX = 40;
const SLUG = /^[a-z0-9-]{1,40}$/;
const hasControl = (value: string): boolean => [...value].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f);
export const isName = (value: string): boolean => value.trim() !== "" && [...value].length <= NAME_MAX && !hasControl(value);
export const isSlug = (value: string): boolean => SLUG.test(value);
export const isImageUrl = (value: string): boolean => {
  if (value.length > 2048) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
};

/** A slug made from a name: lower case, runs of anything else as one hyphen, at most 40 characters. */
export function slugFrom(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/, "");
}

/** A role's label from the public config, or its key when the config does not list it. */
export function roleLabel(config: PublicConfig, key: string): string {
  return config.organizations.roles.find((role) => role.key === key)?.label ?? key;
}

/** The plain sentence for a refusal; `fallback` for one with no sentence of its own. */
export function refusalText(text: ResolvedLocalization, error: OrganizationFailure, fallback: string, slug = ""): string {
  switch (error) {
    case "forbidden":
      return text.orgRefusedForbidden;
    case "role_above_own":
      return text.orgRefusedRoleAboveOwn;
    case "unknown_role":
      return text.orgRefusedUnknownRole;
    case "not_member":
      return text.orgRefusedNotMember;
    case "last_manager":
      return text.orgRefusedLastManager;
    case "slug_taken":
      return formatMessage(text.orgSlugTaken, { slug });
    case "creation_not_allowed":
      return text.orgRefusedCreationNotAllowed;
    case "not_found":
      return text.orgUnavailableBody;
    case "rate_limited":
      return text.orgRefusedRateLimited;
    default:
      return fallback;
  }
}

/** "{count} member" or "{count} members". */
export function memberCount(text: ResolvedLocalization, count: number): string {
  return formatMessage(count === 1 ? text.orgMemberCountOne : text.orgMemberCountMany, { count: String(count) });
}

/**
 * An organisation's picture, shown only from an https:// address and without a referrer, or its initials on one of
 * the avatar colours. Decorative: the text beside it names the organisation. size is 20, 24, 32, 40 or 48.
 */
export function OrgMark({ name, imageUrl, size }: { readonly name: string; readonly imageUrl: string | null; readonly size: 20 | 24 | 32 | 36 | 40 | 48 }): ReactNode {
  const part = usePartClass();
  const [failed, setFailed] = useState<string | null>(null);
  const shown = imageUrl !== null && imageUrl.startsWith("https://") && imageUrl !== failed ? imageUrl : null;
  return (
    <span className={part("orgMark")} data-evo-size={size} data-evo-hue={shown === null ? avatarHue(name) : undefined} data-evo-image={shown === null ? undefined : ""} aria-hidden="true">
      {shown !== null ? <img src={shown} alt="" referrerPolicy="no-referrer" onError={() => setFailed(shown)} /> : initials(name.replace(/&/g, " "))}
    </span>
  );
}

/** The blank mark: an outlined square with an icon, for no organisation, no picture yet, or the switcher's Personal state. */
export function BlankMark({ icon, size }: { readonly icon: IconName; readonly size: 24 | 32 | 36 | 48 }): ReactNode {
  const part = usePartClass();
  return (
    <span className={part("orgMark")} data-evo-size={size} data-evo-blank="" aria-hidden="true">
      <Icon name={icon} size={size === 24 ? 14 : 16} />
    </span>
  );
}

/** A role as a small label. */
export function RoleBadge({ label }: { readonly label: string }): ReactNode {
  const part = usePartClass();
  return <span className={part("roleBadge")}>{label}</span>;
}

/** A short confirmation shown at the foot of the screen for a few seconds, read out politely. */
export function useToast(): { readonly toast: ReactNode; readonly notify: (message: string) => void } {
  const part = usePartClass();
  const [shown, setShown] = useState<{ readonly id: number; readonly message: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const notify = useCallback((message: string) => {
    clearTimeout(timer.current);
    setShown((current) => ({ id: (current?.id ?? 0) + 1, message }));
    timer.current = setTimeout(() => setShown(null), 3600);
  }, []);
  const toast = (
    <div role="status" data-evo-toast-region="">
      {shown !== null ? (
        <p key={shown.id} className={part("banner")} data-evo-tone="toast">
          <Icon name="checkCircle" />
          <span>{shown.message}</span>
        </p>
      ) : null}
    </div>
  );
  return { toast, notify };
}

/** A line with its icon: a warning, a refusal, information or success. */
export function Banner({ tone, title, children }: { readonly tone: "warning" | "danger" | "info" | "success"; readonly title?: string; readonly children?: ReactNode }): ReactNode {
  const part = usePartClass();
  const icon: IconName = tone === "warning" ? "alertTriangle" : tone === "danger" ? "alertCircle" : tone === "success" ? "checkCircle" : "info";
  return (
    <div className={part("banner")} data-evo-tone={tone} role={tone === "danger" ? "alert" : undefined}>
      <Icon name={icon} />
      <div>
        {title === undefined ? null : <b>{title}</b>}
        {children}
      </div>
    </div>
  );
}

export interface FieldProps {
  readonly part: PartClass;
  readonly id: string;
  readonly label: string;
  readonly optional?: string;
  readonly children: ReactNode;
  /** The help line, or the error line when `error` is set. */
  readonly help?: ReactNode;
  readonly error?: string | null;
  readonly count?: string;
}

/** A labelled field with its help or error line, whose id is `${id}-help`. */
export function Field({ part, id, label, optional, children, help, error, count }: FieldProps): ReactNode {
  return (
    <div className={part("field")}>
      <label className={part("fieldLabel")} htmlFor={id}>
        {label}
        {optional === undefined ? null : <span data-evo-optional="">{optional}</span>}
      </label>
      {children}
      {error !== undefined && error !== null ? (
        <p className={part("fieldHelp")} id={`${id}-help`} data-evo-error="">
          <Icon name="alertCircle" size={13} />
          <span>{error}</span>
        </p>
      ) : help !== undefined || count !== undefined ? (
        <p className={part("fieldHelp")} id={`${id}-help`}>
          <span>{help}</span>
          {count === undefined ? null : <span data-evo-count="">{count}</span>}
        </p>
      ) : null}
    </div>
  );
}
