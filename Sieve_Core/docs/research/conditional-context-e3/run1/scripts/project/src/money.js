'use strict';
// Money helpers. Amounts are integer cents.

/** "$12.34" from 1234. */
function formatCents(cents) {
  const dollars = Math.trunc(cents / 100);
  const rest = Math.abs(cents % 100);
  return '$' + (cents < 0 && dollars === 0 ? '-' : '') + dollars + '.' + String(rest).padStart(2, '0');
}

/** 1234 from "12.34" or "$12.34" (no floating point on the way). */
function toCents(text) {
  const clean = String(text).trim().replace(/^\$/, '');
  const negative = clean.startsWith('-');
  const [whole, frac = ''] = clean.replace(/^-/, '').split('.');
  if (!/^\d+$/.test(whole) || !/^\d{0,2}$/.test(frac)) throw new Error('not an amount: ' + text);
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return negative ? -cents : cents;
}

module.exports = { formatCents, toCents };
