// trace: REQ-0009 REQ-0006
// FAIL-0118: a capsule whose shown port is bound to a timed program's output (a timer's Start break button, shown once
// the countdown reaches zero) stayed hidden or shown as it was when the clock moved the output on. The parent that draws
// it decides which of its children are shown (src/frame.tsx arrange), but each capsule watched only the programs its own
// in-ports read (src/App.tsx Content), so nothing redrew the parent until a script run changed a variable. The parent now
// watches the programs its children's shown ports read too.
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { ImageView } from './App'
import type { AppImage } from './image'
import type { BarRuntime } from './bar-runtime'
import cas from '../cas-image.json'
import { machineStub } from './fixtures/machines'

afterEach(cleanup)

const GALLERY = 'cas.pages.showcase', PLAIN = `${GALLERY}.plain`, FACE = 'timer.face'

test('a capsule whose shown port follows a timed program shows and hides as the program steps, with no script run', () => {
  const image = structuredClone(cas) as unknown as AppImage
  const plain = image.capsules[PLAIN] as unknown as { ports: unknown[]; declaration: Record<string, unknown> }
  plain.ports = [...plain.ports, { name: 'shown', direction: 'in', value_type: { kind: 'bool' } }]
  plain.declaration.bindings = [{ port: 'shown', source: { kind: 'output', ref: `${FACE}/over` } }]
  let over = false, stamp = 0
  const notifies: (() => void)[] = []
  const runtime: BarRuntime = { ready: true, hasBindings: true, has: () => false, draw: () => {}, isOpen: () => true,
    setOpen: () => {}, errorFor: () => undefined, popOut: () => undefined, floating: () => false, hasPopOut: () => false,
    menuEntry: () => {}, ...machineStub(),
    input: (capsule, port) => capsule === PLAIN && port === 'shown' ? over : undefined,
    watch: (program, notify) => {
      if (program === FACE) notifies.push(notify)
      return () => { notifies.splice(notifies.indexOf(notify), 1) }
    },
    stamp: program => program === FACE ? stamp : 0 }
  const { container } = render(<ImageView image={image} appId="cas.app" pageId={GALLERY} barRuntime={runtime} />)
  const drawn = () => container.querySelector(`[data-capsule-id="${PLAIN}"]`) !== null
  expect(drawn()).toBe(false)
  // The clock reaches zero: the program's output moves on and its watchers hear of the step.
  act(() => { over = true; stamp = 1; for (const notify of [...notifies]) notify() })
  expect(drawn()).toBe(true)
  act(() => { over = false; stamp = 2; for (const notify of [...notifies]) notify() })
  expect(drawn()).toBe(false)
})
