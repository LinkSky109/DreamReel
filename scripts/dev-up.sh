#!/usr/bin/env bash
# DreamReel 本地一键启动：API + Vite（+ 可选 LiteLLM）
# 用法：./scripts/dev-up.sh [--no-open]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
RUN_DIR="$ROOT/.run"
mkdir -p "$RUN_DIR"

if [[ ! -f .env ]]; then
  echo "缺少 .env。请先执行：cp .env.example .env" >&2
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
NODE_MINOR="$(node -p 'process.versions.node.split(".")[1]')"
if (( NODE_MAJOR < 20 || (NODE_MAJOR == 20 && NODE_MINOR < 19) )); then
  echo "Node 版本过低：$(node -v)，需要 >= 20.19.0" >&2
  exit 1
fi

API_PORT="$(awk -F= '/^PORT=/{gsub(/[[:space:]]/, "", $2); print $2; exit}' .env)"
API_PORT="${API_PORT:-3001}"

is_dreamreel_api() {
  curl -fsS --max-time 2 "http://127.0.0.1:$1/health" 2>/dev/null | grep -q '"service":"DreamReel API"'
}

is_dreamreel_web() {
  curl -fsS --max-time 2 "http://localhost:$1/" 2>/dev/null | grep -q 'DreamReel / 梦卷'
}

port_busy() {
  lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1
}

# ---------- 后端 ----------
if is_dreamreel_api "$API_PORT"; then
  echo "复用已运行后端：http://localhost:$API_PORT"
else
  if port_busy "$API_PORT"; then
    echo "端口 $API_PORT 被其他程序占用，DreamReel 后端无法启动：" >&2
    lsof -nP -iTCP:"$API_PORT" -sTCP:LISTEN >&2 || true
    exit 1
  fi

  echo "启动后端：http://localhost:$API_PORT"
  nohup node src/server.js > "$RUN_DIR/api.log" 2>&1 &
  API_PID=$!
  echo "$API_PID" > "$RUN_DIR/api.pid"

  for _ in $(seq 1 30); do
    if is_dreamreel_api "$API_PORT"; then break; fi
    if ! kill -0 "$API_PID" 2>/dev/null; then
      echo "后端启动失败，日志：" >&2
      tail -40 "$RUN_DIR/api.log" >&2 || true
      exit 1
    fi
    sleep 1
  done
  if ! is_dreamreel_api "$API_PORT"; then
    echo "后端 30s 内未就绪，日志：" >&2
    tail -40 "$RUN_DIR/api.log" >&2 || true
    exit 1
  fi
fi

# ---------- 前端 ----------
WEB_PORT=""
WEB_REUSE=0
for p in $(seq 5173 5190); do
  if is_dreamreel_web "$p"; then
    WEB_PORT="$p"
    WEB_REUSE=1
    break
  fi
done

if [[ -z "$WEB_PORT" ]]; then
  for p in $(seq 5173 5190); do
    if ! port_busy "$p"; then
      WEB_PORT="$p"
      break
    fi
  done
fi

if [[ -z "$WEB_PORT" ]]; then
  echo "5173-5190 没有空闲端口" >&2
  exit 1
fi

if [[ "$WEB_REUSE" == "1" ]]; then
  echo "复用已运行前端：http://localhost:$WEB_PORT"
else
  echo "启动前端：http://localhost:$WEB_PORT"
  VITE_PORT="$WEB_PORT" nohup ./node_modules/.bin/vite --config web/vite.config.ts > "$RUN_DIR/web.log" 2>&1 &
  WEB_PID=$!
  echo "$WEB_PID" > "$RUN_DIR/web.pid"

  for _ in $(seq 1 30); do
    if is_dreamreel_web "$WEB_PORT"; then break; fi
    if ! kill -0 "$WEB_PID" 2>/dev/null; then
      echo "前端启动失败，日志：" >&2
      tail -40 "$RUN_DIR/web.log" >&2 || true
      exit 1
    fi
    sleep 1
  done
  if ! is_dreamreel_web "$WEB_PORT"; then
    echo "前端 30s 内未就绪，日志：" >&2
    tail -40 "$RUN_DIR/web.log" >&2 || true
    exit 1
  fi
fi

# ---------- 可选依赖 ----------
if ! port_busy 4000; then
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    echo "启动 LiteLLM：http://localhost:4000"
    docker compose up -d litellm >/dev/null 2>&1 || echo "⚠ LiteLLM 启动失败（不影响基础页面，AI 文本功能会回退/报错）"
  else
    echo "⚠ 未检测到 Docker，LiteLLM :4000 未启动；AI 文本功能可能不可用"
  fi
fi

if command -v nc >/dev/null 2>&1 && ! nc -z 127.0.0.1 5432 >/dev/null 2>&1; then
  echo "⚠ PostgreSQL :5432 未监听；小说域功能不可用，请先启动数据库"
fi

echo
echo "DreamReel 已就绪："
echo "  前端  http://localhost:$WEB_PORT"
echo "  后端  http://localhost:$API_PORT/health"
echo "  日志  $RUN_DIR/api.log  $RUN_DIR/web.log"
echo "  停止  ./scripts/dev-down.sh"
echo

if [[ "${1:-}" != "--no-open" ]]; then
  if command -v open >/dev/null 2>&1; then
    open "http://localhost:$WEB_PORT"
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "http://localhost:$WEB_PORT" >/dev/null 2>&1 || true
  fi
fi
