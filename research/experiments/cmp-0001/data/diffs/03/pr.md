# Render thumbnails concurrently with a per-job timeout

Batch runs were processing jobs one at a time, so a nightly batch of a few thousand images took over an hour. `RunBatch` now renders up to `Concurrency` jobs in parallel (default 4) using a semaphore, and each job gets its own timeout (default 30s) so a stuck storage read can't stall the batch.

- New `Options` struct and `NewWorkerWithOptions`; `NewWorker` keeps its signature and uses the defaults.
- `Result.Failed` is now sorted by job ID, since completion order is no longer deterministic.
