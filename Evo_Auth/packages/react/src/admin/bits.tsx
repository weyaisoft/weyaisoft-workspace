// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0091 REQ-0098 REQ-0102 ARC-0047 IMP-0062
// The small pieces the admin views are built from: buttons, badges, provider chips, the id chip with its copy control,
// a centred empty or error state, the public metadata as read-only JSON, and loading placeholders.

import { type ButtonHTMLAttributes, type ReactNode, type Ref, useEffect, useRef, useState } from "react";

import { OutlineTile, ProviderTile } from "../components/icons.js";
import type { Json } from "./api.js";
import { accountLabelOf, placeOf, usePanel } from "./context.js";
import type { Tone } from "./format.js";
import { AdminIcon, type AdminIconName } from "./icons.js";

export type ButtonVariant = "primary" | "secondary" | "danger" | "danger-soft" | "quiet";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant: ButtonVariant;
  readonly small?: boolean;
  readonly icon?: AdminIconName;
  /** An icon after the label, such as Next's chevron. */
  readonly trailing?: AdminIconName;
  readonly buttonRef?: Ref<HTMLButtonElement>;
}

/** A compact button. Busy and disabled states use aria attributes, as the other components' buttons do. */
export function Button({ variant, small = false, icon, trailing, buttonRef, children, ...rest }: ButtonProps): ReactNode {
  const { part } = usePanel();
  return (
    <button ref={buttonRef} type="button" className={part("button")} data-evo-variant={variant} data-evo-size={small ? "sm" : undefined} {...rest}>
      {icon === undefined ? null : <AdminIcon name={icon} size={small ? 14 : 16} />}
      {children}
      {trailing === undefined ? null : <AdminIcon name={trailing} size={14} />}
    </button>
  );
}

export function Badge({ tone, small = false, dot = false, icon, children }: { readonly tone?: Tone | "accent"; readonly small?: boolean; readonly dot?: boolean; readonly icon?: AdminIconName; readonly children: ReactNode }): ReactNode {
  const { part } = usePanel();
  return (
    <span className={part("badge")} data-evo-tone={tone} data-evo-size={small ? "sm" : undefined}>
      {dot ? <span data-evo-dot="" aria-hidden="true" /> : null}
      {icon === undefined ? null : <AdminIcon name={icon} size={12} />}
      {children}
    </span>
  );
}

/** Active or Banned, with its dot. */
export function StatusBadge({ banned }: { readonly banned: boolean }): ReactNode {
  const { text } = usePanel();
  return (
    <Badge tone={banned ? "danger" : "success"} dot>
      {banned ? text.statusBanned : text.statusActive}
    </Badge>
  );
}

/** A provider by its configured label, falling back to the id, beside its tile. */
export function ProviderChip({ provider }: { readonly provider: string }): ReactNode {
  const { part, config, text } = usePanel();
  const label = accountLabelOf(config, provider, text.emailAccount);
  return (
    <span className={part("providerChip")}>
      {provider === "email" && label === text.emailAccount ? <OutlineTile name="mail" /> : <ProviderTile index={placeOf(config, provider)} label={label} />}
      {label}
    </span>
  );
}

/** The copy control: copies the text, then shows a check and says Copied for a moment. */
export function CopyButton({ value, label, done, className }: { readonly value: string; readonly label: string; readonly done: string; readonly className: string }): ReactNode {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = (): void => {
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    void clipboard?.writeText(value).catch(() => undefined);
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1400);
  };
  return (
    <button type="button" className={className} aria-label={copied ? done : label} data-evo-copied={copied ? "" : undefined} onClick={copy}>
      <AdminIcon name={copied ? "check" : "copy"} size={14} />
    </button>
  );
}

/** A full id in monospace, with its label and the copy control on the same row: a user's, or another's when labelled. */
export function IdChip({ id, label, copyLabel }: { readonly id: string; readonly label?: string; readonly copyLabel?: string }): ReactNode {
  const { part, basePart, base } = usePanel();
  return (
    <span className={part("idChip")}>
      <span data-evo-label="">{label ?? base.userIdLabel}</span>
      <span data-evo-mono="">{id}</span>
      <CopyButton value={id} label={copyLabel ?? base.copyUserId} done={base.copiedUserId} className={`${part("copyButton")} ${basePart("copyButton")}`} />
    </span>
  );
}

/** A centred message with its icon in a halo: no matches, no sessions, a failed load or not available. */
export function EmptyState({ icon, danger = false, title, titleId, role, children }: { readonly icon: AdminIconName; readonly danger?: boolean; readonly title: string; readonly titleId?: string; readonly role?: "alert" | "status"; readonly children?: ReactNode }): ReactNode {
  const { part } = usePanel();
  return (
    <div className={part("emptyState")} role={role}>
      <span data-evo-halo={danger ? "danger" : ""} aria-hidden="true">
        <AdminIcon name={icon} size={20} />
      </span>
      <h3 id={titleId}>{title}</h3>
      {children}
    </div>
  );
}

/** A loading placeholder; its width is one of the stylesheet's steps, so it carries no style attribute. */
export function Skeleton({ shape }: { readonly shape: string }): ReactNode {
  const { part } = usePanel();
  return <span className={part("skeleton")} data-evo-shape={shape} aria-hidden="true" />;
}

// ---- public metadata as JSON ----------------------------------------------------------------------------------------

type Token = { readonly kind: "key" | "string" | "number" | "literal" | "punct" | "space"; readonly text: string };

function scalar(value: Json): Token {
  if (value === null || typeof value === "boolean") return { kind: "literal", text: String(value) };
  if (typeof value === "number") return { kind: "number", text: String(value) };
  return { kind: "string", text: JSON.stringify(value) };
}

/** The value laid out as the mockup's JSON: two-space indent, short arrays of scalars on one line. */
function jsonLines(value: Json): Token[][] {
  const lines: Token[][] = [];
  const walk = (current: Json, indent: number, prefix: Token[], comma: boolean): void => {
    const pad: Token[] = indent > 0 ? [{ kind: "space", text: "  ".repeat(indent) }] : [];
    const tail: Token[] = comma ? [{ kind: "punct", text: "," }] : [];
    if (Array.isArray(current) && current.every((item) => item === null || typeof item !== "object")) {
      const items: Token[] = [];
      current.forEach((item, index) => {
        if (index > 0) items.push({ kind: "punct", text: ", " });
        items.push(scalar(item));
      });
      lines.push([...pad, ...prefix, { kind: "punct", text: "[" }, ...items, { kind: "punct", text: "]" }, ...tail]);
      return;
    }
    if (current !== null && typeof current === "object") {
      const entries: [string, Json][] = Array.isArray(current) ? current.map((item, index) => [String(index), item]) : Object.entries(current);
      const [open, close] = Array.isArray(current) ? ["[", "]"] : ["{", "}"];
      if (entries.length === 0) {
        lines.push([...pad, ...prefix, { kind: "punct", text: `${open}${close}` }, ...tail]);
        return;
      }
      lines.push([...pad, ...prefix, { kind: "punct", text: open }]);
      entries.forEach(([key, item], index) => {
        const label: Token[] = Array.isArray(current) ? [] : [{ kind: "key", text: JSON.stringify(key) }, { kind: "punct", text: ": " }];
        walk(item, indent + 1, label, index < entries.length - 1);
      });
      lines.push([...pad, { kind: "punct", text: close }, ...tail]);
      return;
    }
    lines.push([...pad, ...prefix, scalar(current), ...tail]);
  };
  walk(value, 0, [], false);
  return lines;
}

export function JsonView({ value, label }: { readonly value: Json; readonly label: string }): ReactNode {
  const { part } = usePanel();
  const lines = jsonLines(value);
  return (
    <pre className={part("metadata")} aria-label={label}>
      <span data-evo-gutter="" aria-hidden="true">
        {lines.map((_, index) => `${index + 1}`).join("\n")}
      </span>
      <code>
        {lines.map((line, index) => (
          <span key={index}>
            {line.map((token, at) => (token.kind === "space" ? token.text : <span key={at} data-evo-json={token.kind}>{token.text}</span>))}
            {index < lines.length - 1 ? "\n" : null}
          </span>
        ))}
      </code>
    </pre>
  );
}
