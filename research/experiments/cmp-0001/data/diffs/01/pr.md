# Add filtering, sorting and pagination to GET /orders

Customers with long order histories were getting every order in one response. This adds query parameters to `GET /orders`:

- `status` — comma-separated list of statuses to include (e.g. `status=paid,shipped`); unknown values return 400.
- `page` (1-based, default 1) and `pageSize` (default 20, max 100).
- `sort` — `created_at`, `total_cents` or `status`, optionally followed by `asc`/`desc`; defaults to newest first.

The response now returns `{ orders, total, page, pageSize }` so the frontend can render page controls. `OrderRepository.listForCustomer` takes an options object and returns the page plus the total count.
