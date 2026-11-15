// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0029 ARC-0018 ARC-0019 IMP-0064
// The decorative pieces of the styled components (ARC-0019): line icons drawn inline, 16 units square with a 1.5 stroke
// in the current colour, and a provider's tile. Each is hidden from assistive technology, because the text beside it
// names the control, and carries no class: the stylesheet finds it by its data attribute.

import { type ReactNode, useContext } from "react";
import { AuthContext } from "../provider/index.js";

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
  alertTriangle: ["M7.13 2.98a1 1 0 0 1 1.74 0l5.2 9.27a1 1 0 0 1-.87 1.5H2.8a1 1 0 0 1-.87-1.5z", "M8 6.5v3", "M8 11.6h.01"],
  building: ["M4.5 2.25h7a1.5 1.5 0 0 1 1.5 1.5v10h-10v-10a1.5 1.5 0 0 1 1.5-1.5z", "M6 5.25h1M9 5.25h1M6 8h1M9 8h1", "M7 13.75v-2.5h2v2.5"],
  updown: ["M5.25 6 8 3.25 10.75 6", "M5.25 10 8 12.75 10.75 10"],
  check: ["M3.25 8.5 6.5 11.5l6.25-7"],
  chevronDown: ["M4 6.25 8 10.25l4-4"],
  sliders: ["M2.75 4.5h6.25M12.25 4.5h1M2.75 11.5h1M7 11.5h6.25", "M10.6 2.9a1.6 1.6 0 1 0 0 3.2a1.6 1.6 0 1 0 0-3.2z", "M5.4 9.9a1.6 1.6 0 1 0 0 3.2a1.6 1.6 0 1 0 0-3.2z"],
  users: ["M6 3a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z", "M1.75 13.25a4.25 4.25 0 0 1 8.5 0", "M10.5 3.2a2.4 2.4 0 0 1 0 4.6", "M12 9.3a4.2 4.2 0 0 1 2.25 3.95"],
  calendar: ["M3.75 3h8.5a1.5 1.5 0 0 1 1.5 1.5v7.75a1.5 1.5 0 0 1-1.5 1.5h-8.5a1.5 1.5 0 0 1-1.5-1.5v-7.75a1.5 1.5 0 0 1 1.5-1.5z", "M2.25 6.5h11.5M5.25 1.75v2.5M10.75 1.75v2.5"],
  ticket: ["M2.25 5.25a1 1 0 0 1 1-1h9.5a1 1 0 0 1 1 1v1.4a1.5 1.5 0 0 0 0 2.7v1.4a1 1 0 0 1-1 1h-9.5a1 1 0 0 1-1-1v-1.4a1.5 1.5 0 0 0 0-2.7z", "M9.75 4.5v1.25M9.75 7.4v1.2M9.75 10.25v1.25"],
  link: ["M6.9 9.1a2.6 2.6 0 0 0 3.7 0l2.1-2.1a2.6 2.6 0 0 0-3.7-3.7l-.7.7", "M9.1 6.9a2.6 2.6 0 0 0-3.7 0L3.3 9a2.6 2.6 0 0 0 3.7 3.7l.7-.7"],
  copy: ["M7 5.25h5a1.75 1.75 0 0 1 1.75 1.75v5a1.75 1.75 0 0 1-1.75 1.75h-5a1.75 1.75 0 0 1-1.75-1.75v-5a1.75 1.75 0 0 1 1.75-1.75z", "M10.75 5.25v-1.5a1.5 1.5 0 0 0-1.5-1.5h-5.5a1.5 1.5 0 0 0-1.5 1.5v5.5a1.5 1.5 0 0 0 1.5 1.5h1.5"],
  image: ["M3.75 2.75h8.5a1.5 1.5 0 0 1 1.5 1.5v7.5a1.5 1.5 0 0 1-1.5 1.5h-8.5a1.5 1.5 0 0 1-1.5-1.5v-7.5a1.5 1.5 0 0 1 1.5-1.5z", "M5.75 5.15a1.1 1.1 0 1 0 0 2.2a1.1 1.1 0 1 0 0-2.2z", "M13.75 10.25 10.5 7.25l-6.25 6"],
  xCircle: ["M8 2.25a5.75 5.75 0 1 0 0 11.5a5.75 5.75 0 1 0 0-11.5z", "M6 6l4 4M10 6l-4 4"],
  // The email-and-password screens (PRD/mockups/REQ-0170.html, REQ-0171.html): the envelope, the open circle of a rule not
  // yet met, showing and hiding a password, and the turned-off mark.
  mail: ["M3.25 3.25h9.5a1.5 1.5 0 0 1 1.5 1.5v6.5a1.5 1.5 0 0 1-1.5 1.5h-9.5a1.5 1.5 0 0 1-1.5-1.5v-6.5a1.5 1.5 0 0 1 1.5-1.5z", "M2.25 4.25 8 8.5l5.75-4.25"],
  circle: ["M8 2.25a5.75 5.75 0 1 0 0 11.5a5.75 5.75 0 1 0 0-11.5z"],
  eye: ["M1.75 8s2.25-4.25 6.25-4.25S14.25 8 14.25 8 12 12.25 8 12.25 1.75 8 1.75 8z", "M8 6a2 2 0 1 0 0 4a2 2 0 1 0 0-4z"],
  eyeOff: ["M6.4 3.95A6.3 6.3 0 0 1 8 3.75C12 3.75 14.25 8 14.25 8a11 11 0 0 1-1.6 2.1", "M10.6 11.6A6 6 0 0 1 8 12.25C4 12.25 1.75 8 1.75 8a11.3 11.3 0 0 1 2.4-2.9", "M6.6 6.6a2 2 0 0 0 2.8 2.8", "M2.25 2.25l11.5 11.5"],
  ban: ["M8 2.25a5.75 5.75 0 1 0 0 11.5a5.75 5.75 0 1 0 0-11.5z", "M3.95 3.95l8.1 8.1"],
  // Two-step sign-in (PRD/mockups/REQ-0189.html, REQ-0190.html): a backup code's key, the shield and its turned-off mark,
  // the download of the codes, the lost-access question and replacing the authenticator.
  key: ["M5.25 8a2.75 2.75 0 1 0 0 5.5a2.75 2.75 0 1 0 0-5.5z", "M7.2 8.8l5.55-5.55", "M10.75 5.25l1.75 1.75", "M12.75 3.25l1 1"],
  shield: ["M8 1.75l5 1.9v3.9c0 3.1-2.1 5.6-5 6.7-2.9-1.1-5-3.6-5-6.7v-3.9z"],
  shieldOff: ["M8 1.75l5 1.9v3.9c0 3.1-2.1 5.6-5 6.7-2.9-1.1-5-3.6-5-6.7v-3.9z", "M2.25 2.25l11.5 11.5"],
  download: ["M8 2.25v8", "M4.75 7.25 8 10.5l3.25-3.25", "M2.75 13h10.5"],
  help: ["M8 2.25a5.75 5.75 0 1 0 0 11.5a5.75 5.75 0 1 0 0-11.5z", "M6.3 6.25a1.75 1.75 0 0 1 3.4.6c0 1.15-1.7 1.55-1.7 2.6", "M8 11.1h.01"],
  refresh: ["M13.25 8a5.25 5.25 0 0 1-9.35 3.3", "M2.75 8a5.25 5.25 0 0 1 9.35-3.3", "M12.5 2v2.75H9.75", "M3.5 14v-2.75h2.75"],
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
 * A provider's tile, chosen by the provider's place in the public config, so the same provider has the same tile on the
 * sign-in card, in the profile, in the confirm-identity dialog and in the admin panel. A provider whose config entry has
 * an icon (review 14 section 15.1) shows it: one <img> per theme with an empty alt, since the text beside the tile names
 * the provider, and the stylesheet shows the one the page's theme picks. Every provider weighs the same (review 14
 * section 15.5), and the icon's shape alone decides how it is drawn (review 15 section 5): "full", such as Google's
 * button square, is the whole tile and fills the box as it is; "square", such as Apple's, brings its own square, which
 * the tile masks to its corner radius and outlines; "mark", the default, such as GitHub's, is drawn at the size of a
 * letter on a plain tile.
 * The icon is only ever an image source. Any other provider shows its glyph on one of three colours, drawn by the
 * stylesheet from the data attribute, so it adds nothing to the button's or row's text.
 */
export function ProviderTile({ index, label }: { readonly index: number; readonly label: string }): ReactNode {
  const icon = useContext(AuthContext)?.publicConfig.providers[index]?.icon;
  if (icon !== undefined) {
    const kind = icon.shape ?? "mark";
    return (
      <span data-evo-tile={kind} aria-hidden="true">
        <img src={icon.light} alt="" data-evo-tile-image={icon.dark === undefined ? "any" : "light"} />
        {icon.dark === undefined ? null : <img src={icon.dark} alt="" data-evo-tile-image="dark" />}
      </span>
    );
  }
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

/** The outlined tile of a way in that is not a provider (a name, an address, a password), drawn as the passkey's is. */
export function OutlineTile({ name }: { readonly name: IconName }): ReactNode {
  return (
    <span data-evo-passkey-tile="" data-evo-outline={name} aria-hidden="true">
      <Icon name={name} />
    </span>
  );
}
