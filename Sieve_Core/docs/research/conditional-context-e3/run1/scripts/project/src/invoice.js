'use strict';
// Invoices: one line per item, "description,quantity,unitCents".

/** Parses an invoice's text. Lines that don't parse are skipped and counted. */
function parseInvoice(text) {
  const lines = [];
  let skipped = 0;
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(',');
    const quantity = Number(parts[1]);
    const unitCents = Number(parts[2]);
    if (parts.length !== 3 || !parts[0] || !Number.isInteger(quantity) || !Number.isInteger(unitCents)) {
      skipped++;
      continue;
    }
    lines.push({ description: parts[0].trim(), quantity, unitCents });
  }
  return { lines, skipped };
}

/** The subtotal in cents and the number of items. */
function totals(lines) {
  let subtotalCents = 0;
  let itemCount = 0;
  for (const l of lines) {
    subtotalCents += l.quantity * l.unitCents;
    itemCount += l.quantity;
  }
  return { subtotalCents, itemCount };
}

module.exports = { parseInvoice, totals };
