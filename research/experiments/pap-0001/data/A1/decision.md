# Decision: keep exact search; add ANN only past a measured budget

**Decision.** Keep exact numpy search. No ANN index now: at 823 records it only adds recall risk. Rerun `bench.py` on the server and act on the thresholds below. The real bottleneck is embedding, not search.

## Numbers (local run, `bench.py --max-n 100000`; see `local-100k.json`)

- Exact search, one query (sgemv + top-10): p95 0.3 ms at 10k, 1.0 ms at 30k, 6.7 ms at 100k. Memory-bandwidth bound (4 KB/vector). The fit is **about 81 ms per million vectors**, so about 20 ms at 260k and about 80 ms at 1M. That is under 15% of the 0.5–1.1 s query-embedding time, even at 1M.
- Batching 32 concurrent queries into one sgemm costs 0.48 ms/query at 100k, 12x cheaper than single queries.
- Memory: 4.1 GB float32 at 1M, about 30% of the 14 GB free. HNSW keeps the vectors and adds links, so it saves no RAM.
- IVF-flat (nlist=√N), clustered synthetic data, 100k: recall@10 0.93 at nprobe 1, 0.99 at 64 (2.6 ms against 6.7 ms exact), 0.998 at 128. Some queries still had recall 0 at mid nprobe. On unclustered data recall@10 was 0.61 at nprobe 128. Synthetic recall does not predict bge-m3 recall.

## Thresholds

1. **N < ~250k (exact p95 ≤ 20 ms):** exact only.
2. **~250k up to N where server exact p95 = 100 ms** (local fit ≈ 1.25M; the bench prints `n_at_budget_ms["100"]`): stay exact and batch concurrent queries. From ~300k, build ANN offline and run it in **shadow** (log ANN against exact, serve exact).
3. **Beyond that, or matrix > ~50% of free RAM (~1.7M vectors), or QPS × exact cost > ~30% CPU:** serve ANN with an exact re-rank.

**Design at step 3:** HNSW from a maintained library. The corpus grows by inserts; IVF centroids need retraining. Settings: M=32, efConstruction=200, efSearch tuned on our queries (start at 128). Take the top 100 candidates and re-rank them exactly with the float32 vectors. Keep exact search as a fallback flag. IVF-flat (nlist √N–4√N, nprobe tuned) is the fallback design. Build time at 1M is unmeasured; measure it first.

## Quality checks

The 30-query blind set is too small: one query is 3.3 points. Before ANN serves:
- Measure ANN against exact on ≥1,000 queries (logged real queries plus document-derived queries). Gates: mean recall@10 ≥ 0.99, identical top-3 ≥ 0.98, and per-query minimum reported.
- The blind set must return the **same top-3 IDs** as exact search, not only 29/30.
- Rerun on every rebuild or parameter change, and weekly on sampled live queries (exact scan off the hot path).
- The context file has an unverified example of this pattern (an HNSW-against-exact recall tool).

## Real bottleneck: embedding

- 390 s / 823 docs = 0.47 s/doc. A full embed takes 13 h at 100k and **~132 h (5.5 days) at 1M** on the same CPUs, and every model or chunking change repeats it.
- Query embedding is 5–10x exact search cost even at 1M. Bulk ingest competes with queries for the same cores.
- Mitigations: incremental, content-hashed embedding; persisted vectors; nice'd off-peak ingest; a cap on tokens per record; GPU or another model only after re-checking quality.

## Risks

- Silent recall loss.
- Parameter drift as the data changes.
- Rebuild time.
- Server memory bandwidth unlike this workstation's.
- The 390 s may include model load.

## Measure first

- `bench.py` at 1M on the server.
- Real query-embed p50/p95; per-doc embed time by length.
- Peak QPS; free RAM with the model loaded.
- ANN recall on the real corpus past ~100k.
