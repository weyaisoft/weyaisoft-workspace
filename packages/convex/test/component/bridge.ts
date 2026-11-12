// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0019 REQ-0020 REQ-0026 REQ-0051 TST-0014
// The bridge between the test app's hook functions and the JavaScript hooks a test case gives the harness. The test
// app's hooks are real Convex mutations the component calls through function handles; each one hands the event it
// received to the JavaScript hook of the case running now. An error crosses a Convex function boundary as a new Error
// with the same message, so the bridge keeps the object the hook threw and the harness hands that object to the
// caller when the operation's error carries its message.

import type { Hooks } from "@evo-auth/core/storage";

let current: Hooks = {};
let thrown: { readonly error: unknown } | null = null;
const received: { readonly hook: keyof Hooks; readonly event: unknown }[] = [];

/** Makes `hooks` the hooks the test app's hook functions run, and forgets any error a hook threw before. */
export function useHooks(hooks: Hooks): void {
  current = hooks;
  thrown = null;
}

/** Runs the case's hook named `hook` with the event the component passed. */
export async function runHook(hook: keyof Hooks, event: unknown): Promise<void> {
  received.push({ hook, event });
  const run = current[hook] as ((value: unknown) => void | Promise<void>) | undefined;
  if (run === undefined) throw new Error(`the test app received ${hook}, but the case set no such hook`);
  try {
    await run(event);
  } catch (error) {
    thrown = { error };
    throw error;
  }
}

/** The error a hook threw since the last useHooks call, if one did. */
export function hookError(): { readonly error: unknown } | null {
  return thrown;
}

/** Every event the test app's hooks received, in order. */
export function receivedEvents(): readonly { readonly hook: keyof Hooks; readonly event: unknown }[] {
  return received;
}

/** Forgets the received events. */
export function clearReceived(): void {
  received.length = 0;
}
