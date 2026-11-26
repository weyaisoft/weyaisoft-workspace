# ledger-kit

Invoices and money for the billing service, in integer cents.

## API

- `parseInvoice(text)`: reads lines of `description,quantity,unitCents`; returns `{ lines, skipped }`.
- `totals(lines)`: `{ subtotalCents, itemCount }`.
- `formatCents(cents)`: `"$12.34"` from `1234`.
- `toCents(text)`: `1234` from `"12.34"`.
- `VERSION`: the library's version.

## Options

`parseInvoice` takes no options yet.

## Development

`npm test` runs the tests; `npm run build` checks every module loads and writes `dist/manifest.json`.
