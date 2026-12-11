// trace: BRN-0124
// BRN-0124: every word CAS shows comes from a text table, never from app code; code holds keys only. A word is the image's
// text table entry for the locale, else the shipped catalogue's (capsuleer-schemas/catalogue/text.en-GB.json, which every
// world's store holds as its baseline). Code with no image at hand (a store call, a runtime load) says its words from the
// shipped catalogue. A key neither has is a fault: the word says which key is missing rather than make one up.
// no-english.test.ts fails if English words appear in app/src outside tests again.
import catalogue from '../../capsuleer-schemas/catalogue/text.en-GB.json'
import type { AppImage } from './image'

const base = catalogue.entries as Record<string, string>
export type Fills = Record<string, string | number | boolean | null | undefined>

// Each {name} in words filled from values; a name values lacks stays as written.
export const fill = (words: string, values: Fills = {}) =>
  words.replace(/\{(\w+)\}/g, (all, name: string) => Object.hasOwn(values, name) && values[name] != null ? String(values[name]) : all)

// Whether the shipped catalogue holds the key.
export const known = (key: string) => Object.hasOwn(base, key)

// The shipped catalogue's word for the key, filled; a key it lacks says so, in the catalogue's own words.
export function said(key: string, values?: Fills): string {
  if (Object.hasOwn(base, key)) return fill(base[key], values)
  return fill(base['cas.text.missing_key'], { key })
}

// An error whose message is the catalogue's word for the key.
export const failure = (key: string, values?: Fills) => Error(said(key, values))

// The image's word for the key in the locale, else the shipped catalogue's; filled. A blank entry counts as missing.
export function word(image: AppImage | undefined, locale: string, key: string, values?: Fills): string {
  const own = image?.text[locale]?.[key]?.text
  return typeof own === 'string' && own.trim() ? fill(own, values) : said(key, values)
}
