// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0043 REQ-0047 REQ-0090 ARC-0017 IMP-0018
// <AuthProvider initialState publicConfig appearance localization> (ARC-0017). It checks its data props once, when it
// mounts, and renders from the token manager's state. Render reads nothing from window, document or navigator, so the
// same tree renders on a server and hydrates without a mismatch; the manager starts in an effect.
//
// It also renders the confirm-identity dialog's host once (review 16 section 17 point 11), so useReverification needs no
// component from the app, and lets its own screens hand the manager a token a reverify route answered.

import { type ReactNode, createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { checkInitialState, checkPublicConfig } from "./config.js";
import { ReverificationDialogHost } from "../components/reverificationHost.js";
import { ConfirmationTimeContext } from "./confirmation.js";
import { TokenManager } from "./manager.js";
import { OrganizationChangesContext, createOrganizationChanges } from "./organizationChanges.js";
import { TokenAnswerContext } from "./tokenAnswer.js";
import type { Appearance, AuthContextValue, InitialState, Localization, PublicConfig } from "./types.js";

export interface AuthProviderProps {
  /** What getAuth returned for this request. Leave it out for a page rendered only in the browser. */
  readonly initialState?: InitialState;
  readonly publicConfig: PublicConfig;
  readonly appearance?: Appearance;
  readonly localization?: Localization;
  readonly children?: ReactNode;
}

/** The provider's context; null outside a provider. Hooks read it through useAuthContext. */
export const AuthContext = createContext<AuthContextValue | null>(null);
AuthContext.displayName = "EvoAuthContext";

export function AuthProvider({ initialState, publicConfig, appearance, localization, children }: AuthProviderProps): ReactNode {
  // Checked once: later changes to these two props are not read.
  const [manager] = useState(() => new TokenManager(checkPublicConfig(publicConfig), checkInitialState(initialState)));
  const [organizationChanges] = useState(createOrganizationChanges);
  const snapshot = useSyncExternalStore(manager.subscribe, manager.getSnapshot, manager.getServerSnapshot);

  useEffect(() => {
    manager.start();
    return manager.stop;
  }, [manager]);

  const value = useMemo<AuthContextValue>(
    () => ({
      isLoaded: snapshot.isLoaded,
      isSignedIn: snapshot.isSignedIn,
      userId: snapshot.userId,
      sessionId: snapshot.sessionId,
      user: snapshot.user,
      identityChanged: snapshot.identityChanged,
      signingOut: snapshot.signingOut,
      organization: snapshot.organization,
      setActiveOrganization: manager.setActiveOrganization,
      getToken: manager.getToken,
      signOut: manager.signOut,
      markSigningOut: manager.markSigningOut,
      publicConfig: manager.config,
      appearance,
      localization,
    }),
    [snapshot, manager, appearance, localization],
  );

  return (
    <AuthContext.Provider value={value}>
      <TokenAnswerContext.Provider value={manager.acceptAnswered}>
        <ConfirmationTimeContext.Provider value={snapshot.verifiedAt}>
          <OrganizationChangesContext.Provider value={organizationChanges}>
            <ReverificationDialogHost>{children}</ReverificationDialogHost>
          </OrganizationChangesContext.Provider>
        </ConfirmationTimeContext.Provider>
      </TokenAnswerContext.Provider>
    </AuthContext.Provider>
  );
}

/** The provider's context value; throws when called outside an <AuthProvider>. */
export function useAuthContext(): AuthContextValue {
  const value = useContext(AuthContext);
  if (value === null) throw new Error("@evo-auth/react: this hook or component must be rendered inside <AuthProvider>");
  return value;
}
