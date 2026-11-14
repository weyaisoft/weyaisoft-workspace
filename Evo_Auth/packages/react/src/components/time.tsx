// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019
// A date in a sentence: formatted with Intl in the browser's locale and wrapped in <time dateTime>. The dates come from
// the self-service routes, which load in the browser only, so the server never formats one in its own locale.

import type { ReactNode } from "react";

import { formatMessage } from "../localization/index.js";

export interface MomentProps {
  /** Milliseconds since the epoch. */
  readonly at: number;
  /** The localized sentence; {date} is filled with the formatted date. */
  readonly text: string;
  /** Adds the time of day to the date. */
  readonly withTime?: boolean;
  readonly className?: string;
}

export function Moment({ at, text, withTime = false, className }: MomentProps): ReactNode {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  const options: Intl.DateTimeFormatOptions = withTime ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "medium" };
  return (
    <time className={className} dateTime={date.toISOString()}>
      {formatMessage(text, { date: new Intl.DateTimeFormat(undefined, options).format(date) })}
    </time>
  );
}
