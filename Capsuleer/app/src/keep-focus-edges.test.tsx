// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0030 REQ-0036 ARC-0012 IMP-0012 IMP-0017 TST-0014
import '@testing-library/jest-dom/vitest'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { useKeepFocus } from './live-store'

afterEach(() => { cleanup(); vi.restoreAllMocks() })
function Keeper({ children }: { children: ReactNode }) {
  useKeepFocus(undefined)
  return children
}
const capsule = (child?: ReactNode) => <section data-capsule-id="target" tabIndex={0}>{child}</section>
const editor = () => <input aria-label="Editor" data-part="editor" data-part-of="target" />
const flush = () => act(async () => { await Promise.resolve() })

test('a missing part waits for that part instead of focusing its surviving capsule', async () => {
  const view = render(<Keeper>{capsule(editor())}</Keeper>)
  act(() => view.getByRole('textbox').focus())
  view.rerender(<Keeper>{capsule()}</Keeper>)
  await flush()
  expect(document.body).toHaveFocus()
  view.rerender(<Keeper>{capsule(editor())}</Keeper>)
  await waitFor(() => expect(view.getByRole('textbox')).toHaveFocus())
})

test('blurring a connected editor does not arm restoration on an unrelated redraw', async () => {
  const tree = (text: string) => <Keeper>{capsule(editor())}<p>{text}</p></Keeper>
  const view = render(tree('before')), input = view.getByRole('textbox')
  act(() => { input.focus(); input.blur() })
  const focus = vi.spyOn(HTMLElement.prototype, 'focus')
  view.rerender(tree('after'))
  await flush()
  expect(document.body).toHaveFocus()
  expect(focus).not.toHaveBeenCalled()
})

test.each(['menu', 'dialog'])('a nested %s owns its focus return when it closes', async role => {
  const view = render(<Keeper>{capsule(<div role={role}><input aria-label="Overlay editor" /></div>)}</Keeper>)
  act(() => view.getByRole('textbox').focus())
  const focus = vi.spyOn(HTMLElement.prototype, 'focus')
  view.rerender(<Keeper>{capsule()}</Keeper>)
  await flush()
  expect(document.body).toHaveFocus()
  expect(focus).not.toHaveBeenCalled()
})

test.each([false, true])('the same DOM node can return after removal, separate commit: %s', async separate => {
  const node = document.createElement('section')
  node.dataset.capsuleId = 'target'; node.tabIndex = 0
  const view = render(<Keeper><div data-testid="host" /></Keeper>), host = view.getByTestId('host')
  act(() => { host.append(node); node.focus() })
  act(() => node.remove())
  if (separate) await flush()
  act(() => host.append(node))
  await waitFor(() => expect(node).toHaveFocus())
})

function Autofocus({ generation }: { generation: number }) {
  const ref = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => { ref.current?.focus() }, [])
  return <section data-capsule-id="target"><input key={generation} ref={ref} data-part="editor" data-part-of="target" /></section>
}
test('focus set by a child layout effect before the keeper mounts is remembered', async () => {
  const view = render(<Keeper><Autofocus generation={0} /></Keeper>)
  expect(view.getByRole('textbox')).toHaveFocus()
  view.rerender(<Keeper><Autofocus generation={1} /></Keeper>)
  await waitFor(() => expect(view.getByRole('textbox')).toHaveFocus())
})
