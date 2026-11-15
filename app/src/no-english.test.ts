// trace: BRN-0124
// BRN-0124: no English in app code. Every word CAS shows comes from a text table (src/words.ts); code holds text keys.
// This reads every source file in src/ but tests and their fixtures with the TypeScript parser and fails on JSX text
// with a letter in it, or a string that reads as words: two or more plain words with a space between, or one capitalised
// word (Save, Cancel). Key names, event names and the like that look like a capitalised word are listed in NOT_WORDS.
// Every text key code says through words.ts must be in the shipped catalogue.
/// <reference types="vite/client" />
import ts from 'typescript'
import { expect, test } from 'vitest'
import { known } from './words'

// Every source file's text, by its name in src/.
const FILES = Object.fromEntries(Object.entries(import.meta.glob(['./*.ts', './*.tsx', '!./*.test.ts', '!./*.test.tsx', '!./*.d.ts'],
  { query: '?raw', import: 'default', eager: true })).map(([path, text]) => [path.slice(2), text as string]))
// Words that are names the platform or the browser gives, not words a person reads.
const NOT_WORDS = new Set([
  // KeyboardEvent.key and .code names.
  'Enter', 'Escape', 'Tab', 'Shift', 'Home', 'End', 'Delete', 'Backspace', 'Control', 'Alt', 'Meta', 'Space', 'Insert',
  'PageUp', 'PageDown', 'ContextMenu',
  // The modifier half of an event's altKey, ctrlKey, metaKey or shiftKey.
  'Key',
  // Browser and library identifiers.
  'Chromium', 'UTC', 'Europe',
])
// Files still to convert, each named with the screen it draws; emptied as each is made capsules (issue 752).
const PENDING = new Set<string>(['file-effects.tsx', 'hide-confirm.tsx', 'launcher.tsx', 'layouts.tsx', 'rename.tsx', 'settings-dialog.tsx'])

// Two or more plain words (letters, an apostrophe, closing punctuation) separated by spaces, or one capitalised word.
const PLAIN = /^[A-Za-z][a-z']*[a-z][.,:;?!…]*$/
// CSS values and selectors use plain words too (solid, transparent, button, input).
const CSS = /var\(|gradient\(|inset\(|\d(px|em|rem|ms|s|%)\b|:not\(|\[[a-z-]+[=\]]|\bserif\b|monospace|\btransparent\b/
function reads(text: string): boolean {
  if (CSS.test(text)) return false
  const tokens = text.trim().split(/\s+/).filter(Boolean)
  const plain = tokens.filter(t => PLAIN.test(t))
  // Two plain words, or one beside a {placeholder} (a word template such as '{count} rows').
  if (plain.length >= 2 || (plain.length && /\{\w+\}/.test(text))) return true
  return tokens.length === 1 && /^[A-Z][a-z]+[.?!…]?$/.test(tokens[0]) && !NOT_WORDS.has(tokens[0].replace(/[.?!…]$/, ''))
}

const sources = () => Object.keys(FILES).sort()

interface Found { file: string; line: number; text: string }
function english(file: string): Found[] {
  const source = ts.createSourceFile(file, FILES[file], ts.ScriptTarget.Latest, true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const found: Found[] = []
  const at = (node: ts.Node, text: string) =>
    found.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: text.trim().slice(0, 80) })
  const visit = (node: ts.Node) => {
    // An import's module name and a type's literal are not shown, nor is a string only compared (a key name, or the
    // store's own words its replies are read by), a pattern, or a schema definition's name.
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isLiteralTypeNode(node)) return
    if (ts.isCaseClause(node)) { node.statements.forEach(visit); return }
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken]
      .includes(node.operatorToken.kind)) return
    if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && ts.isIdentifier(node.expression)
      && ['RegExp', 'fitsSchema'].includes(node.expression.text)) return
    if (ts.isJsxText(node)) { if (/[A-Za-z]/.test(node.text)) at(node, node.text) }
    else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) { if (reads(node.text)) at(node, node.text) }
    else if (ts.isTemplateExpression(node)) {
      const parts = [node.head.text, ...node.templateSpans.map(s => s.literal.text)]
      if (parts.some(reads) || reads(parts.join(' '))) at(node, parts.join('…'))
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

test('no English words in app code outside tests (BRN-0124)', () => {
  const found = sources().filter(f => !PENDING.has(f)).flatMap(english)
  expect(found.map(f => `${f.file}:${f.line} ${f.text}`)).toEqual([])
})

test('every pending file still holds English, so the list only shrinks', () => {
  expect([...PENDING].filter(f => !english(f).length)).toEqual([])
})

test('every key code says through words.ts is in the shipped catalogue', () => {
  const missing: string[] = []
  for (const file of sources()) {
    const text = FILES[file]
    for (const match of text.matchAll(/\b(?:said|failure)\(\s*'([a-z][a-z0-9_.-]+)'/g))
      if (!known(match[1])) missing.push(`${file}: ${match[1]}`)
    for (const match of text.matchAll(/\bword\([^,()]+,\s*[^,()]+,\s*'([a-z][a-z0-9_.-]+)'/g))
      if (!known(match[1])) missing.push(`${file}: ${match[1]}`)
  }
  expect(missing).toEqual([])
})
