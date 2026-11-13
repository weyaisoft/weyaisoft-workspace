// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019
// SignIn (ARC-0018): a card with a title and one SignInButton per provider in the public config. It renders once the
// provider has loaded and nobody is signed in, and nothing otherwise. Each button shows the provider's tile, its text
// and a chevron (ARC-0019); the tile and the chevron are hidden from assistive technology, so the name is the text.
//
// With passkeys on in the public config and a browser that can use one (ARC-0079, REQ-0135), the list ends with "Sign
// in with a passkey", the same button with the passkey's tile. Whether the browser can is read after mount, so the server
// render and the first browser render agree. Its click runs the passkey sign-in; while the browser shows its own prompt
// the button waits and the provider buttons are held. On success the server has set the session cookies and the browser
// goes to the same place a provider sign-in lands: the redirect prop when it is a relative path, otherwise the page the
// user is on, and the provider reads the new session on that page load. A cancelled prompt returns the card to its normal
// state with nothing more sent; any other failure shows one refusal line on the card.

import { type MouseEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";

import { ROOT_CLASS, usePartClass, useVariablesRef } from "../appearance/index.js";
import { SignInButton } from "../controls/index.js";
import { navigation } from "../controls/navigate.js";
import { currentRedirect, isRelativeRedirect } from "../controls/redirect.js";
import { signInWithText, useLocalization } from "../localization/index.js";
import { signInWithPasskey } from "../passkeys/api.js";
import { passkeysSupported } from "../passkeys/webauthn.js";
import { useAuthContext } from "../provider/index.js";
import { Icon, PasskeyTile, ProviderTile } from "./icons.js";

export interface SignInProps {
  /** Where to land after signing in, passed to each provider button. Default: the page the user is on. */
  readonly redirect?: string;
}

type PasskeyState = "idle" | "waiting" | "refused";

export function SignIn({ redirect }: SignInProps): ReactNode {
  const { isLoaded, isSignedIn, publicConfig, localization } = useAuthContext();
  const part = usePartClass();
  const text = useLocalization();
  const rootRef = useVariablesRef();
  const titleId = useId();
  const [supported, setSupported] = useState(false);
  const [state, setState] = useState<PasskeyState>("idle");
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    setSupported(passkeysSupported());
    return () => {
      mounted.current = false;
    };
  }, []);

  if (!isLoaded || isSignedIn) return null;
  const waiting = state === "waiting";
  const offerPasskey = publicConfig.passkeys && supported;

  const startPasskey = (): void => {
    if (waiting) return;
    setState("waiting");
    void signInWithPasskey(publicConfig.basePath).then((result) => {
      if (!mounted.current) return;
      if (result.ok) {
        // The button keeps waiting until the browser leaves.
        const target = redirect !== undefined && isRelativeRedirect(redirect) ? redirect : (currentRedirect() ?? "/");
        navigation.assign(target);
        return;
      }
      setState(result.error === "cancelled" ? "idle" : "refused");
    });
  };

  // A provider's sign-in is held while the browser shows the passkey prompt.
  const holdWhileWaiting = (event: MouseEvent<HTMLButtonElement>): void => {
    if (waiting) event.preventDefault();
  };

  return (
    <div ref={rootRef} className={`${ROOT_CLASS} ${part("card")}`} role="group" aria-labelledby={titleId}>
      <div className={part("header")}>
        <h2 id={titleId} className={part("title")}>
          {text.signInTitle}
        </h2>
      </div>
      {state === "refused" ? (
        <p role="alert" className={part("message")} data-evo-refusal="">
          <Icon name="alertCircle" />
          <span>{text.passkeySignInFailed}</span>
        </p>
      ) : null}
      <ul className={part("providerList")}>
        {publicConfig.providers.map((provider, index) => (
          <li key={provider.id}>
            <SignInButton provider={provider.id} redirect={redirect} className={part("providerButton")} aria-disabled={waiting ? true : undefined} onClick={holdWhileWaiting}>
              <ProviderTile index={index} label={provider.label} />
              <span>{signInWithText(localization, text, provider)}</span>
              <Icon name="chevronRight" size={14} />
            </SignInButton>
          </li>
        ))}
        {offerPasskey ? (
          <li>
            <button type="button" className={part("providerButton")} aria-disabled={waiting ? true : undefined} aria-busy={waiting ? true : undefined} onClick={startPasskey}>
              <PasskeyTile />
              <span>{waiting ? text.passkeyWaiting : text.signInWithPasskey}</span>
              <Icon name={waiting ? "spinner" : "chevronRight"} size={14} />
            </button>
          </li>
        ) : null}
      </ul>
      {waiting ? (
        <p role="status" className={part("notice")} data-evo-wait-note="">
          <Icon name="info" />
          <span>{text.passkeyWaitNote}</span>
        </p>
      ) : null}
    </div>
  );
}
