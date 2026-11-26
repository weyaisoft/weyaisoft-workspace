# delivered.py <out dir>: per arm, what the Sieve-made subscriptions put in front of the agent, read from each run's
# own transcripts (projects/**.jsonl): firings delivered (the header), of those how many gave the record's words and
# how many only a pointer (its words given earlier), and notes of a firing that found no room. Per condition too.
import collections, glob, json, os, re, sys

out = sys.argv[1]
HEAD = re.compile(r"record brought back because what it names happened (s-[0-9a-f]{8}) \(its record names ([^,]+(?:, [^,]+)*?), and")
per_arm = collections.defaultdict(collections.Counter)
per_cond = collections.defaultdict(collections.Counter)
for run in sorted(os.listdir(out)):
    arm = run.split("-")[1]
    seen = set()
    for f in glob.glob(os.path.join(out, run, "projects", "**", "*.jsonl"), recursive=True):
        for line in open(f, encoding="utf-8", errors="replace"):
            if "record brought back" not in line and "no room beside" not in line:
                continue
            try:
                text = json.dumps(json.loads(line))
            except Exception:
                text = line
            # One hook output can be echoed in several transcript events; count each distinct firing text once per run.
            for block in re.findall(r"record brought back because what it names happened s-[0-9a-f]{8}.*?(?=Sieve: a record brought back|\"|$)", text):
                key = block[:400]
                if key in seen:
                    continue
                seen.add(key)
                m = HEAD.search(block)
                cond = m.group(2) if m else "?"
                kind = "pointer" if "its words were given to you earlier" in block else "words"
                per_arm[arm][kind] += 1
                per_cond[cond][kind] += 1
            if "no room beside" in text:
                per_arm[arm]["no room"] += 1
    per_arm[arm]["runs"] += 0
for arm, c in sorted(per_arm.items()):
    print(arm, dict(c))
for cond, c in sorted(per_cond.items(), key=lambda x: -sum(x[1].values())):
    print(f"  {cond}: {dict(c)}")
