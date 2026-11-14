// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0025 REQ-0033 REQ-0060 REQ-0074 ARC-0023 IMP-0017
// The one way the command line starts another program (ARC-0023): hidden, with no shell and the arguments as a list,
// so no path or value is ever parsed by a shell and no console window opens on Windows. Standard input carries the
// given text and is then closed, so a child can never wait on a prompt. Secret values travel only on standard input,
// never in the argument list, where any local user could read them from the process list.
//
// Output is collected up to MAX_CHILD_OUTPUT_BYTES per stream. A child that writes more is stopped and its result
// carries the error code ENOBUFS, so a caller that needs the whole output can tell it was cut short.

import { spawnSync } from "node:child_process";

/** The most output read from one stream of a child: 256 MiB, far above any git index listing in practice. */
export const MAX_CHILD_OUTPUT_BYTES = 256 * 1024 * 1024;

export interface ChildResult {
  /** The exit status, or null when the program could not start or was stopped by a signal. */
  readonly status: number | null;
  /** Standard output decoded as UTF-8, with any invalid byte replaced. */
  readonly stdout: string;
  /** Standard output decoded as UTF-8, or null when it is not valid UTF-8 throughout. */
  readonly stdoutExact: string | null;
  readonly stderr: string;
  /** Set when the program could not be started, was stopped, or wrote more than the limit (ENOBUFS). */
  readonly errorCode: string | null;
}

const exact = new TextDecoder("utf-8", { fatal: true });
const lenient = new TextDecoder("utf-8");

function decodeExact(bytes: Uint8Array): string | null {
  try {
    return exact.decode(bytes);
  } catch {
    return null;
  }
}

/** Runs `file` with `args` in `cwd`, hidden and without a shell, writing `input` (or nothing) to standard input. */
export function runHidden(file: string, args: readonly string[], cwd: string, input = ""): ChildResult {
  const result = spawnSync(file, [...args], {
    cwd,
    input,
    windowsHide: true,
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: MAX_CHILD_OUTPUT_BYTES,
  });
  const error = result.error as (Error & { code?: unknown }) | undefined;
  const stdout = result.stdout ?? new Uint8Array();
  const stderr = result.stderr ?? new Uint8Array();
  return {
    status: result.status,
    stdout: lenient.decode(stdout),
    stdoutExact: decodeExact(stdout),
    stderr: lenient.decode(stderr),
    errorCode:
      error !== undefined ? (typeof error.code === "string" ? error.code : "failed to start") : result.signal !== null ? "stopped" : null,
  };
}
