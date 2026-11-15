// SPDX-License-Identifier: MIT
// The four line icons the email sign-in screens add to the approved set (PRD/mockups/REQ-0163.html): the envelope, the
// clock, signing in and back. Drawn as Icon draws its own, 16 px on a 16 grid with a 1.5 stroke, and marked with the
// same data-evo-icon attribute so the card's icon rules apply to them.

import type { ReactNode } from "react";

const PATHS = {
  mail: ["M3.25 3.25h9.5a1.5 1.5 0 0 1 1.5 1.5v6.5a1.5 1.5 0 0 1-1.5 1.5h-9.5a1.5 1.5 0 0 1-1.5-1.5v-6.5a1.5 1.5 0 0 1 1.5-1.5z", "M2.25 4.25 8 8.5l5.75-4.25"],
  clock: ["M8 2.25a5.75 5.75 0 1 0 0 11.5a5.75 5.75 0 1 0 0-11.5z", "M8 4.75V8l2.25 1.5"],
  logIn: ["M9.75 2.25h2.5a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5h-2.5", "M2.25 8h7.5", "M6.75 4.75 10 8l-3.25 3.25"],
  chevronLeft: ["M9.75 3.75 5.5 8l4.25 4.25"],
} as const;

export type EmailIconName = keyof typeof PATHS;

/** A line icon, hidden from assistive technology. size is in CSS pixels. */
export function EmailIcon({ name, size = 16 }: { readonly name: EmailIconName; readonly size?: number }): ReactNode {
  return (
    <svg data-evo-icon={name} viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
