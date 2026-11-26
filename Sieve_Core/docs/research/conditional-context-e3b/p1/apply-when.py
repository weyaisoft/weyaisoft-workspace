# apply-when.py <buckets dir> <when.json>: sets each fixture record's condition from the live reader's (when.json maps
# a record id to its "when"), in every bucket: run 2's decisions and commitments (when.json of run 2) and the E3b
# pilot's facts and problems (live-fixture-when-more.mjs under the experiment's facts_problems).
import json, os, sys
d, when = sys.argv[1], json.load(open(sys.argv[2]))
n = 0
for name in os.listdir(d):
    path = os.path.join(d, name)
    data = json.load(open(path))
    for i in data["items"]:
        if i["id"] in when:
            i["when"] = when[i["id"]]
            n += 1
    json.dump(data, open(path, "w"), indent=1)
print(f"conditions set on {n} records")
