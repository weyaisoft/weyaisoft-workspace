#!/usr/bin/env python3
"""Dense-embedding and hybrid retrieval vs the IDF lexical retrieval (research/EXPERIMENTS.md E7 "Next").

Measures, per arm, on the blind sets:
  (1) in-domain retrieval on retrieval-v1.json: hit@3 and mean recall@8 (same metrics as run_retrieval.py)
  (2) off-domain rejection on offdomain-v1.json: how many queries still return records.
Rejection thresholds are chosen ONLY on the v0 sets (retrieval-v0.json + offdomain-v0.json) and then
applied unchanged to v1, so no v1 label leaks into any threshold.

Corpus: exactly what lexical search sees, one document per record of every kind (decisions, methods,
evolution, evidence) of every engineer: json.dumps(record) + " " + question_text(record).

Arms
  lexical-context  run_retrieval.py unchanged: ep.context(limit=8, max_chars=20000) with the tool's
                   calibration.json (note: that calibration used v0+v1 labels for min_terms).
  lexical          ep.ranked top 8 (same scoring); thresholded variant recalibrated on v0 only.
  dense:<model>    cosine of normalised embeddings, documented query/document prompts per model.
  hybrid-rrf       reciprocal-rank fusion (k=60) of lexical (unfiltered) and the best dense model.
  hybrid-weighted  a*cosine + (1-a)*lexfrac, lexfrac = matched IDF mass / query IDF mass (0..1);
                   a chosen on v0 in-domain by grid search.
Thresholding rule (all arms, v0 only): a record survives if its score >= t. With s_off = highest top-1
score over off-domain v0 and s_in = lowest top-1 score over in-domain v0: separable -> t = midpoint;
otherwise t = s_in (rejects no v0 in-domain query) and that is reported as not separable.

Usage (Linux benchmark host, CPU; first run downloads the models to ~/.cache/huggingface):
  uv venv .venv-sem --python 3.12
  uv pip install --python .venv-sem/bin/python --index-url https://download.pytorch.org/whl/cpu torch torchvision
  uv pip install --python .venv-sem/bin/python sentence-transformers transformers numpy psutil pillow
  .venv-sem/bin/python research/eval/run_semantic.py [--models all|<id,...>] [--out FILE] [--cache-dir DIR]
(torchvision + pillow are needed only because google/embeddinggemma-2 loads an image processor.)
Writes research/eval/semantic-results-v1.json by default. Document embeddings are cached in
~/.cache/eprofiles-semantic keyed by model revision and corpus text. "sensitivity" in the output
repeats the hybrid arms with every dense model; it is reported, never used to pick anything.
"""
import argparse
import json
import math
import os
import sys
import time
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import eprofiles as ep  # noqa: E402

KINDS = ("decisions", "methods", "evolution", "evidence")
EVAL = ROOT / "research" / "eval"
RRF_K = 60

# Model id -> how its card says to embed queries and documents (verified on Hugging Face 2026-11-22).
MODELS = {
    "Qwen/Qwen3-Embedding-0.6B": {"query": {"prompt_name": "query"}, "doc": {}, "kw": {}},
    "microsoft/harrier-oss-v1-0.6b": {"query": {"prompt_name": "web_search_query"}, "doc": {},
                                      "kw": {}},
    "google/embeddinggemma-2": {"query": {"prompt_name": "SearchQuery"},
                                "doc": {"prompt_name": "Document"}, "kw": {}},
    "BAAI/bge-m3": {"query": {}, "doc": {}, "kw": {}},  # dense mode, no instruction prefix
}


def load(name):
    return json.loads((EVAL / f"{name}.json").read_text("utf-8"))["queries"]


def corpus():
    qindex = ep.questions_index()
    docs = []
    for e in ep.index():
        for kind in KINDS:
            for rec in ep.records(e["id"], kind):
                docs.append({"engineer_id": e["id"], "kind": kind, "id": rec.get("id"),
                             "text": json.dumps(rec, ensure_ascii=False) + " " +
                             ep.question_text(rec, qindex)})
    return docs


def queries():
    all_ids = [e["id"] for e in ep.index()]
    sets = {}
    for name in ("retrieval-v0", "retrieval-v1"):
        sets[name] = [{"q": i["q"], "engineers": i["engineers"], "relevant": i["relevant"]}
                      for i in load(name)]
    for name in ("offdomain-v0", "offdomain-v1"):
        sets[name] = [{"q": q, "engineers": all_ids, "relevant": []} for q in load(name)]
    return sets


# ---------- lexical ----------
def lexical_scores(query, docs, tok_cache):
    """IDF score and matched-term count per doc, identical to ep.ranked's scoring."""
    idf = ep.idf_table()
    q = ep.tokens(query)
    qmass = sum(idf.get(t, idf["__unseen__"]) for t in q) or 1.0
    out = []
    for i, d in enumerate(docs):
        matched = q & tok_cache[i]
        s = sum(idf.get(t, idf["__unseen__"]) for t in matched)
        out.append((round(s, 3), len(matched), s / qmass))
    return out, len(q)


# ---------- metrics ----------
def ranked_ids(scores, docs, engineers, keep=None):
    """Doc indices of the query's engineers sorted by score desc; keep(i) filters."""
    eng = set(engineers)
    idx = [i for i, d in enumerate(docs) if d["engineer_id"] in eng and (keep is None or keep(i))]
    idx.sort(key=lambda i: (-scores[i], docs[i]["engineer_id"], docs[i]["kind"], str(docs[i]["id"])))
    return idx


def score_set(items, rankings, docs):
    hits3, recall, rejected = 0, [], 0
    rows = []
    for item, order in zip(items, rankings):
        ids = [docs[i]["id"] for i in order[:8]]
        if not order:
            rejected += 1
        if item["relevant"]:
            rel = set(item["relevant"])
            h3 = bool(rel & set(ids[:3]))
            hits3 += h3
            recall.append(len(rel & set(ids)) / len(rel))
            rows.append({"q": item["q"][:90], "hit@3": h3, "recall@8": round(recall[-1], 2),
                         "top3": ids[:3]})
        else:
            rows.append({"q": item["q"][:90], "returned": len(order), "top1": ids[:1]})
    n = len(items)
    out = {"queries": n, "returned_records": n - rejected, "rejected": rejected}
    if recall:
        out.update({"hit@3": f"{hits3}/{n}", "hit@3_n": hits3,
                    "mean_recall@8": round(sum(recall) / len(recall), 3)})
    out["rows"] = rows
    return out


def choose_threshold(top_in, top_off):
    """v0-only threshold from top-1 scores (see module docstring)."""
    s_off, s_in = max(top_off), min(top_in)
    if s_in > s_off:
        return {"t": (s_in + s_off) / 2, "separable": True, "v0_offdomain_max_top1": s_off,
                "v0_indomain_min_top1": s_in}
    return {"t": s_in, "separable": False, "v0_offdomain_max_top1": s_off,
            "v0_indomain_min_top1": s_in}


def evaluate_arm(sets, docs, score_fn, keep_fn=None):
    """score_fn(set_name, qi) -> list of scores per doc. Returns v1 unthresholded, threshold from
    v0 and v1 thresholded."""
    scored = {name: [score_fn(name, qi) for qi in range(len(items))] for name, items in sets.items()}

    def rankings(name, t=None):
        res = []
        for qi, item in enumerate(sets[name]):
            s = scored[name][qi]
            keep = None
            if t is not None or keep_fn:
                def keep(i, s=s, qi=qi):
                    return (t is None or s[i] >= t) and (keep_fn is None or keep_fn(name, qi, i))
            res.append(ranked_ids(s, docs, item["engineers"], keep))
        return res

    def top1(name):
        return [scored[name][qi][r[0]] if r else 0.0
                for qi, r in enumerate(rankings(name))]

    thr = choose_threshold(top1("retrieval-v0"), top1("offdomain-v0"))
    t = thr["t"]
    out = {"v1_no_threshold": {"in_domain": score_set(sets["retrieval-v1"], rankings("retrieval-v1"), docs),
                               "off_domain": score_set(sets["offdomain-v1"], rankings("offdomain-v1"), docs)},
           "threshold": {k: round(v, 4) if isinstance(v, float) else v for k, v in thr.items()},
           "v0_check": {"in_domain": strip(score_set(sets["retrieval-v0"], rankings("retrieval-v0", t), docs)),
                        "off_domain": strip(score_set(sets["offdomain-v0"], rankings("offdomain-v0", t), docs))},
           "v1_thresholded": {"in_domain": score_set(sets["retrieval-v1"], rankings("retrieval-v1", t), docs),
                              "off_domain": score_set(sets["offdomain-v1"], rankings("offdomain-v1", t), docs)}}
    return out, scored


def strip(d):
    return {k: v for k, v in d.items() if k != "rows"}


def summary(arm):
    a, b = arm["v1_no_threshold"], arm["v1_thresholded"]
    return {"v1_hit@3": a["in_domain"]["hit@3"], "v1_recall@8": a["in_domain"]["mean_recall@8"],
            "v1_offdomain_returning": f'{a["off_domain"]["returned_records"]}/{a["off_domain"]["queries"]}',
            "thr_separable_on_v0": arm["threshold"]["separable"],
            "thr_v1_offdomain_rejected": f'{b["off_domain"]["rejected"]}/{b["off_domain"]["queries"]}',
            "thr_v1_indomain_wrongly_rejected": f'{b["in_domain"]["rejected"]}/{b["in_domain"]["queries"]}',
            "thr_v1_hit@3": b["in_domain"]["hit@3"], "thr_v1_recall@8": b["in_domain"]["mean_recall@8"]}


def lexical_context_baseline(sets):
    """run_retrieval.py exactly (tool's calibration.json, context pack budget)."""
    out = {}
    for name in ("retrieval-v1", "offdomain-v1", "retrieval-v0", "offdomain-v0"):
        hits3, recall, returned = 0, [], 0
        for item in sets[name]:
            pack = ep.context(item["q"], item["engineers"], limit=8, max_chars=20000)
            ids = [m["id"] for m in pack["matches"]]
            returned += bool(ids)
            if item["relevant"]:
                rel = set(item["relevant"])
                hits3 += bool(rel & set(ids[:3]))
                recall.append(len(rel & set(ids)) / len(rel))
        r = {"queries": len(sets[name]), "returned_records": returned}
        if recall:
            r.update({"hit@3": f"{hits3}/{len(sets[name])}",
                      "mean_recall@8": round(sum(recall) / len(recall), 3)})
        out[name] = r
    return out


def model_info(model_id):
    from huggingface_hub import HfApi, scan_cache_dir
    info = HfApi().model_info(model_id, files_metadata=True)
    weights = sum(s.size or 0 for s in info.siblings
                  if s.rfilename.endswith((".safetensors", ".bin")) and "onnx" not in s.rfilename)
    return {"revision": info.sha, "license": (info.card_data or {}).get("license"),
            "gated": info.gated, "weights_mb": round(weights / 2**20)}


def run_dense(model_id, docs, sets, threads, cache_dir):
    import numpy as np
    import psutil
    import torch
    from sentence_transformers import SentenceTransformer
    torch.set_num_threads(threads)
    cfg = MODELS[model_id]
    meta = model_info(model_id)
    t0 = time.perf_counter()
    # float32: some checkpoints default to bfloat16, which is slow on most CPUs.
    model = SentenceTransformer(model_id, device="cpu", revision=meta["revision"],
                                model_kwargs={"dtype": torch.float32}, **cfg["kw"])
    model.max_seq_length = 1024  # longest record is ~2.5k chars (< 1024 tokens)
    load_s = time.perf_counter() - t0
    # Document embeddings are cached per model revision + exact corpus text, so reruns (new arms,
    # extra models) do not re-embed. The reported build time is the one measured when embedding.
    import hashlib
    key = hashlib.sha256((model_id + meta["revision"] + json.dumps(cfg) + "\x00".join(
        d["text"] for d in docs)).encode("utf-8")).hexdigest()[:20]
    cache = Path(cache_dir) / f"{model_id.replace('/', '__')}-{key}.npz"
    load_avg_before = os.getloadavg()
    if cache.exists():
        z = np.load(cache)
        demb, build_s, from_cache = z["emb"], float(z["build_s"]), True
    else:
        t0 = time.perf_counter()
        demb = model.encode([d["text"] for d in docs], batch_size=16, normalize_embeddings=True,
                            convert_to_numpy=True, **cfg["doc"])
        build_s, from_cache = time.perf_counter() - t0, False
        cache.parent.mkdir(parents=True, exist_ok=True)
        np.savez(cache, emb=demb, build_s=build_s)
    qtimes, qemb = [], {}
    for name, items in sets.items():
        qemb[name] = []
        for item in items:
            t0 = time.perf_counter()
            v = model.encode([item["q"]], normalize_embeddings=True, convert_to_numpy=True,
                             **cfg["query"])[0]
            s = demb @ v
            qtimes.append(time.perf_counter() - t0)
            qemb[name].append(s.astype(float).tolist())
    meta.update({"load_s": round(load_s, 2), "index_build_s": round(build_s, 2),
                 "index_from_cache": from_cache,
                 "loadavg_1m_before_after": [round(load_avg_before[0], 1),
                                             round(os.getloadavg()[0], 1)],
                 "docs": len(docs), "dim": int(demb.shape[1]),
                 "query_ms_mean": round(1000 * sum(qtimes) / len(qtimes), 1),
                 "query_ms_p95": round(1000 * sorted(qtimes)[int(0.95 * len(qtimes))], 1),
                 "rss_mb_after": round(psutil.Process().memory_info().rss / 2**20),
                 "query_prompt": cfg["query"], "doc_prompt": cfg["doc"], "max_seq_length": 1024,
                 "threads": threads})
    del model
    return meta, qemb


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", default="all")
    ap.add_argument("--threads", type=int, default=min(16, os.cpu_count() or 1))
    ap.add_argument("--out", default=str(EVAL / "semantic-results-v1.json"))
    ap.add_argument("--cache-dir", default=str(Path.home() / ".cache" / "eprofiles-semantic"))
    args = ap.parse_args()
    model_ids = list(MODELS) if args.models == "all" else args.models.split(",")
    docs = corpus()
    sets = queries()
    result = {"experiment": "semantic vs lexical retrieval (E7 next step)",
              "computed_on": date.today().isoformat(), "corpus_docs": len(docs),
              "sets": {k: len(v) for k, v in sets.items()},
              "threshold_rule": "chosen on retrieval-v0 + offdomain-v0 top-1 scores only: midpoint "
                                "if separable, else lowest v0 in-domain top-1 (no v0 in-domain "
                                "query rejected); applied unchanged to v1",
              "arms": {}, "models": {}, "summary": {}}

    # Lexical baseline as the tool runs today.
    t0 = time.perf_counter()
    result["lexical_context_as_shipped"] = lexical_context_baseline(sets)
    result["lexical_context_as_shipped"]["note"] = (
        "run_retrieval.py path; tool calibration.json min_terms=2 was derived using v0+v1 labels")

    # Lexical ranked arm (pure scores); thresholds recalibrated on v0 only.
    tok_cache = [ep.tokens(d["text"]) for d in docs]
    lex = {name: [lexical_scores(item["q"], docs, tok_cache) for item in items]
           for name, items in sets.items()}
    lex_build = time.perf_counter() - t0
    # min_terms from v0 in-domain labels only (as calibrate.py does, without v1)
    v0_terms = []
    for qi, item in enumerate(sets["retrieval-v0"]):
        rel = [lex["retrieval-v0"][qi][0][i] for i, d in enumerate(docs) if d["id"] in set(item["relevant"])]
        v0_terms.append(max(rel)[1] if rel else 0)
    min_terms_v0 = min(v0_terms)

    def lex_score(name, qi):
        return [s for s, _, _ in lex[name][qi][0]]

    def lex_keep(name, qi, i):
        s, n, _ = lex[name][qi][0][i]
        return s > 0 and n >= min(min_terms_v0, lex[name][qi][1])

    arm, _ = evaluate_arm(sets, docs, lex_score, lex_keep)
    arm["min_terms_v0"] = min_terms_v0
    result["arms"]["lexical"] = arm
    t0 = time.perf_counter()
    for item in sets["retrieval-v1"][:10]:
        ep.ranked(item["q"], item["engineers"], KINDS)
    result["models"]["lexical"] = {"query_ms_mean": round(100 * (time.perf_counter() - t0), 1),
                                   "index_build_s_incl_all_eval_scoring": round(lex_build, 2),
                                   "weights_mb": 0}

    dense_scores = {}
    for mid in model_ids:
        print("dense:", mid, file=sys.stderr, flush=True)
        try:
            meta, scores = run_dense(mid, docs, sets, args.threads, args.cache_dir)
        except Exception as exc:  # report, do not hide
            result["models"][mid] = {"error": f"{type(exc).__name__}: {exc}"[:500]}
            print("  failed:", exc, file=sys.stderr)
            continue
        result["models"][mid] = meta
        dense_scores[mid] = scores
        arm, _ = evaluate_arm(sets, docs, lambda name, qi, s=scores: s[name][qi])
        result["arms"]["dense:" + mid] = arm
        print("  ", json.dumps(summary(arm)), file=sys.stderr, flush=True)

    if dense_scores:
        # The hybrid's dense model is picked on v0 in-domain only, so v1 does not select it.
        v0q = {}
        for mid, s in dense_scores.items():
            order = [ranked_ids(s["retrieval-v0"][qi], docs, it["engineers"])
                     for qi, it in enumerate(sets["retrieval-v0"])]
            r = score_set(sets["retrieval-v0"], order, docs)
            v0q[mid] = (r["hit@3_n"], r["mean_recall@8"])
        best = max(v0q, key=lambda m: v0q[m])
        result["hybrid_dense_model"] = {
            "model": best, "chosen_by": "v0 in-domain (hit@3, recall@8); first model in MODELS order wins ties",
            "v0_scores": {m: list(v) for m, v in v0q.items()},
            "caveat": "v0 has 10 own-labelled queries and is near ceiling, so it barely discriminates "
                      "between models; see 'sensitivity' for hybrids with every dense model"}
        result["arms"].update(hybrid_arms(best, dense_scores[best], result, sets, docs, lex, lex_score))
        result["sensitivity"] = {}
        for mid in dense_scores:
            arms = hybrid_arms(mid, dense_scores[mid], result, sets, docs, lex, lex_score)
            result["sensitivity"][mid] = {k: summary(v) for k, v in arms.items()}
            # weighted alpha grid on v1 (reported only; alpha for the arm is chosen on v0)
            ds = dense_scores[mid]
            grid = {}
            for a in [round(x * 0.1, 1) for x in range(0, 11)]:
                order = [ranked_ids([a * c + (1 - a) * lf for c, (_, _, lf)
                                     in zip(ds["retrieval-v1"][qi], lex["retrieval-v1"][qi][0])],
                                    docs, it["engineers"])
                         for qi, it in enumerate(sets["retrieval-v1"])]
                r = score_set(sets["retrieval-v1"], order, docs)
                grid[str(a)] = [r["hit@3_n"], r["mean_recall@8"]]
            result["sensitivity"][mid]["weighted_alpha_grid_v1"] = grid

    result["summary"] = {k: summary(v) for k, v in result["arms"].items()}
    Path(args.out).write_text(json.dumps(result, indent=1, ensure_ascii=False) + "\n", "utf-8")
    print(json.dumps({"lexical_context_as_shipped": {k: v for k, v in result["lexical_context_as_shipped"].items()},
                      "summary": result["summary"], "sensitivity": result.get("sensitivity"),
                      "models": {k: {kk: vv for kk, vv in v.items() if kk not in ("query_prompt", "doc_prompt")}
                                 for k, v in result["models"].items()}}, indent=1))


def hybrid_arms(best, ds, result, sets, docs, lex, lex_score):
    """RRF, RRF with the dense model's own v0 cosine gate, and score-weighted fusion."""
    arms = {}
    if True:
        def rrf(name, qi):
            item = sets[name][qi]
            eng = set(item["engineers"])
            out = [0.0] * len(docs)
            ls = lex_score(name, qi)
            lex_order = [i for i in ranked_ids(ls, docs, eng) if ls[i] > 0]
            for r, i in enumerate(lex_order):
                out[i] += 1.0 / (RRF_K + r + 1)
            for r, i in enumerate(ranked_ids(ds[name][qi], docs, eng)):
                out[i] += 1.0 / (RRF_K + r + 1)
            return out

        arm, _ = evaluate_arm(sets, docs, rrf)
        arm["dense_model"] = best
        arm["note"] = ("RRF scores are rank-based, so a threshold on them carries little "
                       "absolute meaning; see hybrid-rrf+dense-gate")
        arms["hybrid-rrf"] = arm

        # RRF ranking, rejection gate = best dense model's v0 threshold on its own cosine.
        t_dense = result["arms"]["dense:" + best]["threshold"]["t"]
        gate = {}
        for name in ("retrieval-v1", "offdomain-v1"):
            orders = []
            for qi, item in enumerate(sets[name]):
                s = rrf(name, qi)
                orders.append(ranked_ids(s, docs, item["engineers"],
                                         lambda i, qi=qi: ds[name][qi][i] >= t_dense))
            gate["in_domain" if name.startswith("retrieval") else "off_domain"] = score_set(sets[name], orders, docs)
        arms["hybrid-rrf+dense-gate"] = {
            "dense_model": best,
            "v1_no_threshold": arms["hybrid-rrf"]["v1_no_threshold"],
            "threshold": {"t": t_dense, "source": f"dense:{best} v0 threshold on cosine",
                          "separable": result["arms"]["dense:" + best]["threshold"]["separable"]},
            "v1_thresholded": gate}

        # Score-weighted: a*cos + (1-a)*lexfrac, a picked on v0 in-domain.
        def weighted(a):
            return lambda name, qi: [a * c + (1 - a) * lf for c, (_, _, lf)
                                     in zip(ds[name][qi], lex[name][qi][0])]
        grid = {}
        for a in [round(x * 0.1, 1) for x in range(0, 11)]:
            f = weighted(a)
            order = [ranked_ids(f("retrieval-v0", qi), docs, it["engineers"])
                     for qi, it in enumerate(sets["retrieval-v0"])]
            r = score_set(sets["retrieval-v0"], order, docs)
            grid[a] = (r["hit@3_n"], r["mean_recall@8"])
        a_best = max(grid, key=lambda a: (grid[a], a))
        arm, _ = evaluate_arm(sets, docs, weighted(a_best))
        arm["dense_model"] = best
        arm["alpha"] = a_best
        arm["alpha_rule"] = "best v0 (hit@3, recall@8); ties go to the larger alpha (more dense)"
        arm["alpha_grid_v0"] = {str(k): list(v) for k, v in grid.items()}
        arms["hybrid-weighted"] = arm
    return arms


if __name__ == "__main__":
    main()
