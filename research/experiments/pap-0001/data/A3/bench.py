"""Exact vs approximate (IVF-flat) vector search benchmark, numpy only.

Supports the thresholds in decision.md. Reproducible: fixed seeds, synthetic clustered
unit-normalised float32 vectors of dimension 1024 (bge-m3 shape).

Usage:
    python bench.py                    # N up to 1,000,000 (16-core server)
    python bench.py --max-n 100000     # local / shared workstation
    python bench.py --real vecs.npy    # also measure IVF recall on real corpus vectors (N x 1024)

Prints one JSON object. Measures, per N:
  * exact search latency (one query: matrix-vector product + top-k), all BLAS threads and
    1 BLAS thread (child process), p50/p95 ms
  * exact batched throughput (32 queries in one GEMM)
  * IVF-flat (numpy k-means coarse quantiser) build time, and recall@10 / latency per nprobe,
    against exact ground truth
Derived (not measured): matrix memory, rough HNSW memory, embedding time from the task's facts.

Caveats: synthetic data has no real semantic structure, so ANN recall here is NOT a stand-in
for recall on the real corpus; it shows the latency/recall trade-off shape only. The numpy IVF
gathers candidate rows per query, so its latency is pessimistic versus faiss/hnswlib.
A time guard skips optional parts if the run approaches the 5-minute budget.
"""
import argparse
import json
import os
import platform
import subprocess
import sys
import time

DIM = 1024
K = 10
SEED = 20261122
SIZES = [1_000, 10_000, 100_000, 300_000, 1_000_000]
TIME_BUDGET_S = 240.0  # stop optional work after this, leaving margin under 300 s


def _single_thread_child(sizes, reps):
    """Runs in a child process with BLAS limited to one thread."""
    import numpy as np
    rng = np.random.default_rng(SEED + 7)
    nmax = max(sizes)
    X = np.empty((nmax, DIM), dtype=np.float32)
    step = 50_000
    for s in range(0, nmax, step):
        X[s:s + step] = rng.random((min(step, nmax - s), DIM), dtype=np.float32) - 0.5
    q = rng.random(DIM, dtype=np.float32) - 0.5
    out = {}
    for n in sizes:
        Xn = X[:n]
        r = reps if n <= 300_000 else max(5, reps // 3)
        ts = []
        for _ in range(r):
            t0 = time.perf_counter()
            sc = Xn @ q
            np.argpartition(sc, -K)[-K:]
            ts.append((time.perf_counter() - t0) * 1e3)
        out[str(n)] = {"p50_ms": float(np.percentile(ts, 50)), "p95_ms": float(np.percentile(ts, 95))}
    print(json.dumps(out))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-n", type=int, default=1_000_000)
    ap.add_argument("--queries", type=int, default=200)
    ap.add_argument("--reps", type=int, default=30)
    ap.add_argument("--real", default=None, help="optional .npy of real unit-normalised vectors")
    ap.add_argument("--no-single-thread", action="store_true")
    ap.add_argument("--_child", default=None, help=argparse.SUPPRESS)
    args = ap.parse_args()

    if args._child:
        _single_thread_child([int(x) for x in args._child.split(",")], args.reps)
        return

    import numpy as np

    t_start = time.perf_counter()
    sizes = [n for n in SIZES if n <= args.max_n]
    if args.max_n not in sizes and args.max_n > 0:
        sizes.append(args.max_n)
    sizes = sorted(set(sizes))
    nmax = sizes[-1]
    res = {
        "meta": {
            "seed": SEED, "dim": DIM, "k": K, "sizes": sizes, "queries": args.queries,
            "cpu_count": os.cpu_count(), "platform": platform.platform(),
            "python": sys.version.split()[0], "numpy": np.__version__,
            "data": "synthetic: unit(0.3*g + 0.6*c_j + 0.75*noise), 2000 clusters in 64 super-clusters",
        },
        "exact": {}, "exact_1thread": {}, "ivf": {}, "derived": {}, "skipped": [],
    }

    # ---- exact, 1 BLAS thread: child process first (BLAS env must be set before numpy
    # loads; run before the parent allocates its matrix so peak RAM stays ~1 matrix) -------
    if not args.no_single_thread:
        env = dict(os.environ)
        for v in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
            env[v] = "1"
        try:
            p = subprocess.run(
                [sys.executable, os.path.abspath(__file__), "--_child", ",".join(map(str, sizes)),
                 "--reps", str(args.reps)],
                env=env, capture_output=True, text=True, timeout=90,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            d = json.loads(p.stdout.strip().splitlines()[-1])
            res["exact_1thread"] = {k: {kk: round(vv, 3) for kk, vv in v.items()} for k, v in d.items()}
        except Exception as e:  # noqa: BLE001
            res["skipped"].append(f"exact_1thread: {type(e).__name__}")
    else:
        res["skipped"].append("exact_1thread")

    # ---- data: two-level clusters + shared direction (embedding-like anisotropy) ----------
    rng = np.random.default_rng(SEED)
    n_super, n_clusters = 64, 2000
    g = rng.standard_normal(DIM).astype(np.float32)
    g /= np.linalg.norm(g)
    Sup = rng.standard_normal((n_super, DIM)).astype(np.float32)
    Sup /= np.linalg.norm(Sup, axis=1, keepdims=True)
    C = 0.6 * Sup[rng.integers(0, n_super, n_clusters)] + 0.8 * (
        rng.standard_normal((n_clusters, DIM)).astype(np.float32) / np.sqrt(DIM))
    C /= np.linalg.norm(C, axis=1, keepdims=True)
    t0 = time.perf_counter()
    X = np.empty((nmax, DIM), dtype=np.float32)
    perm_rng = np.random.default_rng(SEED + 1)
    step = 50_000
    for s in range(0, nmax, step):
        m = min(step, nmax - s)
        lab = perm_rng.integers(0, n_clusters, m)
        blk = rng.standard_normal((m, DIM), dtype=np.float32)
        blk *= 0.75 / np.sqrt(DIM)
        blk += 0.6 * C[lab]
        blk += 0.3 * g
        blk /= np.linalg.norm(blk, axis=1, keepdims=True)
        X[s:s + m] = blk
    res["meta"]["datagen_s"] = round(time.perf_counter() - t0, 2)

    # queries: perturbed corpus points (a real query has near neighbours, not an exact copy)
    qrng = np.random.default_rng(SEED + 2)

    def make_queries(n):
        src = qrng.integers(0, n, args.queries)
        Q = X[src] + qrng.standard_normal((args.queries, DIM), dtype=np.float32) * (0.5 / np.sqrt(DIM))
        Q /= np.linalg.norm(Q, axis=1, keepdims=True)
        return Q.astype(np.float32)

    def exact_topk(Xn, Q, k=K, batch=50):
        out = np.empty((len(Q), k), dtype=np.int64)
        for b in range(0, len(Q), batch):
            S = Q[b:b + batch] @ Xn.T
            idx = np.argpartition(S, -k, axis=1)[:, -k:]
            out[b:b + batch] = idx
        return out

    # ---- exact search -------------------------------------------------------------------
    for n in sizes:
        Xn = X[:n]
        Q = make_queries(n)
        r = args.reps if n <= 300_000 else max(10, args.reps // 2)
        Xn @ Q[0]  # warm
        ts = []
        for i in range(r):
            q = Q[i % len(Q)]
            t0 = time.perf_counter()
            sc = Xn @ q
            top = np.argpartition(sc, -K)[-K:]
            top[np.argsort(-sc[top])]
            ts.append((time.perf_counter() - t0) * 1e3)
        t0 = time.perf_counter()
        Xn @ Q[:32].T
        batch_ms = (time.perf_counter() - t0) * 1e3
        res["exact"][str(n)] = {
            "p50_ms": round(float(np.percentile(ts, 50)), 3),
            "p95_ms": round(float(np.percentile(ts, 95)), 3),
            "batch32_total_ms": round(batch_ms, 3),
            "batch32_per_query_ms": round(batch_ms / 32, 3),
            "matrix_gb": round(n * DIM * 4 / 1e9, 3),
        }

    # ---- IVF-flat (numpy) ---------------------------------------------------------------
    def kmeans(S, nlist, iters, seed):
        r = np.random.default_rng(seed)
        cent = S[r.choice(len(S), nlist, replace=False)].copy()
        for _ in range(iters):
            a = assign(S, cent)
            sums = np.zeros_like(cent)
            _segment_sum(S, a, sums)
            cnt = np.bincount(a, minlength=nlist)
            empty = cnt == 0
            cent = np.where(empty[:, None], cent, sums)
            cent /= np.linalg.norm(cent, axis=1, keepdims=True)  # spherical k-means
        return cent

    def _segment_sum(S, a, sums):
        order = np.argsort(a, kind="stable")
        a_s = a[order]
        bounds = np.flatnonzero(np.diff(a_s)) + 1
        starts = np.concatenate(([0], bounds))
        red = np.add.reduceat(S[order], starts, axis=0)
        sums[a_s[starts]] = red

    def assign(S, cent, batch=20_000):
        a = np.empty(len(S), dtype=np.int64)
        for b in range(0, len(S), batch):
            a[b:b + batch] = np.argmax(S[b:b + batch] @ cent.T, axis=1)
        return a

    def ivf_eval(Xn, Q, gt, label):
        n = len(Xn)
        nlist = max(8, int(round(4 * np.sqrt(n))))
        t0 = time.perf_counter()
        train = Xn[np.random.default_rng(SEED + 3).choice(n, min(n, 16 * nlist, 64_000), replace=False)]
        cent = kmeans(train, nlist, iters=8, seed=SEED + 4)
        train_s = time.perf_counter() - t0
        t0 = time.perf_counter()
        a = assign(Xn, cent)
        order = np.argsort(a, kind="stable")
        bounds = np.searchsorted(a[order], np.arange(nlist + 1))
        add_s = time.perf_counter() - t0
        out = {"nlist": nlist, "train_s": round(train_s, 2), "add_s": round(add_s, 2), "nprobe": {}}
        for nprobe in (1, 4, 16, 64):
            if nprobe > nlist:
                continue
            if time.perf_counter() - t_start > TIME_BUDGET_S:
                res["skipped"].append(f"ivf {label} nprobe={nprobe}")
                continue
            ts, hits, cands = [], 0, 0
            for qi, q in enumerate(Q):
                t1 = time.perf_counter()
                lists = np.argpartition(cent @ q, -nprobe)[-nprobe:]
                ids = np.concatenate([order[bounds[l]:bounds[l + 1]] for l in lists])
                sc = Xn[ids] @ q
                kk = min(K, len(ids))
                top = ids[np.argpartition(sc, -kk)[-kk:]]
                ts.append((time.perf_counter() - t1) * 1e3)
                hits += len(np.intersect1d(top, gt[qi]))
                cands += len(ids)
            out["nprobe"][str(nprobe)] = {
                "recall_at_10": round(hits / (K * len(Q)), 4),
                "p50_ms": round(float(np.percentile(ts, 50)), 3),
                "p95_ms": round(float(np.percentile(ts, 95)), 3),
                "mean_candidates": int(cands / len(Q)),
            }
        return out

    for n in sizes:
        if n < 10_000:
            continue  # IVF pointless below this; exact is sub-millisecond
        if time.perf_counter() - t_start > TIME_BUDGET_S * 0.6:
            res["skipped"].append(f"ivf N={n}")
            continue
        Xn = X[:n]
        Q = make_queries(n)
        t0 = time.perf_counter()
        gt = exact_topk(Xn, Q)
        gt_s = time.perf_counter() - t0
        r = ivf_eval(Xn, Q, gt, str(n))
        r["ground_truth_s"] = round(gt_s, 2)
        res["ivf"][str(n)] = r

    if args.real:
        R = np.load(args.real).astype(np.float32)
        R /= np.linalg.norm(R, axis=1, keepdims=True)
        X = R  # make_queries perturbs real points
        Q = make_queries(len(R))
        gt = exact_topk(R, Q)
        res["ivf"]["real_" + str(len(R))] = ivf_eval(R, Q, gt, "real")

    # ---- derived, from the task's facts (not measured here) -----------------------------
    emb_s_per_doc = 390.0 / 823
    for n in sizes + ([1_000_000] if nmax < 1_000_000 else []):
        res["derived"][str(n)] = {
            "float32_matrix_gb": round(n * DIM * 4 / 1e9, 3),
            "hnsw_extra_links_gb_M16": round(n * (2 * 16 + 16 * 0.07) * 4 / 1e9, 3),
            "embed_all_docs_hours_at_measured_rate": round(n * emb_s_per_doc / 3600, 1),
        }
    res["meta"]["total_s"] = round(time.perf_counter() - t_start, 1)
    print(json.dumps(res))


if __name__ == "__main__":
    main()
