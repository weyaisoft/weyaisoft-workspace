# Expire pickup holds in per-office batches

Each office runs a sweep that clears up to the requested number of expired holds, oldest expiry first. Remove the contact details with the hold and keep a reconciliation receipt with the hold ID, office, optional counter reference, expiry and processing time. Install migration 002 before enabling the job.
