# fm-otel.jq - derive the OTLP fleet metrics payload from the fleet ledger.
#
# bin/fm-otel.sh owns the mechanics; docs/configuration.md owns the metric
# contract. Input: the ledger as an array of parsed lines (null for a line that
# did not parse). Arguments: $pos (lines already sent), $now and $start (epoch
# seconds), $resource (extra resource attributes as an object), $home.
# Counters and histograms cover only ledger lines at or after $pos, the running
# gauge covers the whole ledger, and every pairing looks across the whole ledger.
def bounds: [60, 300, 900, 1800, 3600, 7200, 14400, 28800, 86400];
def attrs: to_entries | map({key, value: {stringValue: (.value | tostring)}});
def ns($s): ($s | tostring) + "000000000";

. as $raw
| [range(0; $raw | length) as $i | select($raw[$i] | type == "object") | $raw[$i] + {i: $i}] as $E
| ($E | map(select(.event == "task.dispatched"))
   | reduce .[] as $d ({}; .[$d.task] //= {project: ($d.project // "none"), kind: ($d.kind // "unknown")})) as $info
| def ti($t): $info[$t] // {project: "none", kind: "unknown"};
  def firsts($st): $E | map(select(.event == "task.status" and .state == $st))
    | group_by(.task) | map(.[0]) | map(select(.i >= $pos)) | map(ti(.task));
  def counter($name; $rows):
    ($rows | group_by(.) | map({attributes: (.[0] | attrs), startTimeUnixNano: ns($start),
       timeUnixNano: ns($now), asInt: (length | tostring)})) as $dp
    | if ($dp | length) == 0 then empty
      else {name: $name, sum: {aggregationTemporality: 1, isMonotonic: true, dataPoints: $dp}} end;
  def histogram($name; $rows):  # rows: {a: attribute object, v: seconds}
    ($rows | group_by(.a) | map(
       (map(.v) | map(if . < 0 then 0 else . end)) as $vs
       | ($vs | map(. as $v | bounds | map(select(. < $v)) | length)) as $ix
       | {attributes: (.[0].a | attrs), startTimeUnixNano: ns($start), timeUnixNano: ns($now),
          count: (length | tostring), sum: ($vs | add),
          bucketCounts: [range(0; (bounds | length) + 1) as $b | $ix | map(select(. == $b)) | length | tostring],
          explicitBounds: bounds})) as $dp
    | if ($dp | length) == 0 then empty
      else {name: $name, unit: "s", histogram: {aggregationTemporality: 1, dataPoints: $dp}} end;
  ($E | map(select(.i >= $pos))) as $N
  | [
      counter("quartermaster.workers.started";
        $N | map(select(.event == "task.dispatched") | {project: (.project // "none"), kind: (.kind // "unknown")})),
      counter("quartermaster.workers.finished"; firsts("done")),
      counter("quartermaster.workers.failed"; firsts("failed")),
      counter("quartermaster.prs.merged";
        $N | map(select(.event == "task.merged") | ti(.task) + {via: (.via // "pr")})),
      histogram("quartermaster.pr.merge_wait";
        [$N[] | select(.event == "task.merged") | . as $m
         | ($E | map(select(.task == $m.task and .event == "task.pr_ready" and .i < $m.i)) | last) as $r
         | select($r != null) | {a: {project: ti($m.task).project}, v: ($m.ts - $r.ts)}]),
      histogram("quartermaster.decision.wait";
        [$N[] | select(.event == "task.status" and .state == "resolved" and .key != null) | . as $r
         | ($E | map(select(.task == $r.task and .event == "task.status" and .key == $r.key and .i < $r.i)) | last) as $d
         | select($d != null and $d.state == "needs-decision")
         | {a: {project: ti($r.task).project,
                decision: (if ($r.key | IN("spec-approval", "tests-approval", "test-change")) then $r.key
                           elif ($r.key | startswith("nm-")) then "validation" else "other" end)},
            v: ($r.ts - $d.ts)}]),
      ( [$N[] | select(.event == "task.status" and .state == "needs-decision" and ((.key // "") | startswith("nm-")))
         | {project: ti(.task).project,
            n: ((.text // "") | capture("findings=(?<f>[^ ]+)")? | .f | split(",") | length) // 0}]
        | group_by(.project)
        | map({attributes: ({project: .[0].project} | attrs), startTimeUnixNano: ns($start), timeUnixNano: ns($now),
               asInt: (map(.n) | add | tostring)})
        | map(select(.asInt != "0")) as $dp
        | if ($dp | length) == 0 then empty
          else {name: "quartermaster.validation.findings", sum: {aggregationTemporality: 1, isMonotonic: true, dataPoints: $dp}} end ),
      ( [$E[] | select(.event == "task.dispatched" or .event == "task.cleaned_up")] | group_by(.task) | map(.[-1])
        | map(select(.event == "task.dispatched") | ti(.task)) | group_by(.)
        | map({attributes: (.[0] | attrs), timeUnixNano: ns($now), asInt: (length | tostring)}) as $dp
        | if ($dp | length) == 0 then empty else {name: "quartermaster.workers.running", gauge: {dataPoints: $dp}} end )
    ] as $metrics
  | {resourceMetrics: [{
      resource: {attributes: ({"service.name": "quartermaster", "quartermaster.home": $home} + $resource | attrs)},
      scopeMetrics: [{scope: {name: "quartermaster"}, metrics: $metrics}]}]}
