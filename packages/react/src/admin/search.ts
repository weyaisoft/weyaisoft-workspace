// SPDX-License-Identifier: MIT
// Search as the admin types (review 14 section 15.2): a search starts once typing has paused, with no Enter, and only
// the answer to the newest request is shown. A newer request aborts the one still in flight, and an answer that
// arrives after a newer request started is dropped, so a slow first answer can never replace a quicker second one.

import { useEffect, useRef } from "react";

/** How long typing must pause before a search starts, in milliseconds. */
export const SEARCH_PAUSE_MS = 250;

/**
 * Calls `onPause(text)` once `text` has stayed the same for `delayMs`, unless it equals `settled`, the text whose
 * answer is already asked for. Each change restarts the wait, so only the last text typed is searched.
 */
export function useTypingPause(text: string, settled: string, onPause: (text: string) => void, delayMs: number = SEARCH_PAUSE_MS): void {
  const latest = useRef(onPause);
  useEffect(() => {
    latest.current = onPause;
  });
  useEffect(() => {
    if (text === settled) return;
    const timer = setTimeout(() => latest.current(text), delayMs);
    return () => clearTimeout(timer);
  }, [text, settled, delayMs]);
}

/**
 * Runs `request` whenever it changes (callers memoise it on what it asks for) and hands its answer to `onAnswer`, but
 * only while it is the newest: the next request, or leaving the screen, aborts its signal and drops whatever it
 * answers later.
 */
export function useLatestAnswer<T>(request: (signal: AbortSignal) => Promise<T>, onAnswer: (answer: T) => void): void {
  const latest = useRef(onAnswer);
  useEffect(() => {
    latest.current = onAnswer;
  });
  useEffect(() => {
    const controller = new AbortController();
    let newest = true;
    void request(controller.signal).then((answer) => {
      if (newest) latest.current(answer);
    });
    return () => {
      newest = false;
      controller.abort();
    };
  }, [request]);
}
