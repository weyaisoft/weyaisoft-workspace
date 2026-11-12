// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019
// SignIn (ARC-0018): a card with a title and one SignInButton per provider in the public config. It renders once the
// provider has loaded and nobody is signed in, and nothing otherwise. Each button shows the provider's tile, its text
// and a chevron (ARC-0019); the tile and the chevron are hidden from assistive technology, so the name is the text.

import { type ReactNode, useId } from "react";

import { ROOT_CLASS, usePartClass, useVariablesRef } from "../appearance/index.js";
import { SignInButton } from "../controls/index.js";
import { signInWithText, useLocalization } from "../localization/index.js";
import { useAuthContext } from "../provider/index.js";
import { Icon, ProviderTile } from "./icons.js";

export interface SignInProps {
  /** Where to land after signing in, passed to each provider button. Default: the page the user is on. */
  readonly redirect?: string;
}

export function SignIn({ redirect }: SignInProps): ReactNode {
  const { isLoaded, isSignedIn, publicConfig, localization } = useAuthContext();
  const part = usePartClass();
  const text = useLocalization();
  const rootRef = useVariablesRef();
  const titleId = useId();
  if (!isLoaded || isSignedIn) return null;
  return (
    <div ref={rootRef} className={`${ROOT_CLASS} ${part("card")}`} role="group" aria-labelledby={titleId}>
      <div className={part("header")}>
        <h2 id={titleId} className={part("title")}>
          {text.signInTitle}
        </h2>
      </div>
      <ul className={part("providerList")}>
        {publicConfig.providers.map((provider, index) => (
          <li key={provider.id}>
            <SignInButton provider={provider.id} redirect={redirect} className={part("providerButton")}>
              <ProviderTile index={index} label={provider.label} />
              <span>{signInWithText(localization, text, provider)}</span>
              <Icon name="chevronRight" size={14} />
            </SignInButton>
          </li>
        ))}
      </ul>
    </div>
  );
}
