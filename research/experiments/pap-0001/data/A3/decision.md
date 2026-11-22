# Decision: exact search vs ANN index

**Keep exact search now. Plan HNSW as a supplement (exact stays) at about 0.7-1M records, added only when a measured trigger fires.** The real bottleneck is embedding.

## Numbers (bench.py, local, N ≤ 100k, shared workstation)

| N | exact p50 (all threads) | exact p50 (1 thread) | matrix |
|---|---|---|---|
| 1k | 0.1 ms | 0.04 ms | 4 MB |
| 10k | 0.3 ms | 0.6 ms | 41 MB |
| 100k | 6.6 ms | 7.2-13.5 ms (two runs) | 0.41 GB |

Exact search is memory-bandwidth bound, at about 65-135 ns per vector. Extrapolated: about 35-70 ms at 500k and **about 65-135 ms at 1M**, against 0.5-1.1 s of query embedding. Even at 1M, search is about 6-25% of query time, and the 4.1 GB matrix fits in the 14 GB free. The server run of `bench.py` must confirm these numbers.

## Thresholds

- **Under 100k:** exact only. Search is under 2% of query time (about 0.1 ms today).
- **100k-500k:** exact. Build the recall harness and run `bench.py --real` on the real vectors.
- **Add ANN at the first of:** (a) server exact p95 above **50 ms** (expected at about 0.7M); (b) QPS × search CPU time above about 10% of the cores, because search competes with embedding; (c) matrix above about 6 GB (about 1.5M vectors).
- **Design:** HNSW with inner product (hnswlib or faiss), M = 32, efConstruction = 200, efSearch starting at 128 and raised until the gate passes. Take the top 50 and re-rank them exactly. Keep the float32 matrix for re-ranking and the fallback. At 1M that is about 4.1 GB of vectors plus about 0.26 GB of links. Alternative: IVF-flat with nlist ≈ 4√N and nprobe 16-64.

## Real bottleneck: embedding

390 s / 823 = 0.47 s per document on all 16 cores. That is **13 h for 100k and about 132 h (5.5 days) for 1M**; every model change costs a full re-embed. Ingest shares CPUs with query embedding, which dominates query time at every size up to 1M. Fix this first: embed only new records, run ingest with capped threads, then measure a quantised or ONNX bge-m3 or a GPU against the blind set.

## Quality check

With 30 blind queries, one query is 3.3 points, so small losses cannot be seen. The gate for every ANN build or parameter change:
1. On real vectors, compare ANN with exact top-10 over at least 1,000 queries (blind set plus corpus-derived queries). Require mean recall@10 ≥ 0.99 and a per-query minimum ≥ 0.9.
2. On the blind set, the top-3 must match exact on all 30 queries, so hit@3 stays 29/30.
3. Shadow check: run 1% of live queries through exact as well, and alert if recall@10 falls below 0.98.

## Risks

- Synthetic recall (1.0 at nprobe ≥ 16) does not carry over. Unstructured random vectors reached only 0.89 at nprobe 64.
- Graph indexes have no worst-case guarantee. The context's paper claim arxiv-2310.19126-claim-0004 shows failures on constructed hard instances, so keep the fallback and the monitoring. The context's unverified record antirez-meth-0005 (tune ef per dataset against an exact scan) matches gate 1.
- BLAS threads used by exact search can starve embedding.
- HNSW update, delete and rebuild costs are not measured.

## Measure first

- The server run of `bench.py`: exact p50 and p95 at 300k and 1M, with 16 threads and 1 thread.
- In production: embedding vs search time, QPS, growth rate, free RAM.
- `bench.py --real` on the actual vectors.
