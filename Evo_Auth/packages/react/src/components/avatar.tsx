// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019
// The user's picture, or initials from the name when there is no picture or it fails to load. A picture is shown only
// from an https:// address, without a referrer, and with an empty alt: the control or heading beside it names the user.

import { type ReactNode, useState } from "react";

import { usePartClass } from "../appearance/index.js";

/** Up to two letters: the first of the first word and the first of the last, upper-cased; "" for a blank name. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/u).filter((word) => word !== "");
  if (words.length === 0) return "";
  const firstLetter = (word: string): string => [...word][0] ?? "";
  const head = firstLetter(words[0] as string);
  const tail = words.length > 1 ? firstLetter(words[words.length - 1] as string) : "";
  return `${head}${tail}`.toLocaleUpperCase();
}

/** One of eight colour pairs for the initials, from a hash of the name, so a person keeps the same colour. */
export function avatarHue(name: string): number {
  let hash = 0;
  for (const character of name) hash = (hash * 31 + (character.codePointAt(0) as number)) >>> 0;
  return (hash % 8) + 1;
}

export interface AvatarProps {
  readonly name: string;
  readonly picture: string | null;
}

export function Avatar({ name, picture }: AvatarProps): ReactNode {
  const part = usePartClass();
  // The address that failed to load; a new address is tried again.
  const [failed, setFailed] = useState<string | null>(null);
  const shown = picture !== null && picture.startsWith("https://") && picture !== failed ? picture : null;
  const letters = initials(name);
  return (
    <span className={part("avatar")} data-evo-hue={avatarHue(name)} aria-hidden="true">
      {shown !== null ? (
        <img className={part("avatarImage")} src={shown} alt="" referrerPolicy="no-referrer" onError={() => setFailed(shown)} />
      ) : letters !== "" ? (
        <span className={part("avatarInitials")}>{letters}</span>
      ) : (
        <svg className={part("avatarInitials")} viewBox="0 0 16 16" width="16" height="16" focusable="false">
          <circle cx="8" cy="5.5" r="2.75" fill="currentColor" />
          <path d="M2.75 14a5.25 5.25 0 0 1 10.5 0z" fill="currentColor" />
        </svg>
      )}
    </span>
  );
}
