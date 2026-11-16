// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019
// The modal dialog the styled components open (ARC-0019). It is a native <dialog> opened with showModal(), so the
// browser puts it in the top layer and makes the rest of the page inert for pointer, keyboard and screen reader. On top
// of that it moves focus in when it opens, keeps Tab and Shift+Tab inside, closes on Escape and gives focus back to the
// element the caller names when it closes. It is mounted only while open, so a server render never contains one.

import { type KeyboardEvent, type ReactNode, type RefObject, type SyntheticEvent, useId, useLayoutEffect, useRef } from "react";

import { usePartClass } from "../appearance/index.js";
import { useLocalization } from "../localization/index.js";
import { Icon } from "./icons.js";

const TABBABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The elements Tab reaches inside dialog, leaving out those of a dialog nested in it. */
function tabbables(dialog: HTMLDialogElement): HTMLElement[] {
  return [...dialog.querySelectorAll<HTMLElement>(TABBABLE)].filter((element) => element.closest("dialog") === dialog);
}

export interface DialogProps {
  /** Text, or text with a part marked up, such as a username that must not break. */
  readonly title: ReactNode;
  readonly onClose: () => void;
  /** Gets focus back when the dialog closes. */
  readonly returnFocus: RefObject<HTMLElement | null>;
  /** Gets focus when the dialog opens; the first control inside when left out. */
  readonly initialFocus?: RefObject<HTMLElement | null>;
  /** alertdialog for a confirmation of a destructive action. */
  readonly role?: "dialog" | "alertdialog";
  /** The narrow layout of a confirmation, with the icon beside the title, for a dialog that is not an alertdialog. */
  readonly compact?: boolean;
  /** The narrow layout of a form: the standard header, a padded body and a footer band, at form width. */
  readonly narrow?: boolean;
  /** A decorative icon shown beside the title, hidden from assistive technology. */
  readonly icon?: ReactNode;
  readonly children?: ReactNode;
  /** The actions, kept visible below the content, which scrolls. */
  readonly footer?: ReactNode;
}

export function Dialog({ title, onClose, returnFocus, initialFocus, role = "dialog", compact = false, narrow = false, icon, children, footer }: DialogProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const latest = useRef({ returnFocus, initialFocus });
  latest.current = { returnFocus, initialFocus };

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return;
    if (!dialog.open) dialog.showModal();
    const target = latest.current.initialFocus?.current ?? tabbables(dialog)[0] ?? null;
    target?.focus();
    return () => {
      if (dialog.open) dialog.close();
      const back = latest.current.returnFocus.current;
      if (back !== null && back.isConnected) back.focus();
    };
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLDialogElement>): void => {
    const dialog = ref.current;
    if (dialog === null) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    const items = tabbables(dialog);
    if (items.length === 0) return;
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = event.shiftKey ? (index <= 0 ? items.length - 1 : index - 1) : index < 0 || index === items.length - 1 ? 0 : index + 1;
    items[next]?.focus();
  };

  // The browser's own close request (Escape on some platforms, a back gesture): the caller's state decides.
  const handleCancel = (event: SyntheticEvent<HTMLDialogElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };

  return (
    <dialog ref={ref} className={part("dialog")} role={role === "alertdialog" ? "alertdialog" : undefined} data-evo-compact={compact ? "" : undefined} data-evo-narrow={narrow ? "" : undefined} aria-modal="true" aria-labelledby={titleId} onKeyDown={handleKeyDown} onCancel={handleCancel}>
      <div className={part("dialogHeader")}>
        {icon === undefined ? null : (
          <span data-evo-dialog-icon="" aria-hidden="true">
            {icon}
          </span>
        )}
        <h2 id={titleId} className={part("dialogTitle")}>
          {title}
        </h2>
        <button type="button" className={part("dialogClose")} aria-label={text.close} onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className={part("dialogBody")}>{children}</div>
      {footer === undefined ? null : <div className={part("dialogFooter")}>{footer}</div>}
    </dialog>
  );
}
