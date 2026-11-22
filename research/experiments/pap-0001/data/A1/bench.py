"""Exact vs IVF (approximate) top-k search benchmark, numpy only.

Usage:  python bench.py [--max-n 1000000] [--queries 200] [--seed 0]
Prints one JSON object. Synthetic, unit-normalised float32 vectors, d=1024
(the bge-m3 dense size). Fixed seeds, so data, queries and recall numbers are
reproducible; latencies depend on the machine.

What it measures
  1. exact: one query = X @ q (BLAS sgemv) + argpartition top-k, at several N.
     A linear fit gives ms per million vectors and the N at which exact search
     would cross a latency budget (20 / 50 / 100 ms).
  2. ivf: an IVF-flat index (spherical k-means, nlist ~ sqrt(N)), recall@10,
     recall@3 and identical-top-3 rate vs exact, and latency, per nprobe.
     Run on clustered data (like real embeddings) at 100k and max N, and on
     unclustered data (worst case for IVF) at 100k.
  3. memory of the float32 matrix, and the embedding cost implied by the
     task's measured 390 s / 823 documents (arithmetic, not measured here).

Peak RAM at N=1,000,000 is about 9 GB (matrix 4.1 GB + list-sorted copy for
IVF). Synthetic recall is NOT a substitute for recall on the real corpus.
"""
import argparse
import json
import math
import os
import platform
import time

import numpy as np

D = 1024
K = 10


def make_corpus(n, rng, n_centers, spread, chunk=50_000):
    """Unit vectors. n_centers=0 -> uniform on the sphere (no cluster structure)."""
    X = np.empty((n, D), dtype=np.float32)
    centers = None
    if n_centers:
        centers = rng.standard_normal((n_centers, D), dtype=np.float32)
        centers /= np.linalg.norm(centers, axis=1, keepdims=True)
    for a in range(0, n, chunk):
        b = min(n, a + chunk)
        noise = rng.standard_normal((b - a, D), dtype=np.float32)
        if centers is not None:
            lab = rng.integers(0, n_centers, size=b - a)
            noise *= spread
            noise += centers[lab]
        noise /= np.linalg.norm(noise, axis=1, keepdims=True)
        X[a:b] = noise
    return X


def make_queries(X, nq, rng, spread):
    """Queries near random corpus points (a query usually has a close match)."""
    idx = rng.integers(0, X.shape[0], size=nq)
    Q = X[idx] + spread * rng.standard_normal((nq, D), dtype=np.float32)
    Q /= np.linalg.norm(Q, axis=1, keepdims=True)
    return Q.astype(np.float32)


def topk(scores, k):
    part = np.argpartition(scores, -k)[-k:]
    return part[np.argsort(-scores[part])]


def exact_truth(X, Q, k, qchunk=50):
    out = np.empty((Q.shape[0], k), dtype=np.int64)
    for a in range(0, Q.shape[0], qchunk):
        S = Q[a:a + qchunk] @ X.T
        for i in range(S.shape[0]):
            out[a + i] = topk(S[i], k)
    return out


def pct(v, p):
    return float(np.percentile(np.asarray(v) * 1e3, p))


def time_exact(X, Q, k):
    topk(X @ Q[0], k)  # warm-up
    t = []
    for q in Q:
        t0 = time.perf_counter()
        topk(X @ q, k)
        t.append(time.perf_counter() - t0)
    # batched: 32 concurrent queries through one sgemm
    B = Q[:32]
    t0 = time.perf_counter()
    S = B @ X.T
    for i in range(S.shape[0]):
        topk(S[i], k)
    tb = (time.perf_counter() - t0) / B.shape[0]
    return {"p50_ms": round(pct(t, 50), 3), "p95_ms": round(pct(t, 95), 3),
            "batch32_ms_per_query": round(tb * 1e3, 3)}


def kmeans_sphere(X, nlist, rng, iters=10, sample=None):
    n = X.shape[0]
    sample = min(n, sample or 64 * nlist, 131_072)
    S = X[rng.choice(n, size=sample, replace=False)]
    C = S[rng.choice(sample, size=nlist, replace=False)].copy()
    for _ in range(iters):
        lab = np.argmax(S @ C.T, axis=1)
        cnt = np.bincount(lab, minlength=nlist)
        o = np.argsort(lab, kind="stable")
        starts = np.concatenate(([0], np.cumsum(cnt)[:-1]))
        newC = np.zeros_like(C)
        nz = cnt > 0
        newC[nz] = np.add.reduceat(S[o], starts[nz], axis=0)
        empty = cnt == 0
        if empty.any():  # re-seed empty lists
            newC[empty] = S[rng.choice(sample, size=int(empty.sum()), replace=False)]
        newC /= np.linalg.norm(newC, axis=1, keepdims=True)
        C = newC.astype(np.float32)
    return C


def build_ivf(X, rng, chunk=50_000):
    n = X.shape[0]
    nlist = max(16, int(round(math.sqrt(n))))
    t0 = time.perf_counter()
    C = kmeans_sphere(X, nlist, rng)
    lab = np.empty(n, dtype=np.int32)
    for a in range(0, n, chunk):
        lab[a:a + chunk] = np.argmax(X[a:a + chunk] @ C.T, axis=1)
    order = np.argsort(lab, kind="stable")
    offs = np.zeros(nlist + 1, dtype=np.int64)
    offs[1:] = np.cumsum(np.bincount(lab, minlength=nlist))
    Xs = X[order]  # list-contiguous copy
    build = time.perf_counter() - t0
    sizes = np.diff(offs)
    return {"C": C, "Xs": Xs, "order": order, "offs": offs, "nlist": nlist,
            "build_s": round(build, 2), "list_max": int(sizes.max()),
            "list_mean": round(float(sizes.mean()), 1)}


def ivf_search(ivf, q, nprobe, k):
    C, Xs, offs, order = ivf["C"], ivf["Xs"], ivf["offs"], ivf["order"]
    probes = np.argpartition(C @ q, -nprobe)[-nprobe:]
    ids, sc = [], []
    for p in probes:
        a, b = offs[p], offs[p + 1]
        if b > a:
            sc.append(Xs[a:b] @ q)
            ids.append(np.arange(a, b))
    sc = np.concatenate(sc)
    ids = np.concatenate(ids)
    kk = min(k, sc.shape[0])
    return order[ids[topk(sc, kk)]], int(sc.shape[0])


def eval_ivf(X, Q, truth, rng, nprobes):
    ivf = build_ivf(X, rng)
    rows = []
    for nprobe in nprobes:
        if nprobe > ivf["nlist"]:
            continue
        ivf_search(ivf, Q[0], nprobe, K)
        t, r10, r3, same3, scanned = [], [], [], [], []
        for qi, q in enumerate(Q):
            t0 = time.perf_counter()
            got, ns = ivf_search(ivf, q, nprobe, K)
            t.append(time.perf_counter() - t0)
            tr = truth[qi]
            r10.append(len(set(got[:10]) & set(tr[:10])) / 10)
            r3.append(len(set(got[:3]) & set(tr[:3])) / 3)
            same3.append(set(got[:3]) == set(tr[:3]))
            scanned.append(ns)
        rows.append({"nprobe": nprobe,
                     "recall@10": round(float(np.mean(r10)), 4),
                     "recall@3": round(float(np.mean(r3)), 4),
                     "top3_identical": round(float(np.mean(same3)), 4),
                     "min_recall@10": round(float(np.min(r10)), 2),
                     "scanned_frac": round(float(np.mean(scanned)) / X.shape[0], 4),
                     "p50_ms": round(pct(t, 50), 3), "p95_ms": round(pct(t, 95), 3)})
    out = {k_: ivf[k_] for k_ in ("nlist", "build_s", "list_max", "list_mean")}
    out["by_nprobe"] = rows
    del ivf
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-n", type=int, default=1_000_000)
    ap.add_argument("--queries", type=int, default=200)
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()
    T0 = time.perf_counter()
    rng = np.random.default_rng(args.seed)
    N = args.max_n
    spread = 0.03  # per-dim noise; cosine(doc, own centre) ~ 0.7
    n_centers = 2000  # fixed, so a given prefix N is the same data for any --max-n

    res = {"bench": "exact-vs-ivf numpy", "seed": args.seed, "dim": D, "k": K,
           "numpy": np.__version__, "python": platform.python_version(),
           "machine": platform.platform(), "cpu_count": os.cpu_count(),
           "queries": args.queries, "synthetic": {"clusters": n_centers,
           "spread": spread, "note": "synthetic data; recall must be re-measured on the real corpus"}}

    t = time.perf_counter()
    X = make_corpus(N, rng, n_centers, spread)
    Q = make_queries(X, args.queries, rng, spread)
    res["gen_s"] = round(time.perf_counter() - t, 2)

    # 1. exact search scaling (prefixes of one corpus)
    sizes = sorted({s for s in (1_000, 10_000, 30_000, 100_000, 300_000, 1_000_000, N) if s <= N})
    exact = []
    for n in sizes:
        r = time_exact(X[:n], Q[:50], K)
        r.update({"n": n, "matrix_gb": round(n * D * 4 / 1e9, 3)})
        exact.append(r)
    res["exact"] = exact
    big = [e for e in exact if e["n"] >= 30_000] or exact
    ns = np.array([e["n"] for e in big], float)
    p95 = np.array([e["p95_ms"] for e in big], float)
    slope, icpt = np.polyfit(ns, p95, 1)
    res["exact_fit"] = {"p95_ms_per_million": round(slope * 1e6, 2),
                        "intercept_ms": round(icpt, 3),
                        "n_at_budget_ms": {str(b): int((b - icpt) / slope) if slope > 0 else None
                                           for b in (20, 50, 100)}}

    # 2. IVF recall/latency on clustered data
    nprobes = (1, 2, 4, 8, 16, 32, 64, 128)
    ivf = {}
    for n in sorted({min(100_000, N), N}):
        Xn = X[:n]
        truth = exact_truth(Xn, Q, K)
        ivf[f"clustered_{n}"] = eval_ivf(Xn, Q, truth, np.random.default_rng(args.seed + 1), nprobes)
    del X, Xn
    # worst case (neighbours 2..k are near-ties here, so it bounds IVF from below): no cluster structure
    n = min(100_000, N)
    rng_u = np.random.default_rng(args.seed + 2)
    Xu = make_corpus(n, rng_u, 0, 0.0)
    Qu = make_queries(Xu, args.queries, rng_u, 0.03)
    ivf[f"uniform_{n}"] = eval_ivf(Xu, Qu, exact_truth(Xu, Qu, K),
                                   np.random.default_rng(args.seed + 3), nprobes)
    res["ivf"] = ivf

    # 3. costs implied by the task's measured facts (not measured here)
    s_per_doc = 390 / 823
    res["given_embedding"] = {
        "s_per_doc": round(s_per_doc, 3),
        "full_embed_hours": {str(n): round(n * s_per_doc / 3600, 1) for n in (10_000, 100_000, 1_000_000)},
        "query_embed_ms": [500, 1100]}
    res["runtime_s"] = round(time.perf_counter() - T0, 1)
    print(json.dumps(res))


if __name__ == "__main__":
    main()
