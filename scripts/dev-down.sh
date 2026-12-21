#!/usr/bin/env bash
# 停止由 scripts/dev-up.sh 启动的进程（复用的外部进程不会被杀）
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN_DIR="$ROOT/.run"

stop_one() {
  local name="$1" pidfile="$RUN_DIR/$1.pid"
  [[ -f "$pidfile" ]] || return 0
  local pid
  pid="$(cat "$pidfile" 2>/dev/null || true)"
  if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
    local cmd
    cmd="$(ps -p "$pid" -o command= 2>/dev/null || true)"
    if [[ "$cmd" == *"src/server.js"* || "$cmd" == *"vite"* ]]; then
      kill "$pid" 2>/dev/null || true
      echo "已停止 $name (pid $pid)"
    else
      echo "跳过 $name：pid $pid 已不是 DreamReel 进程"
    fi
  fi
  rm -f "$pidfile"
}

stop_one api
stop_one web
