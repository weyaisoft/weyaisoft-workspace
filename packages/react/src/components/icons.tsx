// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0029 ARC-0018 ARC-0019 IMP-0064
// The decorative pieces of the styled components (ARC-0019): line icons drawn inline, 16 units square with a 1.5 stroke
// in the current colour, and a provider's tile. Each is hidden from assistive technology, because the text beside it
// names the control, and carries no class: the stylesheet finds it by its data attribute.

import type { ReactNode } from "react";

const PATHS = {
  user: ["M8 2.5a2.75 2.75 0 1 0 0 5.5a2.75 2.75 0 1 0 0-5.5z", "M2.75 13.75a5.25 5.25 0 0 1 10.5 0"],
  logOut: ["M6.25 2.25h-2.5a1.5 1.5 0 0 0-1.5 1.5v8.5a1.5 1.5 0 0 0 1.5 1.5h2.5", "M6.5 8h7.25", "M10.5 4.75 13.75 8l-3.25 3.25"],
  chevronRight: ["M6.25 3.75 10.5 8l-4.25 4.25"],
  close: ["M4.25 4.25l7.5 7.5M11.75 4.25l-7.5 7.5"],
  trash: ["M2.75 4.25h10.5", "M6.25 4.25v-1.5h3.5v1.5", "M4 4.25l.6 8.4a1.25 1.25 0 0 0 1.25 1.1h4.3a1.25 1.25 0 0 0 1.25-1.1l.6-8.4", "M6.75 7v4M9.25 7v4"],
  laptop: ["M4 3.25h8a1.25 1.25 0 0 1 1.25 1.25v4.5a1.25 1.25 0 0 1-1.25 1.25h-8a1.25 1.25 0 0 1-1.25-1.25v-4.5a1.25 1.25 0 0 1 1.25-1.25z", "M1.25 12.75h13.5"],
  phone: ["M6.25 1.75h3.5a1.75 1.75 0 0 1 1.75 1.75v9a1.75 1.75 0 0 1-1.75 1.75h-3.5a1.75 1.75 0 0 1-1.75-1.75v-9a1.75 1.75 0 0 1 1.75-1.75z", "M7.25 11.75h1.5"],
  passkey: ["M6.25 2.5a2.75 2.75 0 1 0 0 5.5a2.75 2.75 0 1 0 0-5.5z", "M1.75 13.75a4.5 4.5 0 0 1 7.5-3.35", "M12 6.4a1.85 1.85 0 1 0 0 3.7a1.85 1.85 0 1 0 0-3.7z", "M12 10.1v4.15", "M12 12.6h1.4"],
  plus: ["M8 3.25v9.5M3.25 8h9.5"],
  spinner: ["M8 2.25a5.75 5.75 0 1 1-5.75 5.75"],
  shieldCheck: ["M8 1.75l5 1.9v3.9c0 3.1-2.1 5.6-5 6.7-2.9-1.1-5-3.6-5-6.7v-3.9z", "M5.75 8.1l1.6 1.6 2.9-3.1"],
  lock: ["M4.5 7h7a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5h-7a1.5 1.5 0 0 1-1.5-1.5v-4a1.5 1.5 0 0 1 1.5-1.5z", "M5.25 7V5a2.75 2.75 0 0 1 5.5 0v2"],
  checkCircle: ["M8 2.25a5.75 5.75 0 1 0 0 11.5a5.75 5.75 0 1 0 0-11.5z", "M5.5 8.25l1.75 1.75 3.25-3.5"],
  info: ["M8 2.25a5.75 5.75 0 1 0 0 11.5a5.75 5.75 0 1 0 0-11.5z", "M8 7.5v3.25", "M8 5.25h.01"],
  alertCircle: ["M8 2.25a5.75 5.75 0 1 0 0 11.5a5.75 5.75 0 1 0 0-11.5z", "M8 5v3.5", "M8 10.9h.01"],
} as const;

export type IconName = keyof typeof PATHS;

/** A line icon, hidden from assistive technology. size is in CSS pixels. */
export function Icon({ name, size = 16 }: { readonly name: IconName; readonly size?: number }): ReactNode {
  return (
    <svg data-evo-icon={name} viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** The first character of a provider's label, upper-cased, shown on its tile; "" for a blank label. */
export function tileGlyph(label: string): string {
  return ([...label.trim()][0] ?? "").toLocaleUpperCase();
}

/**
 * A provider's tile: its glyph on one of three colours, chosen by the provider's place in the public config, so the same
 * provider has the same tile on the sign-in card and in the profile. The glyph is drawn by the stylesheet from the data
 * attribute, so it adds nothing to the button's or row's text.
 */
export function ProviderTile({ index, label }: { readonly index: number; readonly label: string }): ReactNode {
  const tone = index < 0 ? 1 : (index % 3) + 1;
  return <span data-evo-tile={tone} data-evo-glyph={tileGlyph(label)} aria-hidden="true" />;
}

/** The tile that stands for a passkey as a way to sign in: an outlined square with the passkey icon, never a provider colour. */
export function PasskeyTile(): ReactNode {
  return (
    <span data-evo-passkey-tile="" aria-hidden="true">
      <Icon name="passkey" />
    </span>
  );
}
