# Exact vs ANN search: decision

**Keep exact search up to at least 1,000,000 records. Add no ANN index now.** The real bottleneck is embedding, not search.

## Numbers
`bench.py` was run locally up to N=100k (synthetic 1024-d vectors):

| N | exact p50/p95 | batched (32) per query | matrix |
|---|---|---|---|
| 30k | 1.1/1.7 ms | 0.22 ms | 123 MB |
| 100k | 7.1/10.0 ms | 1.2 ms | 410 MB |

Above cache size, the cost is linear and limited by memory bandwidth: about **79 ms per million vectors**. At 1M that projects to ~80 ms per query and 4.1 GB RAM (29% of the 14 GB free). Query embedding already takes 500–1,100 ms, so exact search adds 7–16%. Today it adds 0.1 ms.

Embedding at the measured 0.47 s per document costs **13 h for 100k** and **132 h (5.5 days) for 1M** on the same CPUs that serve queries, and every model change means re-embedding everything. The fix is incremental embedding, cached by a hash of the text and the model version, plus off-peak batch ingest and possibly a GPU. An index does not help here.

## ANN triggers (first one to fire)
1. Exact p95 on the server goes **above 100 ms**. The local fit puts this at about **1.28M** records (50 ms at about 650k). Confirm with `bench.py` at 1M on the server.
2. Sustained load reaches 3 or more queries per second at 1M, so search competes with embedding for memory bandwidth and cores.
3. Query embedding gets much faster (GPU or cache), so search becomes the main share of latency.

Cheaper steps come first. Batch concurrent queries, which is 6× cheaper per query in the bench, and keep one contiguous float32 matrix. If RAM becomes the limit, quantise (float16 or int8 with exact rescoring). HNSW does not save memory.

## Design if a trigger fires
- **HNSW-Flat with inner product** (hnswlib or faiss): M=32, efConstruction=200, efSearch starting at 128 and raised until the gate passes. Graph overhead is about 0.26 GB at 1M. Take the top 100 and rerank them exactly. Keep exact for evaluation and fallback.
- From the context claims (the authors' results under their own conditions): a flat NSW graph matched hierarchical HNSW on 1M–100M high-dimensional sets (arxiv-2412.01940). Graph indexes have no worst-case guarantee and can degrade badly on hard instances (arxiv-2310.19126). So recall is monitored, never assumed.
- Alternative: IVF-Flat with nlist ≈ √N. At 100k in the bench, recall@10 was 0.986 at nprobe 8 and 0.998 at nprobe 16, scanning 2.5–5% of the corpus. This is synthetic data, so treat it as illustration only.

## Quality gate
- Blind set: hit@3 stays **29/30 with the same queries hit**. Any change blocks release.
- At least 1,000 real queries: **recall@10 vs exact ≥ 0.99** and **top-3 agreement ≥ 0.98**.
- 1–2 weeks of shadow mode logging disagreements. Then a nightly check of 200 sampled queries, ANN vs exact, alarming below 0.98. Rebuild after more than 10% churn.

## Risks
The data is synthetic: latency and memory carry over, recall does not. The local machine is not the server. BLAS threads compete with embedding for the CPUs. Reloads can double peak RAM (the bench peaks at about 8.5 GB at 1M).

## Measure first
1. `bench.py` at 1M on the server.
2. A per-stage latency breakdown of real queries and the actual query rate.
3. Embedding throughput at the best batch size and thread count, and the corpus growth rate.
4. Recall of any candidate index on the **real bge-m3 vectors** and the blind set.
