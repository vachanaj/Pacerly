#!/usr/bin/env bash
# Runs one load-test scenario as a Kubernetes Job and collects everything
# needed for the performance report into results/<scenario>-<timestamp>/.
#
#   ./scripts/run-in-cluster.sh <scenario> [scale]
#   NAMESPACE=pacerly ./scripts/run-in-cluster.sh stress
#
# Scenarios: smoke | load | stress | spike | soak
set -euo pipefail

SCENARIO="${1:-smoke}"
SCALE="${2:-1}"
NAMESPACE="${NAMESPACE:-default}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STAMP="$(date +%Y%m%d-%H%M%S)"
JOB_NAME="k6-${SCENARIO}-$(date +%H%M%S)"
OUT="$ROOT/results/${SCENARIO}-${STAMP}"
mkdir -p "$OUT"

echo ">> Namespace: $NAMESPACE | scenario: $SCENARIO | scale: $SCALE"
echo ">> Results:   $OUT"

# 1. Upload the current k6 scripts as a ConfigMap
kubectl -n "$NAMESPACE" create configmap k6-scripts \
  --from-file="$ROOT/k6/main.js" \
  --from-file="$ROOT/k6/config.js" \
  --from-file="$ROOT/k6/auth.js" \
  --from-file="$ROOT/k6/payloads.js" \
  --dry-run=client -o yaml | kubectl -n "$NAMESPACE" apply -f -

kubectl -n "$NAMESPACE" get configmap k6-config >/dev/null \
  || { echo "!! Apply k8s/k6-config.yaml first"; exit 1; }

# 2. Record the state of the system before the test
kubectl -n "$NAMESPACE" get deploy,hpa,pods -o wide > "$OUT/before.txt" 2>&1 || true

# 3. Start sampling resource usage in the background
"$ROOT/scripts/collect-metrics.sh" "$OUT" &
COLLECTOR_PID=$!
trap 'kill $COLLECTOR_PID 2>/dev/null || true' EXIT

# 4. Start the Job
sed -e "s/\${SCENARIO}/$SCENARIO/g" -e "s/\${SCALE}/$SCALE/g" -e "s/\${JOB_NAME}/$JOB_NAME/g" \
  "$ROOT/k8s/k6-job.yaml" | kubectl -n "$NAMESPACE" apply -f -
echo "$(date -Iseconds) test started" > "$OUT/timeline.txt"

echo ">> Waiting for the k6 pod to start..."
kubectl -n "$NAMESPACE" wait --for=condition=ready pod -l job-name="$JOB_NAME" --timeout=180s || true

# 5. Stream the k6 output to the terminal and to a file until the Job ends
kubectl -n "$NAMESPACE" logs -f "job/$JOB_NAME" | tee "$OUT/k6-output.txt" || true
kubectl -n "$NAMESPACE" wait --for=condition=complete --timeout=60s "job/$JOB_NAME" \
  || kubectl -n "$NAMESPACE" wait --for=condition=failed --timeout=10s "job/$JOB_NAME" || true
echo "$(date -Iseconds) test finished" >> "$OUT/timeline.txt"

# k6 exits non-zero when a threshold fails; that is a result, not an error.
STATUS=$(kubectl -n "$NAMESPACE" get job "$JOB_NAME" -o jsonpath='{.status.conditions[0].type}' || true)
echo ">> Job status: ${STATUS:-unknown} (Failed usually means an SLO threshold was crossed)"

# 6. Let the collector capture the recovery period, then stop it
sleep "${COOLDOWN_SECONDS:-60}"
kill $COLLECTOR_PID 2>/dev/null || true

# 7. Extract the machine-readable summary and record the state after the test
sed -n '/###SUMMARY_JSON_START###/,/###SUMMARY_JSON_END###/p' "$OUT/k6-output.txt" \
  | sed '1d;$d' > "$OUT/summary.json" || true
kubectl -n "$NAMESPACE" get deploy,hpa,pods -o wide > "$OUT/after.txt" 2>&1 || true
kubectl -n "$NAMESPACE" get events --sort-by=.lastTimestamp > "$OUT/events.txt" 2>&1 || true

# Restarts / OOMKills during the test are a key bottleneck signal
kubectl -n "$NAMESPACE" get pods -o \
  custom-columns='POD:.metadata.name,RESTARTS:.status.containerStatuses[*].restartCount,LAST_TERMINATION:.status.containerStatuses[*].lastState.terminated.reason' \
  > "$OUT/restarts.txt" 2>&1 || true

# 8. Charts
if command -v python3 >/dev/null && python3 -c 'import matplotlib' 2>/dev/null; then
  python3 "$ROOT/scripts/plot_metrics.py" "$OUT" || true
else
  echo ">> pip install matplotlib, then run: python3 scripts/plot_metrics.py $OUT"
fi

echo ">> Done. Files in $OUT"
