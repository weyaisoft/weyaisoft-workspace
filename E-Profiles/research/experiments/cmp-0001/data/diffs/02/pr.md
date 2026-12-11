# Deduplicate gateway readings and add daily summaries

Gateways re-send their last batch after a reconnect, so overlapping CSV exports produce duplicate readings. `ingest_files` now drops repeated (sensor, metric, timestamp) readings, keeping the last one seen, and logs how many were dropped.

Also adds `summarise_daily` and `write_daily_summaries`, which aggregate readings per sensor, metric and UTC day (count, mean, min, max) and write them to CSV for the reporting team. NaN gap markers are counted but excluded from the statistics.
