#!/usr/bin/env bash
# Dev mode in one command: backend + frontend + monitor. Ctrl+C stops everything.
# Usage:  ./dev.sh            (ports: BACKEND_PORT=8000 FRONTEND_PORT=5173 ./dev.sh to change)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
BACKEND_PORT=${BACKEND_PORT:-8000}
FRONTEND_PORT=${FRONTEND_PORT:-5173}

say()  { printf '\033[1;36m▶ %s\033[0m\n' "$*"; }
fail() { printf '\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }

# 1) เครื่องมือที่ต้องมี
command -v uv  >/dev/null || fail "ไม่พบ uv — ติดตั้งด้วย: brew install uv"
command -v npm >/dev/null || fail "ไม่พบ npm — ติดตั้งด้วย: brew install node"

# 2) port ต้องว่าง
for port in $BACKEND_PORT $FRONTEND_PORT; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    lsof -nP -iTCP:"$port" -sTCP:LISTEN
    fail "port $port ถูกใช้อยู่ — ปิดตัวที่เปิดค้างก่อน (ดู PID ด้านบน แล้วใช้ kill <PID>)"
  fi
done

# ตัวตรวจ monitoring ต้องมีตัวเดียว (สองตัวจะ ping อุปกรณ์ถี่เกิน 30 วินาที)
if pgrep -f "python -m app.monitor" >/dev/null 2>&1; then
  pgrep -fl "python -m app.monitor"
  fail "มีตัวตรวจ monitoring เปิดอยู่แล้ว — ปิดก่อน (kill <PID> ด้านบน)"
fi

# 3) PostgreSQL
if ! pg_isready -q -h 127.0.0.1 2>/dev/null; then
  say "PostgreSQL ยังไม่เปิด — กำลังเปิด"
  brew services start postgresql@16 >/dev/null
  for _ in $(seq 1 20); do pg_isready -q -h 127.0.0.1 && break; sleep 0.5; done
  pg_isready -q -h 127.0.0.1 || fail "เปิด PostgreSQL ไม่สำเร็จ — ลอง: brew services restart postgresql@16"
fi

# 4) dependency + migration
[ -f "$ROOT/backend/.env" ] || fail "ไม่พบ backend/.env — คัดลอกจาก backend/.env.example แล้วใส่ค่า"
say "ตรวจ dependency backend"
(cd "$ROOT/backend" && uv sync --quiet)
if [ ! -d "$ROOT/frontend/node_modules" ]; then
  say "ติดตั้ง dependency frontend (ครั้งแรก)"
  (cd "$ROOT/frontend" && npm install --no-fund --no-audit)
fi
say "อัปเดตฐานข้อมูล (alembic upgrade head)"
(cd "$ROOT/backend" && uv run alembic upgrade head)

# 5) เปิดทั้งสามตัว — Ctrl+C ปิดทั้งหมด
pids=()
# process อื่นในกลุ่มเดียวกับสคริปต์ (ไม่นับตัวสคริปต์ / bash subshell / ตัว ps เอง)
children() {
  ps -A -o pid=,pgid=,comm= | awk -v g="$1" -v me="$$" \
    '$2 == g && $1 != me && $3 !~ /(^|\/)(-?bash|ps|awk)$/ { print $1 }'
}
cleanup() {
  trap - INT TERM EXIT
  printf '\n'; say "กำลังปิด server"
  # ส่ง TERM ให้ทุก process ในกลุ่มนี้ (uvicorn + reloader, npm + vite, ตัวตรวจ, sed) แต่ไม่ใช่ตัวสคริปต์เอง
  trap '' TERM
  local pgid others
  pgid="$(ps -o pgid= -p $$ | tr -d ' ')"
  kill -TERM 0 2>/dev/null || true
  # รอให้ทุกตัวปิดจริง (สูงสุด ~10 วินาที) แล้วค่อยบังคับปิดตัวที่ค้าง
  for _ in $(seq 1 40); do
    others="$(children "$pgid")"
    [ -z "$others" ] && break
    sleep 0.25
  done
  others="$(children "$pgid")"
  [ -n "$others" ] && kill -KILL $others 2>/dev/null || true
  say "ปิดแล้ว"
  exit 0
}
trap cleanup INT TERM EXIT

say "เปิด backend  → http://127.0.0.1:$BACKEND_PORT/api/v1/health"
(cd "$ROOT/backend" && exec uv run uvicorn app.main:app --reload \
    --host 127.0.0.1 --port "$BACKEND_PORT" 2>&1 | sed -u 's/^/[api] /') &
pids+=($!)

say "เปิด frontend → http://localhost:$FRONTEND_PORT"
(cd "$ROOT/frontend" && API_PORT="$BACKEND_PORT" exec npm run dev -- --port "$FRONTEND_PORT" --strictPort 2>&1 | sed -u 's/^/[web] /') &
pids+=($!)

say "เปิดตัวตรวจ monitoring (ping/TCP/HTTP ตามที่ตั้งไว้ในแต่ละอุปกรณ์)"
(cd "$ROOT/backend" && exec uv run python -m app.monitor 2>&1 | sed -u 's/^/[mon] /') &
pids+=($!)

say "พร้อมใช้งานที่ http://localhost:$FRONTEND_PORT  (กด Ctrl+C เพื่อปิด)"
# ถ้าตัวใดตัวหนึ่งล้ม ให้ปิดอีกตัวด้วย (bash 3.2 ของ macOS ไม่มี wait -n)
while kill -0 "${pids[0]}" 2>/dev/null && kill -0 "${pids[1]}" 2>/dev/null && kill -0 "${pids[2]}" 2>/dev/null; do sleep 1; done
printf '\033[1;31m✖ server ตัวหนึ่งหยุดทำงาน — ดู error ด้านบน\033[0m\n' >&2
exit 1
