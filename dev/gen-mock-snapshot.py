#!/usr/bin/env python3
"""Build plugin/dev/mock-snapshot.js: the live cluster/limits data (read-only Slurm queries) with two invented jobs of mine.
Used by dev/web.html to render the web dashboard without a connection. Usage: python3 plugin/dev/gen-mock-snapshot.py"""
import json, os, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", ".."))
import server as S

nodes = S.collect_nodes(); queue = S.collect_queue(S.SQ_CLUSTER)
# Other users' netids are replaced (this file is committed); my two invented pending jobs get priorities in the middle of the real ones.
names = {}
for j in queue: j["user"] = names.setdefault(j["user"], "user%02d" % (len(names) + 1))
gp = sorted(j["prio"] for j in queue if j["state"] == "PENDING" and j["gpus"] and S.why_waiting(j["reason"]) == "priority") or [1]
queue += [dict(queue[0], id="412077", user="xs3425", state="PENDING", reason="Priority", gpus=1, cpus=4, req_type="3g.20gb", prio=gp[len(gp) // 2], limit="12:00:00", nodelist="")]
parts, cl, nl = S.summarize(nodes, queue)
fast = dict(partitions=parts, cluster=cl, nodes=nl, total_jobs=len(queue), qos_use=S.qos_use(queue), queue=S.queue_summary(queue, nodes, {"412077"}))
def J(i, n, st, q, c, g, partition="gpu", reason="Priority"):
    return dict(id=i, qos=q, name=n, partition=partition, state=st, reason="None" if st == "RUNNING" else reason, elapsed="52:00",
                elapsed_s=3120 if st == "RUNNING" else 0, limit="4:00:00", nodes=1, cpus=c, mem="32G", gpus=g, tres="", pernode="", start="N/A", nodelist="adroit-h11g1")
mine = dict(jobs=[J("412001", "train-resnet-ablation", "RUNNING", "gpu-short", 4, 1), J("412077", "eval-sweep", "PENDING", "gpu-medium", 4, 1, reason="Priority"),
                  J("411950", "tokenize-corpus", "RUNNING", "medium", 16, 0, partition="all")])
raw = S.collect_limits()
slow = dict(history=[dict(id="411800", name="preprocess-shards", partition="all", state="COMPLETED", exit="0:0", elapsed="01:12:40", limit="4:00:00", cpus=8, gpus=0, end="2026-12-16T09:40:00", cpu_eff=71.2, mem_eff=44.0),
                     dict(id="411790", name="train-baseline", partition="gpu", state="FAILED", exit="1:0", elapsed="00:04:12", limit="1:00:00", cpus=4, gpus=1, end="2026-12-16T08:55:00", cpu_eff=12.0, mem_eff=20.5)],
            fairshare=[dict(account="grad", fairshare="0.442799")])
mine["jobs"][1]["est_at"] = int(time.time()) + 135 * 60
limits = S.derive(mine, fast, slow, raw)
now = time.time()
data = dict(mine=mine, fast=fast, slow=slow, limits=limits, errors={}, user="user", now=now, polled=dict(mine=now - 1, fast=now - 2, slow=now - 100))
open(os.path.join(HERE, "mock-snapshot.js"), "w").write("window.__ADROIT_SNAPSHOT = " + json.dumps(data) + "\n")
print("ok")
