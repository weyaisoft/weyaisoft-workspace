// SPDX-License-Identifier: MIT
// The confirm-identity choices inside a confirmation dialog (ARC-0079, REQ-0136, review 14 section 8). When an
// action is refused with reverification_required and the user has a passkey this browser can use, the dialog offers
// "Use a passkey" beside "Continue with {provider}", as the sign-in card's own buttons, for every confirmed action
// alike. The passkey confirms in place; the provider goes through the existing round trip. Without a passkey, the
// dialogs keep their provider-only path unchanged.

import type { ReactNode } from "react";

import { usePartClass } from "../appearance/index.js";
import { formatMessage, useLocalization } from "../localization/index.js";
import { Icon, PasskeyTile, ProviderTile } from "./icons.js";

export interface IdentityChoicesProps {
  /** A sentence above the choices; none when the dialog's own text already says why. */
  readonly intro?: string;
  /** The provider to confirm with, or null when there is none to offer. */
  readonly provider: { readonly label: string; readonly index: number } | null;
  /** True while the browser shows its passkey prompt. */
  readonly waiting: boolean;
  /** True after a passkey confirmation failed. */
  readonly failed: boolean;
  readonly onPasskey: () => void;
  readonly onProvider: () => void;
}

export function IdentityChoices({ intro, provider, waiting, failed, onPasskey, onProvider }: IdentityChoicesProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  return (
    <div data-evo-choices="">
      {intro === undefined ? null : <p>{intro}</p>}
      <p data-evo-choices-label="">{text.confirmWith}</p>
      <ul className={part("providerList")}>
        <li>
          <button type="button" className={part("providerButton")} aria-disabled={waiting ? true : undefined} aria-busy={waiting ? true : undefined} onClick={onPasskey}>
            <PasskeyTile />
            <span>{waiting ? text.passkeyWaiting : text.usePasskey}</span>
            <Icon name={waiting ? "spinner" : "chevronRight"} size={14} />
          </button>
        </li>
        {provider === null ? null : (
          <li>
            <button type="button" className={part("providerButton")} aria-disabled={waiting ? true : undefined} onClick={onProvider}>
              <ProviderTile index={provider.index} label={provider.label} />
              <span>{formatMessage(text.reverifyStart, { provider: provider.label })}</span>
              <Icon name="chevronRight" size={14} />
            </button>
          </li>
        )}
      </ul>
      {failed ? (
        <p role="alert" className={part("message")}>
          {text.passkeyReverifyFailed}
        </p>
      ) : null}
    </div>
  );
}
