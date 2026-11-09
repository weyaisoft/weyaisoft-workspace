# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002
"""Combine raw/prs.json, raw/runs.json, raw/jobs.json, raw/transcripts.json and raw/records.json into
metrics.json and print the summary tables findings.md quotes. Rerun after the three fetch scripts:
  scripts/delivery/fetch_github.py, transcripts.py, records.py, then analyse.py (docs/delivery/README.md)
"""
import json, re, pathlib, statistics, collections, datetime as dt, sys
HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from ukt import ukday, ukstr
from paths import RAW, OUT
SOLO_FROM = "2026-11-07"   # owner moved to one builder with internal sub-agents on 2026-11-07 (memory note)

def T(s):
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp() if s else None

def q(xs, p):
    xs = sorted(x for x in xs if x is not None)
    if not xs:
        return None
    k = (len(xs) - 1) * p
    lo = int(k); hi = min(lo + 1, len(xs) - 1)
    return xs[lo] + (xs[hi] - xs[lo]) * (k - lo)

def stats(xs):
    xs = [x for x in xs if x is not None]
    return {"n": len(xs), "median": q(xs, .5), "p90": q(xs, .9), "mean": (sum(xs) / len(xs)) if xs else None,
            "total": sum(xs)}

def week(day):
    y, w, _ = dt.date.fromisoformat(day).isocalendar()
    return f"{y}-W{w:02d}"

def kind(branch, title):
    head = branch.split("/")[0] if "/" in branch else ""
    if head == "seat" or re.match(r"lead/ticket-", branch) or title.startswith("[InterChat #"):
        return "ticket"
    if head in ("feat", "fix"):
        return head
    if head == "records" or branch.startswith("records-") or title.lower().startswith("records"):
        return "records"
    return "tooling_docs"

def pr_table():
    rows = []
    for p in json.loads((RAW / "prs.json").read_text(encoding="utf-8")):
        firsts = [T(c["authoredDate"]) for c in p["commits"] if c.get("authoredDate")]
        c0, cr, mg = (min(firsts) if firsts else None), T(p["createdAt"]), T(p["mergedAt"])
        rows.append({"number": p["number"], "branch": p["headRefName"], "title": p["title"][:120],
                     "kind": kind(p["headRefName"], p["title"]), "created_uk": ukstr(cr), "merged_uk": ukstr(mg),
                     "merged_day": ukday(mg), "week": week(ukday(mg)),
                     "first_commit_to_pr_h": (cr - c0) / 3600 if c0 else None,
                     "pr_to_merge_h": (mg - cr) / 3600, "lead_time_h": (mg - c0) / 3600 if c0 else None,
                     "additions": p["additions"], "deletions": p["deletions"], "changed_files": p["changedFiles"],
                     "commits": p["commitCount"], "reviews": p.get("reviews", {}).get("totalCount"),
                     "merge_main_commits": sum(1 for c in p["commits"] if re.match(r"Merge (remote-tracking branch |branch )?'?origin/main|Merge branch 'main'", c.get("messageHeadline", ""))),
                     "_merged": mg})
    return sorted(rows, key=lambda r: r["_merged"])

def run_table():
    rows = []
    for r in json.loads((RAW / "runs.json").read_text(encoding="utf-8")):
        c, s, u = T(r["createdAt"]), T(r.get("startedAt")), T(r["updatedAt"])
        rows.append({"id": r["databaseId"], "event": r["event"], "branch": r["headBranch"], "sha": r["headSha"][:10],
                     "conclusion": r["conclusion"], "attempt": r.get("runAttempt"), "created_uk": ukstr(c),
                     "day": ukday(c), "week": week(ukday(c)), "duration_min": ((u - (s or c)) / 60) if u else None,
                     "_c": c, "_u": u})
    return sorted(rows, key=lambda r: r["_c"])

def red_main(runs):
    push = [r for r in runs if r["event"] == "push" and r["branch"] == "main" and r["conclusion"] in ("success", "failure")]
    streaks, cur = [], None
    for r in push:
        if r["conclusion"] == "failure" and cur is None:
            cur = {"from_uk": r["created_uk"], "_from": r["_c"], "runs_red": 1, "first_red_run": r["id"]}
        elif r["conclusion"] == "failure":
            cur["runs_red"] += 1
        elif cur is not None:
            cur["to_uk"] = ukstr(r["_u"]); cur["hours"] = (r["_u"] - cur["_from"]) / 3600; cur["green_run"] = r["id"]
            streaks.append(cur); cur = None
    if cur is not None:
        cur["to_uk"] = "still red at fetch"; cur["hours"] = None; streaks.append(cur)
    for s in streaks:
        s["day"] = ukday(s.pop("_from"))
    return push, streaks

STEP_GROUPS = [("regression_tests", r"^Run regression tests"), ("app_tests", r"^Test the app"),
               ("app_browser", r"headless Chrome"), ("app_build", r"^Build the app|Install app dependencies"),
               ("capc_build", r"^Build the capsule compiler"), ("capc_check", r"with capc"),
               ("capc_tests", r"^Test the capsule compiler|capability matrix regression"),
               ("generated_current", r"is current|are current"), ("validator", r"^Validate records"),
               ("cargo_cache", r"Cache Cargo")]

def job_table(runs_by_id):
    rows = []
    for rid, jobs in json.loads((RAW / "jobs.json").read_text(encoding="utf-8")).items():
        run = runs_by_id.get(int(rid))
        if not run:
            continue
        steps = collections.defaultdict(float)
        for j in jobs:
            for s in j.get("steps", []):
                if s.get("conclusion") in ("success", "failure") and s.get("startedAt") and s.get("completedAt"):
                    dur = (T(s["completedAt"]) - T(s["startedAt"])) / 60
                    for g, rx in STEP_GROUPS:
                        if re.search(rx, s["name"]):
                            steps[g] += dur
                            break
                    else:
                        steps["other"] += dur
        rows.append({"id": run["id"], "event": run["event"], "day": run["day"], "conclusion": run["conclusion"],
                     "duration_min": run["duration_min"], **{k: round(v, 2) for k, v in steps.items()}})
    return sorted(rows, key=lambda r: (r["day"], r["id"]))

TEST = {"vitest", "node_test", "cargo_test", "ci_py", "validator", "screen_check", "tsc", "py_tests", "probe_brief"}
GROUP = {"model": "model generation", "compaction": "context compaction", "harness_gap": "harness gaps (hooks, between calls)"}
READ_RE = re.compile(r"^(git (status|log|show|diff|branch|rev-parse|ls-files|ls-tree|grep|worktree list|config|check-ignore)|grep|rg|sed|cat|ls|head|tail|wc|find|du|cut|sort|cmp|diff|echo|mkdir|cp|rm|mv|stat|test|jq|python[^ ]* (-I |-B )*-c|python[^ ]* (-I |-B )*-|node -e|node -p|gh (api|pr (view|list|diff))|awk|printf|cd)")

def group_of(cat):
    side, _, c = cat.partition(":")
    if not c:
        return GROUP.get(cat, cat)
    if c in TEST:
        return ("waiting on background tests" if side == "bg" else "tests and gates in foreground")
    if c.startswith("agent_"):
        return "sub-agent " + c[6:] + (" (waiting)" if side == "bg" else " (blocking)")
    names = {"ci_wait": "watching GitHub CI", "live_check": "live checks", "gen_files": "generated-file regeneration",
             "wasm_build": "builds (wasm, cargo build)", "cargo_build": "builds (wasm, cargo build)",
             "worktree_setup": "worktree setup", "records_tools": "records tools (hashes, map, drift)",
             "git_land": "git and PR landing", "housekeeping": "housekeeping", "poll_wait": "polling/sleep waits",
             "explore": "reading and inspecting (shell)", "read_search": "reading and inspecting (tools)",
             "edit": "editing files", "other_tool": "other tools",
             "experiments": "model experiments and remote runs", "seat_watch": "watching InterChat seats",
             "unclassified": "unclassified shell"}
    g = names.get(c, c)
    return g + (" (waiting)" if side == "bg" and c not in ("poll_wait",) else "")

def transcripts():
    data = json.loads((RAW / "transcripts.json").read_text(encoding="utf-8"))
    mains = [s for s in data if not s["parent"]]
    subs = [s for s in data if s["parent"]]
    by_day = collections.defaultdict(lambda: collections.defaultdict(float))
    by_day_raw = collections.defaultdict(lambda: collections.defaultdict(float))
    for s in mains:
        for d, cats in s["alloc"].items():
            for c, v in cats.items():
                by_day[d][group_of(c) if c not in ("idle", "stalled") else c] += v
                by_day_raw[d][c] += v
    sub_by_day = collections.defaultdict(lambda: collections.defaultdict(float))
    for s in subs:
        for d, cats in s["alloc"].items():
            for c, v in cats.items():
                if c not in ("idle", "stalled"):
                    sub_by_day[d][group_of(c)] += v
    cmds = [dict(c, session=s["file"][:8], day=ukday(c["t"])) for s in mains for c in s["cmds"]]
    for c in cmds:
        if c["cat"] == "explore" and not READ_RE.search(c["key"]):
            c["cat"] = "unclassified"
    agents = [dict(a, session=s["file"][:8], day=ukday(a["t"])) for s in mains for a in s["agents"]]
    lags = [x for s in mains for x in s["note_lag"] if x >= 0]
    comp = [{"session": s["file"][:8], "n": s["compactions"], "seconds": s["compaction_s"]} for s in mains]
    sub_comp = sum(s["compaction_s"] for s in subs)
    return mains, subs, by_day, by_day_raw, sub_by_day, cmds, agents, lags, comp, sub_comp

def fix_loops(cmds):
    out = collections.defaultdict(lambda: {"runs": 0, "reruns": 0, "rerun_s": 0.0, "fail_then_rerun": 0,
                                           "failed": 0, "total_s": 0.0})
    groups = collections.defaultdict(list)
    for c in cmds:
        if c["cat"] in TEST:
            groups[(c["session"], c["key"])].append(c)
    for (_, _), runs in groups.items():
        runs.sort(key=lambda c: c["t"])
        cat = runs[0]["cat"]
        o = out[cat]
        o["runs"] += len(runs); o["reruns"] += len(runs) - 1
        o["rerun_s"] += sum(c["dur"] for c in runs[1:]); o["total_s"] += sum(c["dur"] for c in runs)
        o["failed"] += sum(c["failed"] for c in runs)
        o["fail_then_rerun"] += sum(1 for c in runs[:-1] if c["failed"])
    return dict(out)

RERUN_WINDOW_S = 3600   # a failed test run followed by a run of the same kind within an hour counts as a fix loop

def fix_loops_window(cmds):
    out = collections.defaultdict(lambda: {"runs": 0, "failed": 0, "reruns_after_fail": 0, "rerun_s": 0.0, "total_s": 0.0})
    by = collections.defaultdict(list)
    for c in cmds:
        if c["cat"] in TEST:
            by[(c["session"], c["cat"])].append(c)
    for (_, cat), runs in by.items():
        runs.sort(key=lambda c: c["t"])
        o = out[cat]
        o["runs"] += len(runs); o["failed"] += sum(c["failed"] for c in runs); o["total_s"] += sum(c["dur"] for c in runs)
        flagged = set()
        for i, c in enumerate(runs):
            if c["failed"]:
                for d in runs[i + 1:]:
                    if d["t"] - c["t"] > RERUN_WINDOW_S:
                        break
                    if id(d) not in flagged:
                        flagged.add(id(d)); o["reruns_after_fail"] += 1; o["rerun_s"] += d["dur"]
    return dict(out)

def slice_windows(prs, mains):
    b5 = collections.defaultdict(lambda: collections.defaultdict(float))
    for s in mains:
        for k, cats in s.get("b5", {}).items():
            for c, v in cats.items():
                b5[int(k)][c] += v
    keys = sorted(b5)
    S = [r for r in prs if r["kind"] in ("feat", "fix") and r["merged_day"] >= SOLO_FROM]
    rows, prev = [], None
    for r in S:
        if prev is not None:
            tot = collections.defaultdict(float)
            for k in keys:
                if prev <= k < r["_merged"]:
                    for c, v in b5[k].items():
                        tot[group_of(c) if c not in ("idle", "stalled") else c] += v
            act = sum(v for c, v in tot.items() if c not in ("idle", "stalled"))
            rows.append({"number": r["number"], "branch": r["branch"], "merged_uk": r["merged_uk"],
                         "window_h": (r["_merged"] - prev) / 3600, "active_h": act / 3600,
                         "groups_h": {c: v / 3600 for c, v in sorted(tot.items(), key=lambda kv: -kv[1])}})
        prev = r["_merged"]
    agg = collections.defaultdict(float)
    for x in rows:
        for c, v in x["groups_h"].items():
            if c not in ("idle", "stalled"):
                agg[c] += v
    act = sum(agg.values())
    return rows, {c: {"h": v, "share": v / act} for c, v in sorted(agg.items(), key=lambda kv: -kv[1])}

def era(day):
    return "solo" if day >= SOLO_FROM else "seat"

def main():
    prs = pr_table(); runs = run_table(); by_id = {r["id"]: r for r in runs}
    push, streaks = red_main(runs); jobs = job_table(by_id)
    mains, subs, by_day, by_day_raw, sub_by_day, cmds, agents, lags, comp, sub_comp = transcripts()
    rec = json.loads((RAW / "records.json").read_text(encoding="utf-8"))
    loops = fix_loops(cmds)
    loops_era = {e: fix_loops_window([c for c in cmds if era(c["day"]) == e]) for e in ("seat", "solo")}
    slice_rows, slice_shares = slice_windows(prs, mains)
    days = sorted({r["merged_day"] for r in prs} | set(by_day))
    slice_kinds = ("feat", "fix", "ticket")
    daily = []
    for d in days:
        P = [r for r in prs if r["merged_day"] == d]
        S = [r for r in P if r["kind"] in slice_kinds]
        R = [r for r in runs if r["day"] == d]
        act = sum(v for k, v in by_day[d].items() if k not in ("idle", "stalled"))
        snap = next((s for s in rec["snapshots"] if s["day"] == d), None)
        daily.append({"day": d, "era": era(d), "prs": len(P), "slices": len(S),
                      "feat_fix": sum(r["kind"] in ("feat", "fix") for r in P), "tickets": sum(r["kind"] == "ticket" for r in P),
                      "records_prs": sum(r["kind"] == "records" for r in P), "tooling_prs": sum(r["kind"] == "tooling_docs" for r in P),
                      "slice_lead_h": stats([r["lead_time_h"] for r in S]),
                      "slice_pr_to_merge_h": stats([r["pr_to_merge_h"] for r in S]),
                      "slice_lines": stats([r["additions"] + r["deletions"] for r in S]),
                      "ci_push_min": stats([r["duration_min"] for r in R if r["event"] == "push" and r["conclusion"] == "success"]),
                      "ci_pr_min": stats([r["duration_min"] for r in R if r["event"] == "pull_request" and r["conclusion"] == "success"]),
                      "push_red": sum(r["event"] == "push" and r["conclusion"] == "failure" for r in R),
                      "push_runs": sum(r["event"] == "push" and r["conclusion"] in ("success", "failure") for r in R),
                      "lead_active_h": act / 3600, "lead_active_h_per_slice": (act / 3600 / len(S)) if S else None,
                      "suite": snap})
    weekly = []
    for w in sorted({r["week"] for r in prs}):
        P = [r for r in prs if r["week"] == w]
        for kset, label in ((("feat", "fix"), "feat_fix"), (("ticket",), "ticket"), (slice_kinds, "all_slices")):
            S = [r for r in P if r["kind"] in kset]
            weekly.append({"week": w, "kind": label, "count": len(S), "lead_h": stats([r["lead_time_h"] for r in S]),
                           "first_commit_to_pr_h": stats([r["first_commit_to_pr_h"] for r in S]),
                           "pr_to_merge_h": stats([r["pr_to_merge_h"] for r in S]),
                           "lines": stats([r["additions"] + r["deletions"] for r in S])})
        R = [r for r in runs if r["week"] == w]
        weekly.append({"week": w, "kind": "ci", "prs_total": len(P),
                       "push_ok_min": stats([r["duration_min"] for r in R if r["event"] == "push" and r["conclusion"] == "success"]),
                       "pr_ok_min": stats([r["duration_min"] for r in R if r["event"] == "pull_request" and r["conclusion"] == "success"])})
    # time shares by era
    shares = {}
    for e in ("seat", "solo", "all"):
        tot = collections.defaultdict(float)
        for d, cats in by_day.items():
            if e == "all" or era(d) == e:
                for k, v in cats.items():
                    tot[k] += v
        act = sum(v for k, v in tot.items() if k not in ("idle", "stalled"))
        shares[e] = {"active_h": act / 3600, "idle_h": tot.get("idle", 0) / 3600, "stalled_h": tot.get("stalled", 0) / 3600,
                     "groups": {k: {"h": v / 3600, "share": v / act if act else None}
                                for k, v in sorted(tot.items(), key=lambda kv: -kv[1]) if k not in ("idle", "stalled")}}
    bg = collections.defaultdict(list)
    for c in cmds:
        if c["bg"] and c["notified"]:
            bg[(era(c["day"]), c["cat"])].append(c["dur"] / 60)
    bg_stats = {f"{e}:{k}": stats(v) for (e, k), v in sorted(bg.items())}
    fg_stats = collections.defaultdict(list)
    for c in cmds:
        fg_stats[(era(c["day"]), c["cat"])].append(c["fg_dur"] / 60)
    agent_stats = {}
    for e in ("seat", "solo"):
        for k in ("review", "build", "scout", "other"):
            A = [a["dur"] / 60 for a in agents if era(a["day"]) == e and a["kind"] == k and a["finished"]]
            agent_stats[f"{e}:{k}"] = stats(A)
    cls = collections.Counter(c["cat"] for c in cmds)
    metrics = {"generated_uk": ukstr(dt.datetime.now(dt.timezone.utc).timestamp()), "solo_from": SOLO_FROM,
               "sources": {"prs": "gh api graphql pullRequests(states:MERGED) via fetch_github.py",
                           "runs": "gh api actions/workflows/traceability.yml/runs (all pages)",
                           "jobs": "gh run view ID --json jobs, every 12th completed run plus the latest",
                           "transcripts": str(len(mains)) + " main sessions and " + str(len(subs)) + " sub-agent transcripts",
                           "records": "git ls-tree/grep on first-parent main at each UK day end; changelog.yaml; PRD/triage.md"},
               "daily": daily, "weekly": weekly, "red_main_streaks": streaks,
               "push_runs_main": {"total": len(push), "failed": sum(r["conclusion"] == "failure" for r in push)},
               "time_shares": shares, "sub_agent_time_by_day_h": {d: {k: v / 3600 for k, v in c.items()} for d, c in sub_by_day.items()},
               "fix_loops_exact_command": loops, "solo_slice_windows": slice_rows, "solo_slice_shares": slice_shares, "fix_loops_by_era": loops_era, "background_wait_min": bg_stats,
               "foreground_min": {f"{e}:{k}": stats(v) for (e, k), v in sorted(fg_stats.items())},
               "agents": agent_stats, "agent_list": agents, "notification_to_next_request_s": stats(lags),
               "compaction": {"main": comp, "subagent_seconds": sub_comp},
               "command_classes": dict(cls), "records": rec,
               "prs": [{k: v for k, v in r.items() if not k.startswith("_")} for r in prs],
               "runs": [{k: v for k, v in r.items() if not k.startswith("_")} for r in runs],
               "ci_steps_sample": jobs}
    metrics["extras"] = extras(prs, runs, push, streaks, cmds, agents)
    (OUT / "metrics.json").write_text(json.dumps(metrics, indent=1, default=str), encoding="utf-8")
    report(metrics)

def extras(prs, runs, push, streaks, cmds, agents):
    span_h = (max(r["_u"] for r in push) - min(r["_c"] for r in push)) / 3600
    red_h = sum(x["hours"] or 0 for x in streaks)
    fixmain = [r for r in prs if re.search(r"fail\w* (on |every push to )?main|main's (push|github|post-merge|records)|main.{0,20}green again|fix\w* [^|]*on main|fix main|main fixed", r["title"], re.I)
               and r["kind"] != "records"]
    rev = [a for a in agents if a["kind"] == "review" and era(a["day"]) == "solo"]
    rounds = [a for a in rev if re.search(r"re-review|second round|round \d|final review|fixes|review-\d", a["desc"], re.I)]
    full = [c for c in cmds if c["cat"] == "vitest" and "vitest run" in c["key"] and "related" not in c["key"]
            and not re.search(r"vitest run[^|;&]*[.](test|ts|tsx|mjs)", c["key"])]
    out = {"push_span_h": span_h, "red_h": red_h, "red_share": red_h / span_h,
           "red_streaks": len(streaks), "red_streaks_solo": sum(1 for x in streaks if x["day"] >= SOLO_FROM),
           "red_h_solo": sum(x["hours"] or 0 for x in streaks if x["day"] >= SOLO_FROM),
           "fix_main_prs": [(r["number"], r["merged_day"], r["title"][:70]) for r in fixmain],
           "solo_reviews": len(rev), "solo_review_rounds_after_first": len(rounds),
           "solo_feat_fix": sum(1 for r in prs if r["kind"] in ("feat", "fix") and r["merged_day"] >= SOLO_FROM),
           "local_full_vitest_min": stats([c["dur"] / 60 for c in full]),
           "merge_main_commits": {e: stats([r["merge_main_commits"] for r in prs if r["kind"] in ("feat", "fix", "ticket") and era(r["merged_day"]) == e]) for e in ("seat", "solo")},
           "records_prs": {e: (sum(1 for r in prs if r["kind"] == "records" and era(r["merged_day"]) == e),
                               sum(1 for r in prs if era(r["merged_day"]) == e)) for e in ("seat", "solo")}}
    return out

def f(x, n=1):
    return "-" if x is None else f"{x:.{n}f}"

def report(m):
    print("== daily: day era prs slices(ff/tk) rec tool | slice lead med/p90 h | pr->merge med | lines med | "
          "ci push med/p90 min | ci pr med | push red/runs | lead active h | h/slice | app tests rust fns")
    for d in m["daily"]:
        s = d["suite"] or {}
        print(d["day"], d["era"], d["prs"], f'{d["slices"]}({d["feat_fix"]}/{d["tickets"]})', d["records_prs"], d["tooling_prs"],
              "|", f(d["slice_lead_h"]["median"]), f(d["slice_lead_h"]["p90"]), "|", f(d["slice_pr_to_merge_h"]["median"], 2),
              "|", f(d["slice_lines"]["median"], 0), "|", f(d["ci_push_min"]["median"]), f(d["ci_push_min"]["p90"]),
              "|", f(d["ci_pr_min"]["median"]), "|", f'{d["push_red"]}/{d["push_runs"]}', "|", f(d["lead_active_h"]),
              f(d["lead_active_h_per_slice"]), "|", s.get("app_test_files"), s.get("rust_test_fns"))
    print("== weekly")
    for w in m["weekly"]:
        if w["kind"] == "ci":
            print(w["week"], "ci prs", w["prs_total"], "push ok med/p90", f(w["push_ok_min"]["median"]), f(w["push_ok_min"]["p90"]),
                  "n", w["push_ok_min"]["n"], "pr ok med/p90", f(w["pr_ok_min"]["median"]), f(w["pr_ok_min"]["p90"]))
        else:
            print(w["week"], w["kind"], w["count"], "lead med/p90", f(w["lead_h"]["median"]), f(w["lead_h"]["p90"]),
                  "c->pr med", f(w["first_commit_to_pr_h"]["median"], 2), "pr->m med/p90", f(w["pr_to_merge_h"]["median"], 2),
                  f(w["pr_to_merge_h"]["p90"], 2), "lines med", f(w["lines"]["median"], 0))
    print("== red main streaks", m["push_runs_main"])
    for s in m["red_main_streaks"]:
        print("  ", s["from_uk"], "->", s["to_uk"], f(s["hours"], 2), "h, red runs", s["runs_red"])
    hrs = [s["hours"] for s in m["red_main_streaks"] if s["hours"]]
    print("   total red h", f(sum(hrs)), "median", f(q(hrs, .5), 2), "max", f(max(hrs) if hrs else None, 2))
    for e in ("seat", "solo", "all"):
        sh = m["time_shares"][e]
        print(f"== shares {e}: active {sh['active_h']:.1f} h, idle {sh['idle_h']:.1f} h, stalled {sh['stalled_h']:.1f} h")
        for k, v in list(sh["groups"].items())[:26]:
            print(f"   {v['share']*100:5.1f}%  {v['h']:6.2f} h  {k}")
    print("== fix loops by era (runs, failed, reruns within 1 h of a failure, rerun h, total h)")
    for e, L in m["fix_loops_by_era"].items():
        for k, v in sorted(L.items(), key=lambda kv: -kv[1]["total_s"]):
            print("  ", e, k, v["runs"], v["failed"], v["reruns_after_fail"], f(v["rerun_s"] / 3600, 2), f(v["total_s"] / 3600, 2))
    W = m["solo_slice_windows"]
    print("== solo slice windows: n", len(W), "active h med/p90", f(q([w["active_h"] for w in W], .5), 2), f(q([w["active_h"] for w in W], .9), 2),
          "window h med", f(q([w["window_h"] for w in W], .5), 2), "total active h", f(sum(w["active_h"] for w in W), 1))
    for c, v in list(m["solo_slice_shares"].items())[:20]:
        print(f"   {v['share']*100:5.1f}%  {v['h']:6.2f} h  {c}")
    print("== background launch->notification minutes (n, median, p90, total h)")
    for k, v in m["background_wait_min"].items():
        if v["n"] >= 3:
            print("  ", k, v["n"], f(v["median"]), f(v["p90"]), f(v["total"] / 60, 2))
    print("== foreground minutes (n, median, p90, total h)")
    for k, v in m["foreground_min"].items():
        if v["total"] > 10:
            print("  ", k, v["n"], f(v["median"], 2), f(v["p90"], 2), f(v["total"] / 60, 2))
    print("== agents (n, median, p90 min, total h)")
    for k, v in m["agents"].items():
        print("  ", k, v["n"], f(v["median"]), f(v["p90"]), f(v["total"] / 60, 2))
    x = m["extras"]
    print("== extras", json.dumps({k: v for k, v in x.items() if k != "fix_main_prs"}, default=str))
    print("   fix-main PRs", len(x["fix_main_prs"]))
    for r in x["fix_main_prs"]: print("     ", r)
    print("== notification -> next request s", {k: f(v, 1) for k, v in m["notification_to_next_request_s"].items()})
    print("== compaction", [(c["session"], c["n"], round(c["seconds"] / 60, 1)) for c in m["compaction"]["main"]],
          "subagent min", round(m["compaction"]["subagent_seconds"] / 60, 1))
    print("== command classes", sorted(m["command_classes"].items(), key=lambda kv: -kv[1]))
    print("== CI step sample (push success): day n | run med | regression | app_tests | browser | capc_build | capc_check | capc_tests | generated | validator")
    by = collections.defaultdict(list)
    for j in m["ci_steps_sample"]:
        if j["event"] == "push" and j["conclusion"] == "success":
            by[j["day"]].append(j)
    for d, J in sorted(by.items()):
        g = lambda k: f(q([j.get(k, 0) for j in J], .5))
        print("  ", d, len(J), f(q([j["duration_min"] for j in J], .5)), g("regression_tests"), g("app_tests"), g("app_browser"),
              g("capc_build"), g("capc_check"), g("capc_tests"), g("generated_current"), g("validator"))
    by = collections.defaultdict(list)
    for j in m["ci_steps_sample"]:
        if j["event"] == "pull_request" and j["conclusion"] == "success":
            by[j["day"]].append(j)
    print("== CI step sample (PR success): day n | run med | capc_build | capc_check | generated | validator")
    for d, J in sorted(by.items()):
        g = lambda k: f(q([j.get(k, 0) for j in J], .5))
        print("  ", d, len(J), f(q([j["duration_min"] for j in J], .5)), g("capc_build"), g("capc_check"), g("generated_current"), g("validator"))

if __name__ == "__main__":
    main()
