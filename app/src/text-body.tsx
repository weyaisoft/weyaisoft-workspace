// trace: REQ-0023 ARC-0012 IMP-0012
// Goal 28a: a version 2 text capsule's body (renderer-contracts.json text): its body_key text, each {name} filled from
// the input port of that name, shown in the capsule's body part; blank lines split paragraphs.
import type { RendererView } from './renderers'
import { fill, sayFrom, type Part, type ValueType } from './content'

// A value's parts, each word of the text table it holds (a month, Yes or No) in its own data-word element (a tspan inside
// an SVG text), so the screen check reads that word as a word inside the value's [data-filled] element.
export function drawn(parts: Part[], svg = false) {
  return parts.map((part, i) => !part.word ? part.text
    : svg ? <tspan key={i} data-word="">{part.text}</tspan> : <span key={i} data-word="">{part.text}</span>)
}

export function TextBody({ view, body }: { view: RendererView; body: string }) {
  const types: Record<string, ValueType | undefined> = {}
  for (const port of view.ports) if (port.direction === 'in') types[port.name] = port.value_type
  const values = view.values ?? {}, say = sayFrom(view.word)
  // A paragraph that is one value and nothing else (a capsule's help text, filled whole) is the paragraph's text, not a
  // figure within it, so it takes the body's own weight (BRN-0124).
  return <div className="text-body" {...view.part('body')}>
    {body.split(/\n\s*\n/).map((paragraph, n) => {
      const parts = fill(paragraph, values, types, say), whole = parts.length === 1 && parts[0].filled
      return <p key={n}>{parts.map((part, i) => part.filled
        ? <span key={i} className={whole ? 'text-value text-value-whole' : 'text-value'} data-filled="">{drawn(part.parts ?? [])}</span>
        : part.text)}</p>
    })}
  </div>
}
