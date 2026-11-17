// trace: BRN-0111
// The script text view saves an edit against the capsules it was drawn from: a capsule of the script changed by someone
// else while the edit was open keeps its revision in the change set, so the store refuses the save, not their change.
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useContext } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import cas from '../cas-image.json'
import type { FoldStore } from './fold'
import type { AppImage } from './image'
import type { RendererView } from './renderers'
import { ScriptTextView } from './script-text-view'
import { SettingEditContext } from './setting-field'
import { DB, PROFILE, STORE, fakeStore } from './fixtures/store'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const image = cas as unknown as AppImage, TEA = 'cas.pages.tea.brew_script', TIMER = `${TEA}.timer`
const words = image.text['en-GB']
const word = (key: string) => { if (!Object.hasOwn(words, key)) throw Error(`no text ${key}`); return words[key].text }
const viewOf = (world: AppImage) => ({ word, world: { image: world, locale: 'en-GB' } }) as unknown as RendererView
function Frame({ store, world }: { store: FoldStore; world: AppImage }) {
  const edits = useContext(SettingEditContext)
  return <SettingEditContext.Provider value={{ ...edits, store }}><ScriptTextView view={viewOf(world)} /></SettingEditContext.Provider>
}

test("an edit saved after someone else changed the script's capsule replaces the revision it was drawn from", async () => {
  const fake = fakeStore({ image: cas, revision: 3 })
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => fake.fetch(input, init)))
  const store: FoldStore = { address: { store: STORE, db: DB, profile: PROFILE }, revision: 3, rows: [], values: [], refresh: vi.fn(async () => undefined) }
  const { rerender } = render(<Frame store={store} world={image} />)
  fireEvent.change(screen.getByRole('combobox'), { target: { value: TEA } })
  const area = screen.getByRole('textbox') as HTMLTextAreaElement
  fireEvent.change(area, { target: { value: area.value.replace('duration_ms=60000', 'duration_ms=5000') } })
  // Meanwhile someone else saves the timer at revision 2, and the page draws the world that holds it.
  const moved = structuredClone(image), timer = moved.capsules[TIMER].declaration as unknown as { revision: number; logic: { op: Record<string, unknown> } }
  timer.revision = 2
  timer.logic.op.repeat = true
  rerender(<Frame store={store} world={moved} />)
  fireEvent.click(screen.getByRole('button', { name: word('cas.script_text.save') }))
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  const sent = fake.changeSets()[0] as unknown as { put: { capsule: { id: string }; replaces_revision: number }[] }
  expect(sent.put.map(p => [p.capsule.id, p.replaces_revision])).toEqual([[TIMER, 1]])
})
