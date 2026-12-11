#!/usr/bin/env python3
"""Exact vs IVF-flat (approximate) nearest-neighbour search benchmark. numpy only.

Reproducible (fixed seeds). Prints ONE JSON object on stdout; progress goes to stderr.

Data: synthetic, unit-normalised float32 vectors of dimension 1024 (bge-m3 size).
  * "clustered": docs = normalise(topic_centre + noise); 2,000 topics; cos(doc, own centre) ~0.64,
    cos(two docs of one topic) ~0.4, cos(unrelated) ~0. Queries are drawn the same way, so the
    true top-10 is a set of near-tied topic-mates -- a hard-but-structured case for IVF.
  * "uniform": isotropic random unit vectors (worst case for any partitioning index), run only
    at N <= 100,000.
Real bge-m3 corpora differ; recall numbers here are a sanity check of the mechanism, not a
promise. Exact-search latency does NOT depend on the data distribution, only on N and d.

Usage:
  python bench.py                       # full run, N = 1e3 .. 1e6 (target: 16 cores, < 5 min)
  python bench.py --max-n 100000        # capped run (shared workstation)
"""
import argparse
import json
import math
import os
import platform
import sys
import time

import numpy as np

D = 1024
K = 10
SEED = 20261122
N_TOPICS = 2000
DOC_NOISE = 1.2       # |noise| relative to |centre|; gives cos(doc, centre) ~ 1/sqrt(1+1.2^2)
N_QUERIES = 100       # single-query latency samples per size
BATCH = 64            # batched-query throughput test
NPROBES = (1, 2, 4, 8, 16, 32, 64)
BUDGETS_MS = (10, 25, 50, 100)   # search-time budgets used to derive N thresholds


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def normalise(a):
    a /= np.linalg.norm(a, axis=1, keepdims=True)
    return a


def make_clustered(n, rng, centres, chunk=50_000):
    """Return (n, D) float32 unit vectors around topic centres, generated in chunks."""
    x = np.empty((n, D), dtype=np.float32)
    scale = np.float32(DOC_NOISE / math.sqrt(D))
    for s in range(0, n, chunk):
        e = min(n, s + chunk)
        t = rng.integers(0, len(centres), size=e - s)
        blk = rng.standard_normal((e - s, D), dtype=np.float32)
        blk *= scale
        blk += centres[t]
        x[s:e] = normalise(blk)
    return x


def make_uniform(n, rng, chunk=50_000):
    x = np.empty((n, D), dtype=np.float32)
    for s in range(0, n, chunk):
        e = min(n, s + chunk)
        x[s:e] = normalise(rng.standard_normal((e - s, D), dtype=np.float32))
    return x


def topk(scores, k=K):
    idx = np.argpartition(scores, -k)[-k:]
    return idx[np.argsort(-scores[idx])]


def pct(a, p):
    return float(np.percentile(np.asarray(a) * 1e3, p))


def bench_exact(x, queries):
    """Single-query exact search (matvec + top-k), as served today. Returns timings and truth."""
    for q in queries[:3]:                      # warm-up
        topk(x @ q)
    t_mv, t_tk, truth = [], [], []
    for q in queries:
        t0 = time.perf_counter()
        s = x @ q
        t1 = time.perf_counter()
        idx = topk(s)
        t2 = time.perf_counter()
        t_mv.append(t1 - t0)
        t_tk.append(t2 - t1)
        truth.append(idx)
    tot = np.add(t_mv, t_tk)
    # batched: BATCH queries in one GEMM
    qb = queries[:BATCH]
    t0 = time.perf_counter()
    sb = x @ qb.T
    np.argpartition(sb, -K, axis=0)[-K:]
    tb = time.perf_counter() - t0
    return {
        "p50_ms": pct(tot, 50), "p95_ms": pct(tot, 95),
        "matvec_p50_ms": pct(t_mv, 50), "topk_p50_ms": pct(t_tk, 50),
        "batch64_ms_per_query": tb * 1e3 / len(qb),
        "matrix_gb_f32": x.nbytes / 1e9,
    }, np.array(truth)


def spherical_kmeans(x, nlist, rng, iters=8, train_max=100_000):
    n = len(x)
    ntrain = min(n, max(nlist * 40, 20_000), train_max)
    tr = x[np.sort(rng.choice(n, size=ntrain, replace=False))]
    c = tr[rng.choice(ntrain, size=nlist, replace=False)].copy()
    for _ in range(iters):
        a = np.argmax(tr @ c.T, axis=1)
        newc = np.zeros_like(c)
        np.add.at(newc, a, tr)
        empty = np.linalg.norm(newc, axis=1) == 0
        if empty.any():                         # re-seed empty clusters
            newc[empty] = tr[rng.choice(ntrain, size=int(empty.sum()), replace=False)]
        c = normalise(newc)
    return c, ntrain


def assign(x, c, chunk=100_000):
    out = np.empty(len(x), dtype=np.int32)
    for s in range(0, len(x), chunk):
        out[s:s + chunk] = np.argmax(x[s:s + chunk] @ c.T, axis=1)
    return out


def bench_ivf(x, queries, truth, rng, mem_budget_gb):
    n = len(x)
    nlist = int(2 ** round(math.log2(max(16, math.sqrt(n)))))   # ~sqrt(N), power of two
    t0 = time.perf_counter()
    c, ntrain = spherical_kmeans(x, nlist, rng)
    t1 = time.perf_counter()
    a = assign(x, c)
    order = np.argsort(a, kind="stable")
    counts = np.bincount(a, minlength=nlist)
    offs = np.concatenate(([0], np.cumsum(counts)))
    contiguous = (x.nbytes * 2) / 1e9 <= mem_budget_gb
    xs = x[order] if contiguous else None      # list-contiguous copy (how a real IVF stores it)
    t2 = time.perf_counter()

    def search(q, nprobe):
        lists = np.argpartition(c @ q, -nprobe)[-nprobe:]
        if contiguous:
            parts_s = [xs[offs[l]:offs[l + 1]] @ q for l in lists]
            parts_i = [order[offs[l]:offs[l + 1]] for l in lists]
        else:
            parts_i = [order[offs[l]:offs[l + 1]] for l in lists]
            parts_s = [x[i] @ q for i in parts_i]
        s = np.concatenate(parts_s)
        ids = np.concatenate(parts_i)
        if len(s) <= K:
            return ids[np.argsort(-s)], len(s)
        return ids[topk(s)], len(s)

    res = []
    for nprobe in NPROBES:
        if nprobe > nlist:
            break
        for q in queries[:3]:
            search(q, nprobe)
        lat, rec, scanned = [], [], []
        for q, tr in zip(queries, truth):
            t = time.perf_counter()
            ids, m = search(q, nprobe)
            lat.append(time.perf_counter() - t)
            rec.append(len(np.intersect1d(ids, tr)) / K)
            scanned.append(m)
        res.append({
            "nprobe": nprobe, "recall_at_10": float(np.mean(rec)),
            "min_recall_at_10": float(np.min(rec)),
            "p50_ms": pct(lat, 50), "p95_ms": pct(lat, 95),
            "frac_scanned": float(np.mean(scanned) / n),
        })
    del xs
    return {
        "nlist": nlist, "train_vectors": ntrain, "storage": "contiguous" if contiguous else "gather",
        "train_s": t1 - t0, "assign_and_layout_s": t2 - t1,
        "list_size_min_max": [int(counts.min()), int(counts.max())],
        "by_nprobe": res,
    }


def fit_threshold(points):
    """Least-squares fit latency_ms = a + b*N over N >= 10,000; return N at each budget."""
    pts = [(n, ms) for n, ms in points if n >= 10_000]
    if len(pts) < 2:
        return None
    n = np.array([p[0] for p in pts], float)
    y = np.array([p[1] for p in pts], float)
    b, a = np.polyfit(n, y, 1)
    out = {"fixed_ms": float(a), "ms_per_100k_docs": float(b * 1e5)}
    for B in BUDGETS_MS:
        out[f"N_at_{B}ms"] = int((B - a) / b) if b > 0 else None
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-n", type=int, default=1_000_000)
    ap.add_argument("--sizes", default="1000,10000,30000,100000,300000,1000000")
    ap.add_argument("--ivf-sizes", default="10000,100000,1000000")
    ap.add_argument("--mem-budget-gb", type=float, default=10.0,
                    help="if 2x the matrix exceeds this, IVF gathers rows instead of copying")
    args = ap.parse_args()
    sizes = sorted(n for n in map(int, args.sizes.split(",")) if n <= args.max_n)
    ivf_sizes = set(n for n in map(int, args.ivf_sizes.split(",")) if n <= args.max_n)
    nmax = max(sizes)
    T0 = time.perf_counter()

    rng = np.random.default_rng(SEED)
    centres = normalise(rng.standard_normal((N_TOPICS, D), dtype=np.float32))
    log(f"generating {nmax} x {D} clustered vectors ...")
    t = time.perf_counter()
    X = make_clustered(nmax, np.random.default_rng(SEED + 1), centres)
    Q = make_clustered(N_QUERIES, np.random.default_rng(SEED + 2), centres)
    gen_s = time.perf_counter() - t

    exact, ivf = [], []
    for n in sizes:
        log(f"exact N={n}")
        r, truth = bench_exact(X[:n], Q)
        r["N"] = n
        exact.append(r)
        if n in ivf_sizes:
            log(f"ivf   N={n}")
            r = bench_ivf(X[:n], Q, truth, np.random.default_rng(SEED + 3), args.mem_budget_gb)
            r["N"] = n
            r["data"] = "clustered"
            ivf.append(r)

    # worst case: isotropic data, no cluster structure
    nu = min(100_000, nmax)
    if nu >= 10_000:
        log(f"ivf   N={nu} uniform (worst case)")
        del X
        Xu = make_uniform(nu, np.random.default_rng(SEED + 4))
        Qu = make_uniform(N_QUERIES, np.random.default_rng(SEED + 5))
        _, tu = bench_exact(Xu, Qu)
        r = bench_ivf(Xu, Qu, tu, np.random.default_rng(SEED + 3), args.mem_budget_gb)
        r["N"] = nu
        r["data"] = "uniform"
        ivf.append(r)

    try:
        blas = np.show_config(mode="dicts")["Build Dependencies"]["blas"]
        blas = {k: blas.get(k) for k in ("name", "version")}
    except Exception:
        blas = None
    out = {
        "bench": "exact-vs-ivf-flat", "seed": SEED, "dim": D, "k": K,
        "queries": N_QUERIES, "topics": N_TOPICS,
        "machine": {"cpu_count": os.cpu_count(), "platform": platform.platform(),
                    "numpy": np.__version__, "blas": blas},
        "generate_s": gen_s,
        "exact": exact,
        "exact_threshold_fit": fit_threshold([(r["N"], r["p50_ms"]) for r in exact]),
        "exact_threshold_fit_p95": fit_threshold([(r["N"], r["p95_ms"]) for r in exact]),
        "ivf": ivf,
        "total_s": time.perf_counter() - T0,
    }
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
