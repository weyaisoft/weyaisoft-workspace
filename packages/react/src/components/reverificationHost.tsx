// SPDX-License-Identifier: MIT
// The confirm-identity dialog for an app's own actions (ARC-0121, REQ-0187; review 16 section 14 point 21 and section 17
// point 11). AuthProvider renders this host once and provides ReverificationHostContext through it, so an app that
// wraps an action with useReverification(fn, { title?, description? }) adds no component of its own.
//
// When asked, the host opens the existing confirm-identity dialog with the app's title and description, shown as plain
// text, or the defaults from the localization. It offers what the signed-in person has, read from GET /me and the
// passkey list when it opens: for a person with an authenticator, a passkey, the authenticator code and a backup code,
// and nothing else; otherwise a passkey, the password, the provider and an emailed code, as the profile does. A
// confirmation in place settles the request: the access token a code confirmation answered is handed to the token
// manager, and otherwise the token is refreshed, so the action's next call carries the new confirmation time. Closing
// the dialog settles it unconfirmed. One request at a time: a second while the dialog is open is answered unconfirmed.
//
// A provider goes through its round trip and comes back to this page with evo_reverified=app; the page has been left, so
// the action is not tried again by itself. Back on the page, signed in, the host removes the marker and refreshes the
// token, so it carries the new confirmation time when the person clicks again.

import { type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";

import { ROOT_CLASS, usePartClass, useVariablesRef } from "../appearance/index.js";
import { navigation } from "../controls/navigate.js";
import { usePasskeys, useUser } from "../hooks/index.js";
import { type ReverificationHost, ReverificationHostContext, type ReverificationRequest } from "../hooks/useReverification.js";
import { formatMessage, useLocalization } from "../localization/index.js";
import { passkeysSupported } from "../passkeys/webauthn.js";
import { useAuthContext } from "../provider/index.js";
import { TokenAnswerContext } from "../provider/tokenAnswer.js";
import { Dialog } from "./dialog.js";
import { Icon } from "./icons.js";
import { hasAnyMethod, identityMethods, useIdentityConfirm } from "./identityConfirm.js";
import { readMarkers, removeMarkers, returnPathWith, reverifyProvider, reverifyUrl } from "./reverify.js";
import { useAppName } from "./secondFactorParts.js";

/** The evo_reverified value of an app's own action coming back from a provider. */
export const APP_REVERIFY_MARKER = "app";

interface Entry {
  readonly request: ReverificationRequest;
  readonly resolve: (confirmed: boolean) => void;
}

/** Provides the host to everything below it and renders the dialog while a request is open. */
export function ReverificationDialogHost({ children }: { readonly children?: ReactNode }): ReactNode {
  const { isLoaded, isSignedIn, getToken } = useAuthContext();
  const current = useRef<Entry | null>(null);
  const [open, setOpen] = useState<Entry | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const checkedReturn = useRef(false);

  const host = useCallback<ReverificationHost>((request) => {
    if (current.current !== null) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const entry: Entry = { request, resolve };
      current.current = entry;
      returnFocus.current = typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null);
      setOpen(entry);
    });
  }, []);

  // A confirmation is answered after the commit that closes the dialog, not at once: by then everything below that reads
  // the new token has done so (the Convex bridge has handed Convex the token with the new confirmation time), so the
  // action's next call carries it.
  const confirmed = useRef<((value: boolean) => void)[]>([]);
  const [closed, setClosed] = useState(0);
  useEffect(() => {
    for (const resolve of confirmed.current.splice(0)) resolve(true);
  }, [closed]);

  const settle = useCallback((wasConfirmed: boolean) => {
    const entry = current.current;
    current.current = null;
    setOpen(null);
    if (entry === null) return;
    if (!wasConfirmed) {
      entry.resolve(false);
      return;
    }
    confirmed.current.push(entry.resolve);
    setClosed((count) => count + 1);
  }, []);

  // Back from a provider's confirmation for an app's action: the token is refreshed once, signed in, so it carries the
  // new confirmation time. Signed out, the provider removes the marker itself.
  useEffect(() => {
    if (!isLoaded || !isSignedIn || checkedReturn.current) return;
    checkedReturn.current = true;
    if (readMarkers(window.location.search).reverified !== APP_REVERIFY_MARKER) return;
    removeMarkers();
    void getToken({ force: true }).catch(() => null);
  }, [isLoaded, isSignedIn, getToken]);

  // Signing out or a change of user closes the dialog unconfirmed.
  useEffect(() => {
    if (!isSignedIn && current.current !== null) settle(false);
  }, [isSignedIn, settle]);

  return (
    <ReverificationHostContext.Provider value={host}>
      {children}
      {open !== null && isSignedIn ? <HostDialog request={open.request} returnFocus={returnFocus} onSettle={settle} /> : null}
    </ReverificationHostContext.Provider>
  );
}

function HostDialog({
  request,
  returnFocus,
  onSettle,
}: {
  readonly request: ReverificationRequest;
  readonly returnFocus: { current: HTMLElement | null };
  readonly onSettle: (confirmed: boolean) => void;
}): ReactNode {
  const { getToken, publicConfig } = useAuthContext();
  const accept = useContext(TokenAnswerContext);
  const part = usePartClass();
  const text = useLocalization();
  const rootRef = useVariablesRef();
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const app = useAppName(publicConfig.appName);
  const { user } = useUser();
  const passkeys = usePasskeys();
  const [supported, setSupported] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    setSupported(passkeysSupported());
    return () => {
      mounted.current = false;
    };
  }, []);

  const accounts = user?.accounts;
  const loaded = accounts !== undefined && (!publicConfig.passkeys || passkeys.isLoaded);
  const providerId = reverifyProvider(accounts, publicConfig);
  const providerIndex = providerId === null ? -1 : publicConfig.providers.findIndex((provider) => provider.id === providerId);
  const methods = identityMethods({
    accounts,
    // A leftover factor restricts nothing while two-step sign-in is off (review 16 section 17 point 13).
    authenticator: publicConfig.secondFactor?.enabled === true && user?.secondFactor?.authenticator === true,
    passkey: publicConfig.passkeys && supported && passkeys.passkeys.length > 0,
    emailAuth: publicConfig.emailAuth,
    provider: providerId === null ? null : { label: publicConfig.providers[providerIndex]?.label ?? providerId, index: providerIndex },
  });

  const confirm = useIdentityConfirm({
    methods,
    intro: request.description ?? formatMessage(text.reverifyBody, { app }),
    getToken,
    basePath: publicConfig.basePath,
    reverifyWithPasskey: passkeys.reverify,
    onConfirmed: (_via, accessToken) => {
      setFinishing(true);
      // The answered token carries the new confirmation time; without one, a refresh fetches it.
      const adopted = accessToken !== null && accept !== null && accept(accessToken);
      const ready = adopted ? Promise.resolve() : getToken({ force: true }).then(() => undefined, () => undefined);
      void ready.then(() => {
        if (mounted.current) onSettle(true);
      });
    },
    onProvider: () => {
      const { pathname, search } = window.location;
      const back = providerId === null ? null : returnPathWith(pathname, search, APP_REVERIFY_MARKER, false);
      const url = providerId === null || back === null ? null : reverifyUrl(publicConfig, providerId, back);
      if (url === null) setUnavailable(true);
      else navigation.assign(url);
    },
  });

  const close = (): void => {
    if (confirm.busy || finishing) return;
    onSettle(false);
  };

  return (
    <div ref={rootRef} className={ROOT_CLASS} data-evo-dialog-host="">
      <Dialog
        compact
        icon={
          <span data-evo-tone="accent">
            <Icon name="shieldCheck" size={18} />
          </span>
        }
        title={request.title ?? text.reverifyTitle}
        onClose={close}
        returnFocus={returnFocus}
        initialFocus={cancelRef}
        footer={
          <>
            {confirm.footerStart}
            <button ref={cancelRef} type="button" className={part("cancelButton")} onClick={close}>
              {text.cancel}
            </button>
            {confirm.footerEnd}
          </>
        }
      >
        {loaded ? confirm.body : <p className={part("notice")}>{text.loading}</p>}
        {unavailable || (loaded && !hasAnyMethod(methods)) ? (
          <p role="alert" className={part("message")}>
            {text.accountActionUnavailable}
          </p>
        ) : null}
      </Dialog>
    </div>
  );
}
