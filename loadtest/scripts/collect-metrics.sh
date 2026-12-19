#!/usr/bin/env bash
# Samples resource usage while a test runs, so you can see WHICH component
# saturates first. Writes CSV files into the given output directory.
#
#   ./scripts/collect-metrics.sh results/manual-run      (Ctrl+C to stop)
#
# Needs metrics-server for `kubectl top` (minikube: `minikube addons enable metrics-server`).
# Optional env vars:
#   NAMESPACE          namespace of your app (default: default)
#   INTERVAL           seconds between samples (default: 5)
#   RABBITMQ_POD       e.g. rabbitmq-0       -> queue depth (consumer backlog)
#   POSTGRES_PODS      e.g. "activity-db-0 pacing-db-0" -> active DB connections
#   POSTGRES_USER      default: pacerly
set -uo pipefail

OUT="${1:-results/manual-$(date +%Y%m%d-%H%M%S)}"
NAMESPACE="${NAMESPACE:-default}"
INTERVAL="${INTERVAL:-5}"
mkdir -p "$OUT"

echo "timestamp,pod,cpu_millicores,memory_mib" > "$OUT/pods.csv"
echo "timestamp,hpa,current_replicas,desired_replicas,cpu_utilization_pct" > "$OUT/hpa.csv"
echo "timestamp,deployment,ready_replicas" > "$OUT/replicas.csv"
[ -n "${RABBITMQ_POD:-}" ] && echo "timestamp,queue,messages_ready,messages_unacked,consumers" > "$OUT/rabbitmq.csv"
[ -n "${POSTGRES_PODS:-}" ] && echo "timestamp,pod,active,idle,total" > "$OUT/postgres.csv"

while true; do
  TS=$(date +%s)

  kubectl top pods -n "$NAMESPACE" --no-headers 2>/dev/null \
    | awk -v ts="$TS" '{
        cpu=$2; mem=$3;
        if (cpu ~ /m$/) { sub(/m$/,"",cpu) } else { cpu=cpu*1000 }
        if (mem ~ /Gi$/) { sub(/Gi$/,"",mem); mem=mem*1024 } else { sub(/Mi$/,"",mem) }
        print ts "," $1 "," cpu "," mem }' >> "$OUT/pods.csv"

  kubectl get hpa -n "$NAMESPACE" --no-headers -o \
    custom-columns='N:.metadata.name,C:.status.currentReplicas,D:.status.desiredReplicas,U:.status.currentMetrics[*].resource.current.averageUtilization' 2>/dev/null \
    | awk -v ts="$TS" '{ print ts "," $1 "," $2 "," $3 "," $4 }' >> "$OUT/hpa.csv"

  kubectl get deploy -n "$NAMESPACE" --no-headers \
    -o custom-columns='N:.metadata.name,R:.status.readyReplicas' 2>/dev/null \
    | awk -v ts="$TS" '{ r=($2=="<none>")?0:$2; print ts "," $1 "," r }' >> "$OUT/replicas.csv"

  if [ -n "${RABBITMQ_POD:-}" ]; then
    kubectl exec -n "$NAMESPACE" "$RABBITMQ_POD" -- \
      rabbitmqctl list_queues -q --no-table-headers name messages_ready messages_unacknowledged consumers 2>/dev/null \
      | awk -v ts="$TS" 'NF==4 { print ts "," $1 "," $2 "," $3 "," $4 }' >> "$OUT/rabbitmq.csv"
  fi

  for P in ${POSTGRES_PODS:-}; do
    # The password comes from the container's own environment.
    kubectl exec -i -n "$NAMESPACE" "$P" -- sh -c 'PGPASSWORD="${POSTGRES_PASSWORD:-$POSTGRESQL_PASSWORD}" psql -U "${POSTGRES_USER:-${POSTGRESQL_USERNAME:-postgres}}" -d postgres -At -F,' 2>/dev/null <<'SQL' | awk -v ts="$TS" -v pod="$P" 'NF { print ts "," pod "," $0 }' >> "$OUT/postgres.csv"
select count(*) filter (where state='active'), count(*) filter (where state='idle'), count(*) from pg_stat_activity where backend_type='client backend';
SQL
  done

  sleep "$INTERVAL"
done
