// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019
// UserButton (ARC-0018): the user's avatar as a menu button with two items, the profile and sign out, following the
// WAI-ARIA menu-button pattern. Enter, Space and ArrowDown open the menu on its first item and ArrowUp on its last; the
// arrows cycle, Home and End jump, Escape closes it and gives focus back to the button, Tab and a click outside close it.
// The profile opens UserProfile in a modal dialog. Name and picture come from the context: it makes no request itself.

import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { ROOT_CLASS, usePartClass, useVariablesRef } from "../appearance/index.js";
import { formatMessage, useLocalization } from "../localization/index.js";
import { useAuthContext } from "../provider/index.js";
import { Avatar } from "./avatar.js";
import { Dialog } from "./dialog.js";
import { ProfileHostContext } from "./host.js";
import { Icon, type IconName } from "./icons.js";
import { useIdentity } from "./identity.js";
import { readMarkers, removeMarkers } from "./reverify.js";
import { accountAction } from "./reverify.js";
import { UserProfile } from "./userProfile.js";

/** UserButton takes no props; its look comes from the provider's appearance and its text from the localization. */
export type UserButtonProps = Record<string, never>;

type Opening = "first" | "last";

/**
 * Renders the menu button for the signed-in user, keyed by the user id, so an open menu, an open profile dialog or a
 * message is discarded when the user changes or signs out. Nothing while loading or signed out.
 */
export function UserButton(_props: UserButtonProps): ReactNode {
  const { userId, mayReturn } = useIdentity();
  if (userId === null) return null;
  return <UserButtonBody key={userId} mayReturn={mayReturn} />;
}

function UserButtonBody({ mayReturn }: { readonly mayReturn: boolean }): ReactNode {
  const { user, signOut } = useAuthContext();
  const part = usePartClass();
  const text = useLocalization();
  const variablesRef = useVariablesRef();
  const triggerId = useId();
  const menuId = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  const [profile, setProfile] = useState<{ readonly returned: boolean } | null>(null);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const itemsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const opening = useRef<Opening>("first");
  const signingOut = useRef(false);
  const mounted = useRef(true);
  const checkedReturn = useRef(false);

  const setRoot = useCallback(
    (element: HTMLDivElement | null) => {
      rootRef.current = element;
      variablesRef(element);
    },
    [variablesRef],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Back from reverification started in this menu's dialog: reopen the dialog, whose profile reopens the confirmation.
  // Only the first identity this button knew may act on the markers.
  useEffect(() => {
    if (!mayReturn || checkedReturn.current) return;
    checkedReturn.current = true;
    const markers = readMarkers(window.location.search);
    // Back from a connect or disconnect started in this menu's dialog, or from a completed link: reopen the dialog, whose
    // profile reads those markers, acts on them and removes them from the address (ARC-0048).
    if (markers.profile === "menu" && (accountAction(markers.reverified) !== null || markers.linked === "1")) {
      setProfile({ returned: false });
      return;
    }
    if (markers.reverified !== "delete" || markers.profile !== "menu") return;
    removeMarkers();
    setProfile({ returned: true });
  }, [mayReturn]);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    const items = itemsRef.current.filter((item): item is HTMLButtonElement => item !== null);
    (opening.current === "last" ? items[items.length - 1] : items[0])?.focus();
  }, [menuOpen]);

  // A press outside the button and its menu closes the menu and leaves focus where the press put it.
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: Event): void => {
      const root = rootRef.current;
      if (root !== null && event.target instanceof Node && !root.contains(event.target)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [menuOpen]);

  if (user === null) return null;

  const open = (at: Opening): void => {
    opening.current = at;
    setSignOutFailed(false);
    setMenuOpen(true);
  };

  const closeToTrigger = (): void => {
    setMenuOpen(false);
    triggerRef.current?.focus();
  };

  const openProfile = (): void => {
    setMenuOpen(false);
    setProfile({ returned: false });
  };

  const runSignOut = (): void => {
    closeToTrigger();
    if (signingOut.current) return;
    signingOut.current = true;
    signOut().then(
      () => {
        signingOut.current = false;
      },
      () => {
        signingOut.current = false;
        if (mounted.current) setSignOutFailed(true);
      },
    );
  };

  const actions = [openProfile, runSignOut];

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === "Enter" || event.key === " " || event.key === "ArrowDown") {
      event.preventDefault();
      open("first");
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      open("last");
    }
  };

  // Space activates a button when the key comes up; the key down already acted, so the key up must not click again.
  const swallowSpaceUp = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === " ") event.preventDefault();
  };

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLUListElement>): void => {
    const items = itemsRef.current.filter((item): item is HTMLButtonElement => item !== null);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const focusAt = (at: number): void => items[(at + items.length) % items.length]?.focus();
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        focusAt(index + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        focusAt(index < 0 ? items.length - 1 : index - 1);
        break;
      case "Home":
        event.preventDefault();
        focusAt(0);
        break;
      case "End":
        event.preventDefault();
        focusAt(items.length - 1);
        break;
      case "Escape":
        event.preventDefault();
        closeToTrigger();
        break;
      case "Tab":
        // Focus moves on as Tab would move it from the button; the menu closes behind it.
        setMenuOpen(false);
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        if (index >= 0) actions[index]?.();
        break;
      default:
        break;
    }
  };

  return (
    <div ref={setRoot} className={`${ROOT_CLASS} ${part("userButton")}`}>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        className={part("trigger")}
        aria-label={formatMessage(text.userButtonLabel, { name: user.name })}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? menuId : undefined}
        onClick={() => (menuOpen ? setMenuOpen(false) : open("first"))}
        onKeyDown={handleTriggerKeyDown}
        onKeyUp={swallowSpaceUp}
      >
        <Avatar name={user.name} picture={user.picture} />
      </button>
      {menuOpen ? (
        <ul id={menuId} role="menu" aria-labelledby={triggerId} className={part("menu")} onKeyDown={handleMenuKeyDown} onKeyUp={swallowSpaceUp}>
          {(
            [
              [text.profileTitle, "user"],
              [text.signOut, "logOut"],
            ] as const satisfies readonly (readonly [string, IconName])[]
          ).map(([label, icon], index) => (
            <li key={index} role="none">
              <button
                ref={(element) => {
                  itemsRef.current[index] = element;
                }}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={part("menuItem")}
                onClick={actions[index]}
              >
                <Icon name={icon} />
                {label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {signOutFailed ? (
        <p role="alert" className={part("message")}>
          {text.signOutFailed}
        </p>
      ) : null}
      {profile !== null ? (
        <Dialog title={text.profileTitle} onClose={() => setProfile(null)} returnFocus={triggerRef}>
          <ProfileHostContext.Provider value={profile}>
            <UserProfile />
          </ProfileHostContext.Provider>
        </Dialog>
      ) : null}
    </div>
  );
}
