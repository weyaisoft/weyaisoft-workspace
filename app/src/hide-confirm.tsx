// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 BRN-0124 REQ-0035 ARC-0016 IMP-0021
// trace: REQ-0029 IMP-0015
// Ticket 2788: the question Hide asks while a capsule's lifecycle.ask_before_remove resolves true (src/shown.ts). Since
// BRN-0124 (issue 752) it is the cas.hide dialog capsule, titled "Hide <capsule title>?", with one line saying the Map
// brings it back, a "Don't ask again" switch and Hide and Cancel; this is its screen. Hide (or Enter) saves the person's
// own placement.shown = false, with "Don't ask again" on saving their own lifecycle.ask_before_remove = false in the same
// change set, then gives focus to the capsule's host; Cancel or Escape closes it, saves nothing and gives focus back to
// the capsule. While the save runs the question can't be left: the capsule may be going, and a refusal must still be
// shown in it. A live image only redraws it: a Hide refused after it opened (the layout locked meanwhile, say) is
// disabled with the reason, and a capsule whose own ask_before_remove can't take a personal value offers "Don't ask
// again" disabled with that reason. For a capsule whose lifecycle.restorable resolves false, or a transient one, the
// line says it can't come back (cas.hide.final) instead.
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { resolvedSetting, text, type AppImage } from './image'
import { moveReason } from './place-in'
import { SettingEditContext } from './setting-field'
import { MoveContext } from './stacking'
import { ASK, isFinal, REMOVABLE, saveShown, SHOWN, shownReason } from './shown'
import type { Screen } from './dialog'
import { said } from './words'

// Why Hide can't be used on the capsule now: no store, the layout locked, protected, not removable, or its own
// placement.shown can't take a personal value.
export function hideRefusal(image: AppImage, locale: string, capsule: string, store: Parameters<typeof shownReason>[1], locked?: boolean) {
  const at = image.capsules[capsule]
  return shownReason(key => text(image, locale, key), store, locked, moveReason(image, at, locale, SHOWN),
    resolvedSetting(image, at, 'lifecycle.protected')?.value === true, resolvedSetting(image, at, REMOVABLE)?.value === false)
}

// The drawn capsule a capsule sits in, which takes focus once it is hidden.
export function drawnHost(elements: ReadonlyMap<string, HTMLElement>, capsule: string): string | undefined {
  let host = elements.get(capsule)?.parentElement?.closest<HTMLElement>('[data-capsule-id]') ?? null
  while (host && elements.get(host.dataset.capsuleId!) !== host) host = host.parentElement?.closest<HTMLElement>('[data-capsule-id]') ?? null
  return host?.dataset.capsuleId
}

// host is the drawn capsule the hidden one sits in, which takes focus once it is hidden.
export function useHideScreen(image: AppImage, locale: string, capsule: string, close: (back?: string) => void, host?: string): Screen {
  const { store } = useContext(SettingEditContext)
  const moves = useContext(MoveContext)
  const [dontAsk, setDontAsk] = useState(false)
  const [error, setError] = useState<string>(), [pending, setPending] = useState(false)
  const writing = useRef(false), alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const refused = hideRefusal(image, locale, capsule, store, moves.locked)
  const kept = moveReason(image, image.capsules[capsule], locale, ASK)
  const final = isFinal(image, image.capsules[capsule])
  // What Hide reads when pressed: the screen keeps its controls across a live update, so the store (and the world
  // revision the save is based on) is the one drawn now, not the one the question opened with.
  const now = useRef({ dontAsk, kept, refused, store }); now.current = { dontAsk, kept, refused, store }
  const hide = async () => {
    const { store } = now.current
    if (writing.current || now.current.refused || !store) return
    writing.current = true; setPending(true); setError(undefined)
    try {
      await saveShown(store, capsule, false, now.current.dontAsk && !now.current.kept)
      writing.current = false
      if (alive.current) close(host)
    } catch (failure) { if (alive.current) setError(said('cas.hide.failed', { reason: (failure as Error).message })) }
    finally { writing.current = false; if (alive.current) setPending(false) }
  }
  return useMemo((): Screen => ({
    facts: port => ({ comes_back: !final, final, dont_ask: dontAsk && !kept, kept, has_kept: !!kept, refused: error ? undefined : refused,
      has_refused: !!refused && !error, error, has_error: !!error, hide: !pending && !refused, cancel: !pending } as Record<string, unknown>)[port],
    controls: {
      dont_ask: { set: value => { setDontAsk(value === true); return undefined }, disabled: pending || !!kept },
      hide: { press: () => { void hide() }, disabled: pending || !!refused },
      cancel: { press: () => close(), disabled: pending },
    },
    focus: refused ? 'cancel' : 'hide', describe: ['comes_back', 'final'], enter: 'hide', alert: error, busy: pending,
  }), [final, dontAsk, kept, refused, error, pending, close])
}
