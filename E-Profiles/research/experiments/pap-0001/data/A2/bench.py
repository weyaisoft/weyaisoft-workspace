"""Exact vs approximate (IVF-Flat) vector search benchmark, numpy only.

Reproducible (fixed seeds, per-chunk seeding so every corpus prefix is identical
whatever --max-n is). Prints ONE JSON object.

Corpus: synthetic unit-normalised float32 vectors, d=1024, shaped roughly like
sentence embeddings (a shared "anisotropy" direction + topic centres + noise), so
unrelated pairs have cosine ~0.3 and same-topic pairs ~0.6. Synthetic recall
numbers are NOT a substitute for recall on the real bge-m3 corpus; latency and
memory numbers are, because exact search cost depends only on N and d.

What it measures per corpus size N:
  * exact search (X @ q + argpartition top-k): single-query p50/p95/max, and the
    per-query cost when queries are batched;
  * memory of the float32 matrix;
  * IVF-Flat (spherical k-means, nlist ~ sqrt(N)) build time, extra memory, and
    recall@10 / top-3 agreement vs exact, with latency, over an nprobe sweep.
Plus a projection of the embedding (ingest) cost from the task's measured
390 s / 823 docs, which bench cannot measure without the model.

Usage:  python bench.py                 # N = 1e3 .. 1e6 (the 16-core server)
        python bench.py --max-n 100000  # local, shared workstation
        python bench.py --no-ivf        # exact search only
Peak RAM at N=1e6: ~8.5 GB (corpus 4.1 GB + its IVF-ordered copy).
"""
import argparse
import json
import os
import platform
import time

import numpy as np

D = 1024
K = 10
CHUNK = 65536
SEED = 20261122
SIZES = [1_000, 10_000, 30_000, 100_000, 300_000, 1_000_000]
N_TOPICS = 2_000
EMBED_S_PER_DOC = 390.0 / 823.0  # task fact: full re-embed of 823 docs took 390 s
QUERY_EMBED_S = (0.5, 1.1)        # task fact: end-to-end query, mostly embedding


def _normalise(x):
    x /= np.linalg.norm(x, axis=1, keepdims=True)
    return x


def _model():
    rng = np.random.default_rng([SEED, 0])
    common = rng.standard_normal(D, dtype=np.float32)
    common /= np.linalg.norm(common)
    centres = _normalise(rng.standard_normal((N_TOPICS, D), dtype=np.float32))
    return common, centres


def _draw(rng, m, common, centres):
    t = rng.integers(0, N_TOPICS, m)
    x = rng.standard_normal((m, D), dtype=np.float32) * np.float32(0.62 / np.sqrt(D))
    x += centres[t] * np.float32(0.62)
    x += common * np.float32(0.55)
    return _normalise(x)


def make_corpus(n):
    common, centres = _model()
    X = np.empty((n, D), dtype=np.float32)
    for c, s in enumerate(range(0, n, CHUNK)):
        e = min(n, s + CHUNK)
        rng = np.random.default_rng([SEED, 1, c])
        X[s:e] = _draw(rng, CHUNK, common, centres)[: e - s]
    return X


def make_queries(nq, salt):
    common, centres = _model()
    return _draw(np.random.default_rng([SEED, 2, salt]), nq, common, centres)


def topk(scores, k):
    idx = np.argpartition(-scores, k - 1)[:k]
    return idx[np.argsort(-scores[idx])]


def exact_truth(X, Q, k=K):
    out = np.empty((len(Q), k), dtype=np.int64)
    for s in range(0, len(Q), 32):
        S = Q[s:s + 32] @ X.T
        for i, row in enumerate(S):
            out[s + i] = topk(row, k)
    return out


def pct(ts, p):
    return float(np.percentile(np.asarray(ts) * 1e3, p))


def bench_exact(X, Q):
    n = len(X)
    nq = 200 if n <= 100_000 else 60
    X @ Q[0]  # warm-up (page in, thread pool)
    ts = []
    for q in Q[:nq]:
        t0 = time.perf_counter()
        topk(X @ q, K)
        ts.append(time.perf_counter() - t0)
    b = 32
    t0 = time.perf_counter()
    reps = 0
    for s in range(0, min(len(Q), 128), b):
        S = Q[s:s + b] @ X.T
        for row in S:
            topk(row, K)
        reps += len(S)
    batched = (time.perf_counter() - t0) / reps
    return {
        "queries_timed": nq,
        "single_ms_p50": round(pct(ts, 50), 3),
        "single_ms_p95": round(pct(ts, 95), 3),
        "single_ms_max": round(pct(ts, 100), 3),
        "batched32_ms_per_query": round(batched * 1e3, 3),
        "corpus_bytes": int(X.nbytes),
        "corpus_gb": round(X.nbytes / 1e9, 3),
    }


def spherical_kmeans(S, nlist, iters, seed):
    rng = np.random.default_rng([SEED, 3, seed])
    C = S[rng.choice(len(S), nlist, replace=False)].copy()
    for _ in range(iters):
        a = assign(S, C)
        sums = np.zeros_like(C)
        _segsum(S, a, sums)
        counts = np.bincount(a, minlength=nlist)
        empty = counts == 0
        sums[empty] = S[rng.choice(len(S), int(empty.sum()), replace=False)]
        C = _normalise(sums)
    return C


def _segsum(S, a, out):
    order = np.argsort(a, kind="stable")
    bounds = np.searchsorted(a[order], np.arange(len(out) + 1))
    for j in range(len(out)):
        lo, hi = bounds[j], bounds[j + 1]
        if hi > lo:
            out[j] = S[order[lo:hi]].sum(axis=0)
    return out


def assign(X, C, chunk=16_384):
    a = np.empty(len(X), dtype=np.int32)
    for s in range(0, len(X), chunk):
        a[s:s + chunk] = np.argmax(X[s:s + chunk] @ C.T, axis=1)
    return a


def bench_ivf(X, Q, truth, nprobes):
    n = len(X)
    nlist = max(16, int(round(np.sqrt(n))))
    t0 = time.perf_counter()
    train_n = min(n, 64 * nlist, 100_000)
    sample = X[np.random.default_rng([SEED, 4]).choice(n, train_n, replace=False)]
    C = spherical_kmeans(sample, nlist, iters=8, seed=n)
    del sample
    t_train = time.perf_counter() - t0
    t1 = time.perf_counter()
    a = assign(X, C)
    perm = np.argsort(a, kind="stable")
    offsets = np.searchsorted(a[perm], np.arange(nlist + 1))
    Xp = X[perm]
    t_add = time.perf_counter() - t1
    sizes = np.diff(offsets)
    res = {
        "nlist": nlist,
        "train_vectors": train_n,
        "train_s": round(t_train, 2),
        "assign_and_layout_s": round(t_add, 2),
        "extra_bytes_excl_reordered_copy": int(C.nbytes + perm.nbytes + offsets.nbytes),
        "list_size_max_over_mean": round(float(sizes.max() / sizes.mean()), 2),
        "sweep": [],
    }
    nq = len(truth)
    for nprobe in nprobes:
        if nprobe > nlist:
            continue
        ts, rec, top1, top3 = [], 0.0, 0, 0
        for qi in range(nq):
            q = Q[qi]
            t0 = time.perf_counter()
            lists = np.argpartition(-(C @ q), nprobe - 1)[:nprobe]
            parts_s, parts_i = [], []
            for l in lists:
                lo, hi = offsets[l], offsets[l + 1]
                if hi > lo:
                    parts_s.append(Xp[lo:hi] @ q)
                    parts_i.append(perm[lo:hi])
            s = np.concatenate(parts_s)
            ids = np.concatenate(parts_i)
            kk = min(K, len(s))
            got = ids[topk(s, kk)]
            ts.append(time.perf_counter() - t0)
            t = truth[qi]
            rec += len(set(got.tolist()) & set(t.tolist())) / K
            top1 += int(len(got) > 0 and got[0] == t[0])
            top3 += int(set(got[:3].tolist()) == set(t[:3].tolist()))
        res["sweep"].append({
            "nprobe": nprobe,
            "fraction_scanned": round(nprobe / nlist, 4),
            "recall_at_10": round(rec / nq, 4),
            "top1_agree": round(top1 / nq, 4),
            "top3_set_agree": round(top3 / nq, 4),
            "ms_p50": round(pct(ts, 50), 3),
            "ms_p95": round(pct(ts, 95), 3),
        })
    del Xp
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-n", type=int, default=1_000_000)
    ap.add_argument("--no-ivf", action="store_true")
    ap.add_argument("--ivf-min-n", type=int, default=10_000)
    args = ap.parse_args()
    sizes = [n for n in SIZES if n <= args.max_n]
    if args.max_n not in sizes and args.max_n > 0:
        sizes.append(args.max_n)
    T0 = time.perf_counter()
    t = time.perf_counter()
    Xall = make_corpus(max(sizes))
    gen_s = time.perf_counter() - t
    Q = make_queries(200, 0)
    out = {
        "bench": "exact-vs-ivf numpy, d=1024 float32 cosine",
        "seed": SEED,
        "host": {"platform": platform.platform(), "cpu_count": os.cpu_count(),
                 "numpy": np.__version__, "python": platform.python_version()},
        "corpus_generation_s": round(gen_s, 2),
        "k": K,
        "sizes": [],
    }
    for n in sizes:
        X = Xall[:n]
        row = {"n": n, "exact": bench_exact(X, Q)}
        hours = n * EMBED_S_PER_DOC / 3600
        row["projected_full_embed_hours_at_measured_rate"] = round(hours, 2)
        if not args.no_ivf and n >= args.ivf_min_n:
            truth = exact_truth(X, Q)
            row["ivf_flat"] = bench_ivf(X, Q, truth, [1, 2, 4, 8, 16, 32, 64])
        out["sizes"].append(row)
    # Linear fit of exact single-query p50 vs N over the largest sizes (bandwidth-bound regime).
    big = [r for r in out["sizes"] if r["n"] >= 10_000]
    if len(big) >= 2:
        ns = np.array([r["n"] for r in big], float)
        ms = np.array([r["exact"]["single_ms_p50"] for r in big], float)
        slope, icpt = np.polyfit(ns, ms, 1)
        out["exact_fit_ms_per_million"] = round(float(slope * 1e6), 2)
        out["exact_fit_intercept_ms"] = round(float(icpt), 3)
        for budget in (50, 100, 200):
            out[f"exact_p50_exceeds_{budget}ms_at_n"] = (
                int((budget - icpt) / slope) if slope > 0 else None)
    out["task_facts_used"] = {"embed_s_per_doc": round(EMBED_S_PER_DOC, 4),
                              "query_embed_s": QUERY_EMBED_S}
    out["total_s"] = round(time.perf_counter() - T0, 1)
    print(json.dumps(out))


if __name__ == "__main__":
    main()
