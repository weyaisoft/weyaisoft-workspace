# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002
"""Fetch merged PRs and traceability.yml runs (+ jobs for a spread sample) into raw/.
PRs and runs are fetched afresh each time; step timings already fetched are kept.
Rerun: python -I scripts/delivery/fetch_github.py [--sample-every N] [--push-every N]
"""
import argparse, json, os, pathlib, re, subprocess, sys, time
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from paths import RAW
RAW.mkdir(parents=True, exist_ok=True)
REPO = "weyaisoft/Capsuleer"
FLAGS = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0

def run_gh(args):
    """Run gh hidden, retrying GitHub's transient 5xx and GraphQL timeout answers (a 502 mid-pagination ended a run on 2026-11-09)."""
    for wait in (5, 20, 60, None):
        r = subprocess.run(["gh", *args], capture_output=True, text=True, encoding="utf-8", creationflags=FLAGS)
        if not r.returncode or wait is None or not re.search(r"HTTP 5\d\d|Something went wrong", r.stderr):
            return r
        print(f"gh {args[0]}: {r.stderr.strip()[:80]}; retrying in {wait} s", flush=True)
        time.sleep(wait)

def gh(args):
    r = run_gh([*args, "-R", REPO])
    if r.returncode:
        raise SystemExit(f"gh {' '.join(args)} failed: {r.stderr[:500]}")
    return json.loads(r.stdout)

Q = """query($cursor:String){repository(owner:"weyaisoft",name:"Capsuleer"){
 pullRequests(states:MERGED,first:50,after:$cursor,orderBy:{field:CREATED_AT,direction:ASC}){
  pageInfo{hasNextPage endCursor}
  nodes{number title headRefName createdAt mergedAt additions deletions changedFiles
   reviews{totalCount} comments{totalCount}
   commits(first:250){totalCount nodes{commit{oid authoredDate committedDate messageHeadline}}}}}}}"""

def fetch_prs():
    # gh pr list --json commits exceeds GraphQL's node limit at 1000, so page the same fields 50 at a time.
    out, cursor = [], None
    while True:
        args = ["api", "graphql", "-f", "query=" + Q]
        if cursor: args += ["-f", "cursor=" + cursor]
        r = run_gh(args)
        if r.returncode: raise SystemExit("graphql failed: " + r.stderr[:500])
        page = json.loads(r.stdout)["data"]["repository"]["pullRequests"]
        for n in page["nodes"]:
            n["commitCount"] = n["commits"]["totalCount"]
            n["commits"] = [c["commit"] for c in n["commits"]["nodes"]]
            out.append(n)
        if not page["pageInfo"]["hasNextPage"]: return out
        cursor = page["pageInfo"]["endCursor"]

def fetch_runs():
    # gh run list caps at 1000; the REST endpoint pages through every run of the workflow.
    r = run_gh(["api", "--paginate", "--slurp", f"repos/{REPO}/actions/workflows/traceability.yml/runs?per_page=100"])
    if r.returncode: raise SystemExit("runs failed: " + r.stderr[:500])
    out = []
    for page in json.loads(r.stdout):
        for w in page["workflow_runs"]:
            out.append({"databaseId": w["id"], "event": w["event"], "headSha": w["head_sha"],
                        "headBranch": w["head_branch"], "conclusion": w["conclusion"], "status": w["status"],
                        "createdAt": w["created_at"], "updatedAt": w["updated_at"],
                        "startedAt": w.get("run_started_at"), "runAttempt": w.get("run_attempt"),
                        "displayTitle": w.get("display_title")})
    return out

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--sample-every", type=int, default=12, help="fetch step timings for every Nth run (0: none)")
    ap.add_argument("--push-every", type=int, default=3, help="and for every Nth push run on main (0: none)")
    a = ap.parse_args()
    prs = fetch_prs()
    (RAW / "prs.json").write_text(json.dumps(prs), encoding="utf-8")
    print("prs", len(prs))
    runs = fetch_runs()
    (RAW / "runs.json").write_text(json.dumps(runs), encoding="utf-8")
    print("runs", len(runs))
    every = a.sample_every
    if every:
        runs = sorted((r for r in runs if r.get("conclusion") in ("success", "failure")), key=lambda r: r["createdAt"])
        jobs_path = RAW / "jobs.json"
        jobs = json.loads(jobs_path.read_text(encoding="utf-8")) if jobs_path.exists() else {}
        pick = runs[::every] + runs[-1:]
        if a.push_every:   # denser sample of main's push runs, where the full suites run
            pick += [r for r in runs if r["event"] == "push"][::a.push_every]
        for r in pick:
            k = str(r["databaseId"])
            if k in jobs: continue
            try:
                jobs[k] = gh(["run", "view", k, "--json", "jobs"])["jobs"]
            except SystemExit as e:
                print("skip", k, e); continue
        jobs_path.write_text(json.dumps(jobs), encoding="utf-8")
        print("jobs", len(jobs))

if __name__ == "__main__":
    main()
