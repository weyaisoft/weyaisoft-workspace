// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0091 REQ-0098 REQ-0102 ARC-0047 IMP-0062
// The admin page's line icons: the same drawing rules as the other components' (16 units square, a 1.5 stroke in the
// current colour, hidden from assistive technology), kept in the admin entry so their shapes are not in the main bundle.

import type { ReactNode } from "react";

/** One shape of an icon: a path, a circle [cx, cy, r] or a rounded rectangle [x, y, width, height, radius]. */
type Shape = { readonly d: string } | { readonly c: readonly [number, number, number] } | { readonly r: readonly [number, number, number, number, number] };

const ICONS = {
  search: [{ c: [7, 7, 4.25] }, { d: "M10.25 10.25 13.5 13.5" }],
  users: [{ c: [6, 5.5, 2.5] }, { d: "M1.75 13.25a4.25 4.25 0 0 1 8.5 0" }, { d: "M10.5 3.2a2.4 2.4 0 0 1 0 4.6" }, { d: "M12 9.3a4.2 4.2 0 0 1 2.25 3.95" }],
  activity: [{ d: "M1.75 8.5h2.5l1.9-5 3.7 9 1.9-4h2.5" }],
  chevronRight: [{ d: "M6.25 3.75 10.5 8l-4.25 4.25" }],
  chevronLeft: [{ d: "M9.75 3.75 5.5 8l4.25 4.25" }],
  chevronDown: [{ d: "M4 6.25 8 10.25l4-4" }],
  copy: [{ r: [5.25, 5.25, 8.5, 8.5, 1.75] }, { d: "M10.75 5.25v-1.5a1.5 1.5 0 0 0-1.5-1.5h-5.5a1.5 1.5 0 0 0-1.5 1.5v5.5a1.5 1.5 0 0 0 1.5 1.5h1.5" }],
  check: [{ d: "M3.25 8.5 6.5 11.5l6.25-7" }],
  x: [{ d: "M4.25 4.25l7.5 7.5M11.75 4.25l-7.5 7.5" }],
  ban: [{ c: [8, 8, 5.75] }, { d: "M3.95 3.95l8.1 8.1" }],
  trash: [{ d: "M2.75 4.25h10.5" }, { d: "M6.25 4.25v-1.5h3.5v1.5" }, { d: "M4 4.25l.6 8.4a1.25 1.25 0 0 0 1.25 1.1h4.3a1.25 1.25 0 0 0 1.25-1.1l.6-8.4" }, { d: "M6.75 7v4M9.25 7v4" }],
  logIn: [{ d: "M9.75 2.25h2.5a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5h-2.5" }, { d: "M2.25 8h7.5" }, { d: "M6.75 4.75 10 8l-3.25 3.25" }],
  logOut: [{ d: "M6.25 2.25h-2.5a1.5 1.5 0 0 0-1.5 1.5v8.5a1.5 1.5 0 0 0 1.5 1.5h2.5" }, { d: "M6.5 8h7.25" }, { d: "M10.5 4.75 13.75 8l-3.25 3.25" }],
  xCircle: [{ c: [8, 8, 5.75] }, { d: "M6 6l4 4M10 6l-4 4" }],
  alert: [{ d: "M7.1 2.75a1.05 1.05 0 0 1 1.8 0l5.15 9a1.05 1.05 0 0 1-.9 1.5H2.85a1.05 1.05 0 0 1-.9-1.5z" }, { d: "M8 6.25v3" }, { d: "M8 11.25h.01" }],
  info: [{ c: [8, 8, 5.75] }, { d: "M8 7.5v3.25" }, { d: "M8 5.25h.01" }],
  alertCircle: [{ c: [8, 8, 5.75] }, { d: "M8 5v3.5" }, { d: "M8 10.9h.01" }],
  refresh: [{ d: "M13.25 8a5.25 5.25 0 0 1-9.35 3.3" }, { d: "M2.75 8a5.25 5.25 0 0 1 9.35-3.3" }, { d: "M12.5 2v2.75H9.75" }, { d: "M3.5 14v-2.75h2.75" }],
  retry: [{ d: "M2.9 9.25A5.25 5.25 0 1 0 4.4 4.2L2.75 5.75" }, { d: "M2.75 2.75v3h3" }],
  checkCircle: [{ c: [8, 8, 5.75] }, { d: "M5.5 8.25l1.75 1.75 3.25-3.5" }],
  shieldCheck: [{ d: "M8 1.75l5 1.9v3.9c0 3.1-2.1 5.6-5 6.7-2.9-1.1-5-3.6-5-6.7v-3.9z" }, { d: "M5.75 8.1l1.6 1.6 2.9-3.1" }],
  shield: [{ d: "M8 1.75l5 1.9v3.9c0 3.1-2.1 5.6-5 6.7-2.9-1.1-5-3.6-5-6.7v-3.9z" }],
  redirect: [{ d: "M3 2.75v5.5a2 2 0 0 0 2 2h8" }, { d: "M10 7.25l3 3-3 3" }],
  laptop: [{ r: [2.75, 3.25, 10.5, 7, 1.25] }, { d: "M1.25 12.75h13.5" }],
  phone: [{ r: [4.5, 1.75, 7, 12.5, 1.75] }, { d: "M7.25 11.75h1.5" }],
  lock: [{ r: [3, 7, 10, 7, 1.5] }, { d: "M5.25 7V5a2.75 2.75 0 0 1 5.5 0v2" }],
  user: [{ c: [8, 5.25, 2.75] }, { d: "M2.75 13.75a5.25 5.25 0 0 1 10.5 0" }],
  mail: [{ r: [1.75, 3.25, 12.5, 9.5, 1.5] }, { d: "M2.25 4.25 8 8.5l5.75-4.25" }],
  calendar: [{ r: [2.25, 3, 11.5, 10.75, 1.5] }, { d: "M2.25 6.5h11.5M5.25 1.75v2.5M10.75 1.75v2.5" }],
  link: [{ d: "M6.9 9.1a2.6 2.6 0 0 0 3.7 0l2.1-2.1a2.6 2.6 0 0 0-3.7-3.7l-.7.7" }, { d: "M9.1 6.9a2.6 2.6 0 0 0-3.7 0L3.3 9a2.6 2.6 0 0 0 3.7 3.7l.7-.7" }],
  braces: [{ d: "M5.5 2.5c-1.4 0-2 .7-2 2v1.6c0 .9-.5 1.5-1.5 1.9 1 .4 1.5 1 1.5 1.9v1.6c0 1.3.6 2 2 2" }, { d: "M10.5 2.5c1.4 0 2 .7 2 2v1.6c0 .9.5 1.5 1.5 1.9-1 .4-1.5 1-1.5 1.9v1.6c0 1.3-.6 2-2 2" }],
  passkey: [{ c: [6.25, 5.25, 2.75] }, { d: "M1.75 13.75a4.5 4.5 0 0 1 7.5-3.35" }, { c: [12, 8.25, 1.85] }, { d: "M12 10.1v4.15" }, { d: "M12 12.6h1.4" }],
  key: [{ c: [5.25, 10.75, 2.75] }, { d: "M7.2 8.8l5.55-5.55" }, { d: "M10.75 5.25l1.75 1.75" }, { d: "M12.75 3.25l1 1" }],
  clock: [{ c: [8, 8, 5.75] }, { d: "M8 4.75V8l2.25 1.5" }],
  grid: [{ r: [2.25, 2.25, 4.5, 4.5, 1] }, { r: [9.25, 2.25, 4.5, 4.5, 1] }, { r: [2.25, 9.25, 4.5, 4.5, 1] }, { r: [9.25, 9.25, 4.5, 4.5, 1] }],
  arrowRight: [{ d: "M3 8h10M9 4l4 4-4 4" }],
  building: [{ r: [3, 1.75, 10, 12.5, 1.25] }, { d: "M5.75 4.75h1M9.25 4.75h1M5.75 7.5h1M9.25 7.5h1" }, { d: "M6.75 14.25v-3h2.5v3" }],
  userPlus: [{ c: [6.25, 5.25, 2.75] }, { d: "M1.75 13.75a4.5 4.5 0 0 1 9 0" }, { d: "M12.5 5.25v4M10.5 7.25h4" }],
  ticket: [{ d: "M2.25 4.75a1 1 0 0 1 1-1h9.5a1 1 0 0 1 1 1v1.6a1.75 1.75 0 0 0 0 3.3v1.6a1 1 0 0 1-1 1h-9.5a1 1 0 0 1-1-1v-1.6a1.75 1.75 0 0 0 0-3.3z" }, { d: "M10 4v8" }],
  hash: [{ d: "M6.25 2.25 5 13.75M11 2.25 9.75 13.75M2.75 5.75h11M2.25 10.25h11" }],
  plus: [{ d: "M8 3.25v9.5M3.25 8h9.5" }],
} as const satisfies Record<string, readonly Shape[]>;

export type AdminIconName = keyof typeof ICONS;

function draw(shape: Shape, index: number): ReactNode {
  if ("d" in shape) return <path key={index} d={shape.d} />;
  if ("c" in shape) return <circle key={index} cx={shape.c[0]} cy={shape.c[1]} r={shape.c[2]} />;
  const [x, y, width, height, radius] = shape.r;
  return <rect key={index} x={x} y={y} width={width} height={height} rx={radius} />;
}

/** A line icon, hidden from assistive technology. size is in CSS pixels. */
export function AdminIcon({ name, size = 16 }: { readonly name: AdminIconName; readonly size?: number }): ReactNode {
  return (
    <svg data-evo-icon={name} viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      {(ICONS[name] as readonly Shape[]).map(draw)}
    </svg>
  );
}
