#!/usr/bin/env python3
"""pap-0001 ground truth: exact (brute-force) top-10 search cost for bge-m3-shaped vectors
(1024-d, unit-normalised float32) on the Ubuntu PC, the machine E-Profiles' retrieval runs on.

Measures, for N in 10k, 100k, 1M: memory of the matrix, single-query latency (median and p95
of 50 queries, matrix-vector product + argpartition), and batch throughput (64 queries).
Random unit vectors: exact-search cost depends only on N and d, not on the data distribution.

python measure_exact.py > exact-ubuntu.json
"""
import json
import os
import platform
import time

import numpy as np

D, K = 1024, 10


def run(n, rng):
    x = rng.standard_normal((n, D), dtype=np.float32)
    x /= np.linalg.norm(x, axis=1, keepdims=True)
    q = rng.standard_normal((64, D), dtype=np.float32)
    q /= np.linalg.norm(q, axis=1, keepdims=True)
    single = []
    for i in range(50):
        t = time.perf_counter()
        s = x @ q[i % 64]
        top = np.argpartition(-s, K)[:K]
        top = top[np.argsort(-s[top])]
        single.append((time.perf_counter() - t) * 1000)
    t = time.perf_counter()
    s = q @ x.T
    np.argpartition(-s, K, axis=1)[:, :K]
    batch_ms = (time.perf_counter() - t) * 1000
    single.sort()
    return {"n": n, "dim": D, "matrix_mb": round(x.nbytes / 2**20, 1),
            "single_query_ms_median": round(single[len(single) // 2], 2),
            "single_query_ms_p95": round(single[int(len(single) * 0.95) - 1], 2),
            "batch64_ms_total": round(batch_ms, 1),
            "batch64_ms_per_query": round(batch_ms / 64, 3)}


def main():
    rng = np.random.default_rng(0)
    out = {"machine": platform.node(), "cpus": os.cpu_count(), "numpy": np.__version__,
           "measured_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "results": []}
    for n in (10_000, 100_000, 1_000_000):
        out["results"].append(run(n, rng))
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
