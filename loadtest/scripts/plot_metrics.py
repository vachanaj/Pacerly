#!/usr/bin/env python3
"""Turns the CSVs from collect-metrics.sh into PNG charts for the report.

    pip install matplotlib
    python3 scripts/plot_metrics.py results/stress-20261216-140000
"""
import csv
import sys
from collections import defaultdict
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402


def read(path: Path):
    if not path.exists():
        return []
    with path.open() as f:
        return list(csv.DictReader(f))


def series(rows, key, value, t0):
    out = defaultdict(lambda: ([], []))
    for r in rows:
        try:
            out[r[key]][0].append((int(r["timestamp"]) - t0) / 60)
            out[r[key]][1].append(float(r[value]))
        except (ValueError, KeyError):
            continue
    return out


def group_name(pod: str) -> str:
    # "activity-service-7d9f8-abcde" -> "activity-service"
    # "postgres-activity-0" (StatefulSet)  -> "postgres-activity"
    parts = pod.split("-")
    if parts[-1].isdigit():
        return "-".join(parts[:-1])
    return "-".join(parts[:-2]) if len(parts) > 2 else pod


def plot(data, title, ylabel, out_file, top=None, aggregate=False):
    if not data:
        return
    if aggregate:  # sum per deployment, so replicas are added together
        agg = defaultdict(lambda: defaultdict(float))
        for name, (xs, ys) in data.items():
            for x, y in zip(xs, ys):
                agg[group_name(name)][x] += y
        data = {k: (sorted(v), [v[x] for x in sorted(v)]) for k, v in agg.items()}
    items = sorted(data.items(), key=lambda kv: max(kv[1][1] or [0]), reverse=True)
    if top:
        items = items[:top]
    fig, ax = plt.subplots(figsize=(11, 5))
    for name, (xs, ys) in items:
        ax.plot(xs, ys, label=name, linewidth=1.6)
    ax.set_title(title)
    ax.set_xlabel("minutes since start")
    ax.set_ylabel(ylabel)
    ax.grid(alpha=0.3)
    ax.legend(fontsize=8, loc="upper left", bbox_to_anchor=(1, 1))
    fig.tight_layout()
    fig.savefig(out_file, dpi=130)
    plt.close(fig)
    print(f"wrote {out_file}")


def main():
    d = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    pods = [r for r in read(d / "pods.csv") if not r["pod"].startswith("k6-")]
    if not pods:
        print("no pods.csv data (is metrics-server installed?)")
        return
    t0 = min(int(r["timestamp"]) for r in pods)

    plot(series(pods, "pod", "cpu_millicores", t0), "CPU per deployment (sum of pods)",
         "millicores", d / "cpu.png", top=10, aggregate=True)
    plot(series(pods, "pod", "cpu_millicores", t0), "CPU per pod (top 10)",
         "millicores", d / "cpu-per-pod.png", top=10)
    plot(series(pods, "pod", "memory_mib", t0), "Memory per pod (top 10)",
         "MiB", d / "memory.png", top=10)
    plot(series(read(d / "replicas.csv"), "deployment", "ready_replicas", t0),
         "Ready replicas per deployment", "replicas", d / "replicas.png")
    rmq = read(d / "rabbitmq.csv")
    plot(series(rmq, "queue", "messages_ready", t0),
         "RabbitMQ queue depth (consumer backlog)", "messages", d / "rabbitmq.png")
    plot(series(read(d / "postgres.csv"), "pod", "total", t0),
         "PostgreSQL client connections", "connections", d / "postgres.png")


if __name__ == "__main__":
    main()
