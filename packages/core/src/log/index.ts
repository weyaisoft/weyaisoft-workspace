// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0017 REQ-0018 REQ-0019 REQ-0021 REQ-0033 REQ-0042 REQ-0046 REQ-0055 REQ-0056 REQ-0066 REQ-0069 ARC-0004 ARC-0026 IMP-0007
// The one injected logger (ARC-0026, REQ-0033): it takes an event name and a reason code only. Anything that is
// not a plain event name or a code from the table is replaced before it reaches the sink, so a token, cookie,
// header, secret, argument, raw address or redirect value passed by mistake is never written.
import { isErrorCode, type ErrorCode } from "../errors/index.js";

/** Where log lines go. Receives only a checked event name and, optionally, a reason code. */
export type LogSink = (event: string, code: ErrorCode | undefined) => void;

/** The logger the product calls. */
export type Logger = (event: string, code?: ErrorCode) => void;

/** Event names are lower-case snake_case words, optionally joined by dots, at most 64 characters. */
const EVENT_NAME = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/;
const MAX_EVENT_LENGTH = 64;

/** What the sink receives in place of an event name or code that failed the check. */
export const REJECTED_LOG_EVENT = "log_event_rejected";

export function isLogEventName(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_EVENT_LENGTH && EVENT_NAME.test(value);
}

/** The default sink: one line on the console. */
export const consoleSink: LogSink = (event, code) => {
  console.warn(code === undefined ? `[evo-auth] ${event}` : `[evo-auth] ${event} ${code}`);
};

/**
 * Wraps a sink (the console by default) in the checks above. A sink that throws does not break the request that
 * logged.
 */
export function createLogger(sink: LogSink = consoleSink): Logger {
  return (event: string, code?: ErrorCode): void => {
    const valid = isLogEventName(event) && (code === undefined || isErrorCode(code));
    try {
      if (valid) sink(event, code);
      else sink(REJECTED_LOG_EVENT, undefined);
    } catch {
      // Logging must never change the outcome of an auth request.
    }
  };
}
