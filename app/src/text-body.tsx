// trace: REQ-0023 ARC-0012 IMP-0012
// Goal 28a: a version 2 text capsule's body (renderer-contracts.json text): its body_key text, each {name} filled from
// the input port of that name, shown in the capsule's body part; blank lines split paragraphs.
import type { RendererView } from './renderers'
import { bools, fill, type ValueType } from './content'

export function TextBody({ view, body }: { view: RendererView; body: string }) {
  const types: Record<string, ValueType | undefined> = {}
  for (const port of view.ports) if (port.direction === 'in') types[port.name] = port.value_type
  const values = view.values ?? {}, yesNo = bools(view.word)
  return <div className="text-body" {...view.part('body')}>
    {body.split(/\n\s*\n/).map((paragraph, n) => <p key={n}>
      {fill(paragraph, values, types, yesNo).map((part, i) => part.filled
        ? <span key={i} className="text-value" data-filled="">{part.text}</span> : part.text)}
    </p>)}
  </div>
}
