// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0043 REQ-0047 REQ-0090 ARC-0017 IMP-0018
// The shapes the provider takes and gives (ARC-0017, REQ-0027, REQ-0047). They are declared in the React package,
// structurally equal to what @evo-auth/core produces, so the browser bundle imports nothing from core.

/** The signed-in user, from the access token's claims: sub, name and picture. picture is null when the token has none. */
export interface AuthUser {
  readonly id: string;
  readonly name: string;
  readonly picture: string | null;
}

/** getAuth's signed-in state: the page renders signed in with the access token the server already verified. */
export interface SignedInInitialState {
  readonly state: "signed-in";
  readonly accessToken: string;
  /** The token's exp times 1000. The provider schedules from the token's own exp claim, not from this field. */
  readonly expiresAt: number;
  readonly user: AuthUser;
}

/** getAuth's signed-out state. */
export interface SignedOutInitialState {
  readonly state: "signed-out";
}

/**
 * getAuth's handshake state. The app answers it with a 307 and never renders a page for it; a provider given one
 * starts exactly as it does from the signed-out state.
 */
export interface HandshakeInitialState {
  readonly state: "handshake";
}

/** What getAuth returns, passed to <AuthProvider initialState>. Leave it out for a page rendered only in the browser. */
export type InitialState = SignedInInitialState | SignedOutInitialState | HandshakeInitialState;

/** A sign-in provider as the browser sees it: its id, its button label and, when it has one, its tile picture. */
export interface PublicProvider {
  readonly id: string;
  readonly label: string;
  /**
   * The picture on the provider's tile in place of its first letter: `light` for a light theme and `dark`, when given,
   * for a dark one. Each is a data:image/svg+xml or data:image/png URI of at most 8192 characters, only ever an image
   * source. Absent when the server sends none, an older server included.
   */
  readonly icon?: PublicProviderIcon;
}

/** A provider's tile picture, as core's ProviderIcon. */
export interface PublicProviderIcon {
  readonly light: string;
  readonly dark?: string;
  /**
   * How the tile draws the picture, as core's ProviderIcon.shape: "full" when the picture is the whole tile, drawn as it
   * is; "square" when the artwork brings its own square inside a margin, drawn filling the tile, masked and outlined;
   * absent, or "mark", for a mark on a plain tile.
   */
  readonly shape?: "mark" | "square" | "full";
}

/** The part of the config the browser receives (ARC-0018): nothing secret and nothing the provider does not use. */
export interface PublicConfig {
  /** The path the auth routes are mounted under, such as /api/auth. */
  readonly basePath: string;
  readonly signInUrl: string;
  readonly afterSignOutUrl: string;
  /** The uat cookie's name, such as __Host-evo_uat. */
  readonly uatCookieName: string;
  /** The loop-guard marker's query parameter name, such as evo_hs (ARC-0027). */
  readonly loopGuardParam: string;
  readonly providers: readonly PublicProvider[];
  /** True when the server has passkeys switched on (ARC-0073); false when it says otherwise or, being older, says nothing. */
  readonly passkeys: boolean;
  /**
   * True when the server lets a new person sign up with an email address and a passkey (passkeys.signUp, ARC-0125); false
   * when it says otherwise or, being older, says nothing.
   */
  readonly passkeySignUp: boolean;
  /**
   * True when the server lets a person sign in with a username and choose one in the profile (usernames.enabled,
   * ARC-0134); false when it says otherwise or, being older, says nothing.
   */
  readonly usernames: boolean;
  /**
   * Whether the server has organisations switched on, and each role's key and label in the config's order (ARC-0090).
   * Off, with no roles, when the server says so or, being older, says nothing. No permission list: the routes decide.
   */
  readonly organizations: PublicOrganizations;
  /**
   * Which ways of signing in by email the server has switched on (review 15 section 2): a password, a code to type, a
   * link to open, and whether an unknown address may sign up. All false when the server says so or, being older, says
   * nothing.
   */
  readonly emailAuth: PublicEmailAuth;
  /**
   * The password rules (review 15 section 5): the fewest characters a password may have (a whole number from 8 to 128) and
   * whether new passwords are checked against known breaches. Present only while emailAuth.password is true. Absent when
   * passwords are off or the server, being older, says nothing; the screens then use 15 and show no breach line.
   */
  readonly password?: PublicPassword;
  /**
   * True when the server can send email (email.sender is configured), so the invitation forms offer an address to send
   * the link to. False when the server says otherwise or, being older, says nothing.
   */
  readonly emailDelivery: boolean;
  /**
   * Two-step sign-in (REQ-0188): whether people may turn it on for themselves, and whether everyone must. The server
   * sends it only while it is enabled, so it is absent when two-step sign-in is off or the server, being older, says
   * nothing.
   */
  readonly secondFactor?: PublicSecondFactor;
  /**
   * The app's name, the server's appName setting, for the title of the page a sign-in link opens. Null when the server
   * has none or, being older, says nothing; the page then shows its host name.
   */
  readonly appName: string | null;
}

/** The two-step sign-in settings the browser receives. */
export interface PublicSecondFactor {
  readonly enabled: boolean;
  readonly required: boolean;
}

/** The password rules the browser receives. */
export interface PublicPassword {
  readonly minLength: number;
  readonly breachCheck: boolean;
}

/** The email sign-in settings the browser receives: the booleans only. */
export interface PublicEmailAuth {
  readonly password: boolean;
  readonly code: boolean;
  readonly link: boolean;
  readonly signUp: boolean;
}

/** An organisation role as the browser sees it: its key and the label people see. */
export interface PublicRole {
  readonly key: string;
  readonly label: string;
}

/** The organisations part of the public config. */
export interface PublicOrganizations {
  readonly enabled: boolean;
  readonly roles: readonly PublicRole[];
}

/**
 * The styled components' appearance option (ARC-0019), carried in context untouched. classNames maps a component's
 * named part (card, header, providerButton, avatar, menu, menuItem, dialog, sessionRow and the rest) to a class added
 * beside the default; variables sets the --evo-* CSS variables after mount.
 */
export interface Appearance {
  readonly classNames?: Readonly<Record<string, string>>;
  readonly variables?: Readonly<Record<`--evo-${string}`, string>>;
}

/**
 * Text overrides for the components, by key, merged over the English defaults so a partial override works
 * (REQ-0067). Carried in context untouched; the components define the keys. signInWith.{provider id}, such as
 * signInWith.github, sets one provider's sign-in button text and leaves the others on signInWith with their own label.
 */
export type Localization = Readonly<Record<string, string>>;

/** getToken's option. force starts a refresh, through the same lock, and waits for it. */
export interface GetTokenOptions {
  readonly force?: boolean;
}

/** The active organisation as the access token names it (its o claim): the organisation's id and slug, and the user's role key. */
export interface TokenOrganization {
  readonly id: string;
  readonly slug: string;
  readonly role: string;
}

/**
 * What setting the active organisation came to. ok: the server answered a token carrying it, now held. not_found: no
 * such organisation, or the user is not a live member; nothing changed. rate_limited: try again later. refused: any
 * other answer, none, or nobody signed in.
 */
export type SetActiveOutcome = { readonly ok: true } | { readonly ok: false; readonly error: "not_found" | "rate_limited" | "refused" };

/** What the provider puts in context for the hooks and components. */
export interface AuthContextValue {
  /** False only while a page with no initialState is still finding out whether it is signed in. */
  readonly isLoaded: boolean;
  readonly isSignedIn: boolean;
  readonly userId: string | null;
  readonly sessionId: string | null;
  readonly user: AuthUser | null;
  /**
   * True once this tab's own refresh answered with another user's token, because another tab signed in as someone
   * else. The token was discarded and the tab is signed out. It stays true until the page loads again; the provider
   * never navigates or reloads because of it, so the app decides, for example by reloading.
   */
  readonly identityChanged: boolean;
  /**
   * True once this tab's own signOut() has had its 200, or UserProfile's account deletion has, and the tab is navigating
   * to afterSignOutUrl, until the page unloads. False for every other way into signed out: another tab's sign-out, a 401, an identity change, a failed sign-out
   * and "Sign out everywhere". A component that reacts to sign-out leaves this tab's own navigation alone while it is
   * true (ARC-0151).
   */
  readonly signingOut: boolean;
  /** The active organisation from the held token's o claim; null when signed out or none is active (ARC-0090). */
  readonly organization: TokenOrganization | null;
  /**
   * Sets this session's active organisation (null for none) through POST {basePath}/organizations/active; the token it
   * answers replaces the held one. useOrganizationList's setActive calls it.
   */
  setActiveOrganization(organizationId: string | null): Promise<SetActiveOutcome>;
  /**
   * The current access token, or null when signed out. It waits for a refresh in flight when the token is within
   * 30 seconds of expiry, and never rejects for a transient failure while a valid token is held. Signed out, force
   * refreshes only when a sign-in finished on this page without a page load (uat names a new session).
   */
  getToken(options?: GetTokenOptions): Promise<string | null>;
  /** POST {basePath}/signout, then navigate to afterSignOutUrl. Rejects, changing nothing, if the server did not answer 200. */
  signOut(): Promise<void>;
  /**
   * @internal For this package's own screens, not on useAuth: sets signingOut before a screen signs this tab out and
   * navigates to afterSignOutUrl itself (UserProfile's account deletion, review 19 section 16 R3).
   */
  markSigningOut(): void;
  readonly publicConfig: PublicConfig;
  readonly appearance: Appearance | undefined;
  readonly localization: Localization | undefined;
}
