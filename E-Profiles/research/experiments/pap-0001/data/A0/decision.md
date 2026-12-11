# Decision: stay exact up to about 1M records

**Decision.** Keep exact search with numpy: a resident float32 matrix, one matrix-vector product, then
argpartition for top-k. No ANN index below about 1M records. It would save milliseconds on queries that
spend 500-1100 ms on embedding, and it would put quality at risk.

## Evidence (`bench.py`, local run up to N = 100k)

| N | exact p50 | p95 | matrix |
|---|---|---|---|
| 10k | 0.47 ms | 0.59 ms | 41 MB |
| 100k | 6.96 ms | 7.47 ms | 410 MB |
| 1M (linear fit) | ~74 ms | ~78 ms | 4.1 GB |

- Linear: about 7.4 ms per 100k records, limited by memory bandwidth. Expect 70-200 ms at 1M on the server.
- IVF-flat (about sqrt(N) lists) at 100k, clustered data with close neighbours:
  - Recall@10 0.97 (worst query 0.6) needed 25% of the corpus scanned, at 4.1 ms against 7.0 ms for exact.
  - At 6% scanned, recall@10 was 0.91.
  - On unclustered data, recall@10 was only 0.39.
  - Under 2x saved, for a real quality loss.

## Thresholds

1. **Under 300k records** (exact under 25 ms): change nothing.
2. **300k-1M:** stay exact. Load the matrix once and append to it. Limit BLAS threads so search and
   embedding do not compete for cores.
3. **Add ANN only when one of these holds on the server:**
   - exact p95 is over 100 ms,
   - search is over 15% of end-to-end p95,
   - or N is over about 1.3M (where the local fit reaches 100 ms).

   Then use HNSW (hnswlib or faiss, M = 32, efConstruction = 200). Raise efSearch until recall@10 against
   exact is at least 0.99. Keep exact search as the fallback and the source of ground truth.
4. **Memory:** RAM runs out at about 2.5-3M records (float32, 14 GB free). Beyond that, store float16 or
   int8 vectors and rerank the top results exactly.

## The real bottleneck: embedding

390 s for 823 documents is 0.47 s per document on the same 16 cores:

- 100k documents take about 13 hours.
- 1M documents take about 5.5 days of the whole machine, and query latency suffers meanwhile.

Fixes:

- Embed only new or changed records (cache vectors by content hash).
- Run bulk embedding in batches at low priority or on other hardware.
- Cap the token count of long texts.
- Consider int8/ONNX bge-m3, re-checked on the blind set.

Query embedding remains most of each query's latency at every N.

## Risks

- **Synthetic data.** Exact latency is data-independent; IVF recall numbers only show the mechanism.
- **Contention.** Search and embedding share cores and memory bandwidth.
- **Index drift.** An ANN index needs rebuilding or re-tuning each time N roughly doubles.
- **Coarse blind set.** At 29/30, one query is 3.3 points; too coarse to catch small ANN losses.

## How quality will be checked

- Run any ANN behind a flag, in shadow mode next to exact search.
- Require mean recall@10 of at least 0.99 against exact, with no query below 0.8, on at least 1,000 real
  or logged queries.
- The blind set must still score 29/30 with the same queries hit.
- Repeat on every index rebuild.

## Measure before changing anything (on the 16-core server)

1. The full `bench.py` run up to 1M, and its threshold fit.
2. End-to-end p50/p95 split into embedding and search, including during bulk embedding.
3. Embedding time per document by length and batch size (did the 390 s include model load?).
4. Peak memory use with 1M vectors loaded.
