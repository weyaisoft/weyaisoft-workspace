/**
 * Words and BM25 for the meaning extension. SemAtlas searched model-written text per unit with BM25 and no embeddings
 * (the reference's exp 04: embeddings lost); this is that method, rewritten.
 *
 * Text becomes words by identifier: anything that isn't a letter or digit splits it, and so does a change of case
 * (keepFor -> keep, for; HTTPServer -> http, server); words are lowercased, single characters are dropped, the
 * settings' common words (`meaning.stopwords`) are dropped, and common English endings are stripped (stem), so
 * "memoized" finds "memoize" and "entries" finds "entry". The stemming is light and only has to be consistent: both
 * the question and the documents go through it.
 */
import type { Config } from "../../config.js";

export interface Settings {
  describe: boolean;
  before_edit: boolean;
  before_edit_buckets: string[];
  k1: number;
  b: number;
  test_weight: number;
  definition_weight: number;
  definition_kinds: string[];
  own_weight: number;
  candidates: number;
  fields: boolean;
  history: boolean;
  related_ratio: number;
  show: number;
  stopwords: string[];
}

/** The extension's settings (config/settings.json, a layer while it is on), with its own values when one is missing. */
export function settings(c: Config): Settings {
  const own = (c.settings as unknown as { meaning?: Partial<Settings> }).meaning ?? {};
  return {
    describe: true,
    before_edit: true,
    before_edit_buckets: ["decisions", "commitments_tasks", "goals_requirements"],
    k1: 1.2,
    b: 0.75,
    test_weight: 0.5,
    definition_weight: 0.5,
    definition_kinds: ["interface", "type", "enum", "variable", "namespace"],
    own_weight: 0.5,
    candidates: 15,
    fields: true,
    history: true,
    related_ratio: 0.6,
    show: 10,
    stopwords: [],
    ...own,
  };
}

const CONSONANT_TO_UNDOUBLE = /[bcdfgkmnprt]/;

function undouble(s: string): string {
  const last = s.at(-1) ?? "";
  return s.length >= 3 && last === s.at(-2) && CONSONANT_TO_UNDOUBLE.test(last) ? s.slice(0, -1) : s;
}

/** A word's stem: plural, -ing and -ed endings and a final e taken off ("caching", "cached", "caches", "cache" -> "cach"). */
export function stem(word: string): string {
  let s = word;
  if (s.length > 4 && s.endsWith("ies")) s = `${s.slice(0, -3)}y`;
  // Three letters too: "ids" must meet "id" (found 2026-11-23).
  else if (s.length >= 3 && s.endsWith("s") && !/(?:ss|us|is)$/.test(s)) s = s.slice(0, -1);
  if (s.length > 4 && s.endsWith("ing")) s = undouble(s.slice(0, -3));
  else if (s.length > 3 && s.endsWith("ed")) s = undouble(s.slice(0, -2));
  if (s.length > 3 && s.endsWith("e")) s = s.slice(0, -1);
  return s;
}

/** The words in a text, split by identifier and case, lowercased; single characters dropped. */
export function pieces(text: string): string[] {
  const out: string[] = [];
  for (const run of text.match(/[A-Za-z0-9]+/g) ?? []) {
    const split = run.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
    for (const p of split.split(" ")) if (p.length > 1) out.push(p.toLowerCase());
  }
  return out;
}

/** Each word kept for search, with its stem: the common words dropped. */
export function words(c: Config, text: string): { word: string; stem: string }[] {
  const stop = new Set(settings(c).stopwords.map((w) => w.toLowerCase()));
  return pieces(text)
    .filter((w) => !stop.has(w))
    .map((word) => ({ word, stem: stem(word) }));
}

/** The stems of a text, in order, repeats kept (they count in BM25). */
export const tokens = (c: Config, text: string): string[] => words(c, text).map((w) => w.stem);

/** A text's stems once each, with the first word that gave each (to say which words matched). */
export function terms(c: Config, text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const { word, stem: s } of words(c, text)) if (!out.has(s)) out.set(s, word);
  return out;
}

/**
 * BM25 (Robertson and Zaragoza's Okapi weighting): a document scores for each question term it holds, by how rare the
 * term is across the documents (idf) and how often the document holds it, saturating (k1) and against its length
 * relative to the average (b). Both are settings.
 */
export class Bm25 {
  private docs: { tf: Map<string, number>; length: number; fields?: { tf: Map<string, number>; length: number }[] }[] = [];
  private df = new Map<string, number>();
  private total = 0;
  /** Over the documents added with fields: each field's total length, and how many such documents. */
  private fieldTotals: number[] = [];
  private fielded = 0;

  /**
   * Adds a document in fields (BM25F: Robertson, Zaragoza and Taylor): a term's count in each field is normalised by
   * that field's length against its own average, then summed and saturated once, so a long field (a function's code)
   * doesn't dilute a short one (its description). A field may be given as counts (stem -> count, which may be a
   * fraction: a commit's words count 1/n for each of the n units it changed); its length is the sum of its counts. Its
   * number.
   */
  addFields(fields: (string[] | Map<string, number>)[]): number {
    const counted = fields.map((field) => {
      if (field instanceof Map) return { tf: field, length: [...field.values()].reduce((a, b) => a + b, 0) };
      const tf = new Map<string, number>();
      for (const t of field) tf.set(t, (tf.get(t) ?? 0) + 1);
      return { tf, length: field.length };
    });
    const tf = new Map<string, number>();
    for (const field of counted) for (const [t, k] of field.tf) if (k > 0) tf.set(t, (tf.get(t) ?? 0) + k);
    const length = counted.reduce((a, f) => a + f.length, 0);
    // How rare a word is (df): a word in the document's own words counts it once; a word held only through counts
    // counts its count, at most once. A commit's words are copied to each of its n units at 1/n, so together they count
    // as the one text they are; counted once per unit, they made every word of a big commit look common (measured,
    // 2026-11-24: every unit then held nearly every word of a question, and the right unit lost its lead).
    const own = new Set<string>();
    fields.forEach((field) => {
      if (!(field instanceof Map)) for (const t of field) own.add(t);
    });
    for (const [t, k] of tf) this.df.set(t, (this.df.get(t) ?? 0) + (own.has(t) ? 1 : Math.min(1, k)));
    this.docs.push({ tf, length, fields: counted });
    this.total += length;
    counted.forEach((field, f) => (this.fieldTotals[f] = (this.fieldTotals[f] ?? 0) + field.length));
    this.fielded++;
    return this.docs.length - 1;
  }

  constructor(
    private readonly k1: number,
    private readonly b: number,
  ) {}

  /** Adds a document; its number. */
  add(stems: string[]): number {
    const tf = new Map<string, number>();
    for (const t of stems) tf.set(t, (tf.get(t) ?? 0) + 1);
    for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
    this.docs.push({ tf, length: stems.length });
    this.total += stems.length;
    return this.docs.length - 1;
  }

  private idf(t: string): number {
    const n = this.docs.length;
    const df = this.df.get(t) ?? 0;
    return df ? Math.log(1 + (n - df + 0.5) / (df + 0.5)) : 0;
  }

  /** Document i's score for the question's terms (each counted once). */
  score(i: number, question: Iterable<string>): number {
    const doc = this.docs[i];
    if (!doc) return 0;
    const average = this.total / this.docs.length || 1;
    let sum = 0;
    for (const t of new Set(question)) {
      if (!doc.tf.get(t)) continue;
      if (doc.fields) {
        let tf = 0;
        doc.fields.forEach((field, f) => {
          const n = field.tf.get(t);
          if (!n) return;
          const avg = (this.fieldTotals[f] ?? 0) / this.fielded || 1;
          tf += n / (1 - this.b + (this.b * field.length) / avg);
        });
        sum += (this.idf(t) * tf * (this.k1 + 1)) / (tf + this.k1);
      } else {
        const tf = doc.tf.get(t)!;
        sum += (this.idf(t) * tf * (this.k1 + 1)) / (tf + this.k1 * (1 - this.b + (this.b * doc.length) / average));
      }
    }
    return sum;
  }

  /** The question's terms document i holds. */
  shared(i: number, question: Iterable<string>): string[] {
    const doc = this.docs[i];
    return doc ? [...new Set(question)].filter((t) => doc.tf.has(t)) : [];
  }

  /** Document i's own terms, once each. */
  termsOf(i: number): string[] {
    return [...(this.docs[i]?.tf.keys() ?? [])];
  }
}
