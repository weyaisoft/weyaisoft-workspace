// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043
// The two unstyled buttons (ARC-0018): SignInButton starts a provider's sign-in by a top-level navigation, and
// SignOutButton calls the provider's signOut. Both render a plain <button type="button"> with the caller's attributes
// and set no style of their own.

import { type ComponentPropsWithoutRef, type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react";

import { signInWithText, useLocalization } from "../localization/index.js";
import { useAuthContext } from "../provider/index.js";
import { navigation } from "./navigate.js";
import { currentRedirect } from "./redirect.js";

type ButtonAttributes = Omit<ComponentPropsWithoutRef<"button">, "type">;

export interface SignInButtonProps extends ButtonAttributes {
  /** A provider id from the public config. It may be left out only when the config lists exactly one provider. */
  readonly provider?: string;
  /** Where to land after signing in. Default: the page the user is on, when its path and query are a safe relative path. */
  readonly redirect?: string;
}

/** A button that, on click, navigates the browser to {basePath}/{provider}/start?redirect=…. */
export function SignInButton({ provider, redirect, children, onClick, ...rest }: SignInButtonProps): ReactNode {
  const { publicConfig, localization } = useAuthContext();
  const text = useLocalization();
  const { providers, basePath } = publicConfig;
  let chosen;
  if (provider === undefined) {
    if (providers.length !== 1) throw new Error("SignInButton: provider can be left out only when the public config lists exactly one provider");
    chosen = providers[0];
  } else {
    chosen = providers.find((listed) => listed.id === provider);
    if (chosen === undefined) throw new Error(`SignInButton: provider "${provider}" is not in the public config`);
  }
  const { id, label } = chosen as { readonly id: string; readonly label: string };

  const handleClick = (event: MouseEvent<HTMLButtonElement>): void => {
    onClick?.(event);
    if (event.defaultPrevented) return;
    // Worked out here, not at render, so the server render and the first browser render agree.
    const target = redirect ?? currentRedirect();
    const query = target === null ? "" : `?redirect=${encodeURIComponent(target)}`;
    navigation.assign(`${basePath}/${id}/start${query}`);
  };

  return (
    <button {...rest} type="button" onClick={handleClick}>
      {children ?? signInWithText(localization, text, { id, label })}
    </button>
  );
}

export interface SignOutButtonProps extends ButtonAttributes {
  /** Called with the error when signing out fails; the button is enabled again. */
  readonly onError?: (error: unknown) => void;
}

/** A button that calls the provider's signOut. It is disabled while the call is in flight. */
export function SignOutButton({ children, onClick, onError, disabled, ...rest }: SignOutButtonProps): ReactNode {
  const { signOut } = useAuthContext();
  const text = useLocalization();
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const handleClick = (event: MouseEvent<HTMLButtonElement>): void => {
    onClick?.(event);
    if (event.defaultPrevented || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    signOut().then(
      () => {
        inFlight.current = false;
        if (mounted.current) setPending(false);
      },
      (error: unknown) => {
        inFlight.current = false;
        if (mounted.current) setPending(false);
        onError?.(error);
      },
    );
  };

  return (
    <button {...rest} type="button" disabled={pending || disabled} onClick={handleClick}>
      {children ?? text.signOut}
    </button>
  );
}
