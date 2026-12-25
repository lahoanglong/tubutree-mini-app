#!/usr/bin/env bash
# Bật kênh email báo động (Gmail SMTP) trên VPS: ghi 7 biến OPS_ALERT_EMAIL_TO + SMTP_* vào /opt/tubutree/.env rồi tạo lại container API.
# Đường tay thay cho `ops.yml` hành động set-env khi workflow VM chưa bật. Chạy trên máy người vận hành, không chạy trên VPS:
#   bash tools/ops/set-smtp.sh [địa chỉ Gmail gửi và nhận, mặc định tubutree@gmail.com]
# Mật khẩu ứng dụng Gmail (16 chữ, tạo ở myaccount.google.com/apppasswords) được hỏi ẩn, đi qua stdin của ssh: không nằm trên
# dòng lệnh, không in ra, không ghi file ở máy này.
# Chỉ chạy khi container API đang chạy đúng image tubutree-api:latest và compose/.env không lệch với lúc tạo container: tạo lại API
# lấy image :latest (CMD chạy prisma migrate deploy), nên một deploy dở dang sẽ làm migration chạy ngoài cửa sổ deploy.
# API không lên healthy trong 120 giây, hay lệnh tạo lại lỗi, thì trả .env cũ và tạo lại API.
# Biến môi trường: TUBU_SSH (lệnh ssh tới VPS), TUBU_DIR (mặc định /opt/tubutree).
set -euo pipefail

ADDR="${1:-tubutree@gmail.com}"
[[ "$ADDR" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || { echo "Địa chỉ email không hợp lệ: $ADDR" >&2; exit 1; }
# IP VPS không nằm trong repo: TUBU_VPS_IP, hoặc ~/.config/tubu/ops.env (mẫu ở ops/ops.env.example).
VPS_IP="${TUBU_VPS_IP:-$(sed -n 's/^TUBU_VPS_IP=//p' "${TUBU_OPS_ENV:-$HOME/.config/tubu/ops.env}" 2>/dev/null || true)}"
if [ -z "${TUBU_SSH:-}" ] && [ -z "$VPS_IP" ]; then
  echo "Chưa biết IP VPS: đặt TUBU_VPS_IP trong ~/.config/tubu/ops.env (mẫu: ops/ops.env.example) hoặc đặt TUBU_SSH." >&2; exit 1
fi
SSH_CMD="${TUBU_SSH:-ssh -i $HOME/.ssh/chodeli_vietnix_vps -o ConnectTimeout=15 root@$VPS_IP}"
DIR="${TUBU_DIR:-/opt/tubutree}"

read -rsp "Mật khẩu ứng dụng Gmail cho $ADDR: " P; echo
P="${P// /}"
[[ "$P" =~ ^[a-zA-Z]{16}$ ]] || { echo "Mật khẩu ứng dụng Gmail phải đúng 16 chữ cái (bỏ dấu cách)." >&2; exit 1; }

REMOTE=$(cat <<EOF
set -euo pipefail
umask 077
# P tới qua biến môi trường của ssh; chuyển sang biến không export để các lệnh con (docker, cp...) không mang mật khẩu.
PW=\$P; unset P
cd '$DIR'
DC="docker compose -f docker-compose.vietnix.yml"
CID=\$(\$DC ps -q api </dev/null)
[ -n "\$CID" ] || { echo "DỪNG: không thấy container api đang chạy."; exit 1; }
RUN_IMG=\$(docker inspect -f '{{.Image}}' "\$CID")
LATEST_IMG=\$(docker image inspect -f '{{.Id}}' tubutree-api:latest)
[ "\$RUN_IMG" = "\$LATEST_IMG" ] || { echo "DỪNG: tubutree-api:latest khác image API đang chạy (có deploy dở?). Không đổi gì; deploy cho xong rồi chạy lại."; exit 1; }
# Hỏi chính compose (--dry-run, không đổi gì) xem lệnh tạo lại API có làm gì khi .env chưa đổi: khớp thì mọi dòng là "Running".
# Không so "config --hash" với nhãn container: compose v5.3.1 trên VPS cho hai hash khác nhau ngay sau deploy dù không có gì đổi.
DRY=\$(\$DC --dry-run up -d --no-build --no-deps api </dev/null 2>&1) || { printf '%s\n' "\$DRY" | tail -3; echo "DỪNG: docker compose --dry-run lỗi. Không đổi gì."; exit 1; }
if ! printf '%s\n' "\$DRY" | grep -q ' Running' || printf '%s\n' "\$DRY" | grep -v '^[[:space:]]*\$' | grep -qv ' Running[[:space:]]*\$'; then
  printf '%s\n' "\$DRY" | tail -5
  echo "DỪNG: compose sẽ tạo lại hoặc bật API dù .env chưa đổi (compose hoặc .env đã đổi sau lần tạo container?). Không đổi gì; kiểm git status, .env rồi deploy hoặc tạo lại API trước."; exit 1
fi
TS=\$(date +%Y%m%d-%H%M%S)-\$\$
cp .env ".env.bak-smtp-\$TS"; chmod 600 ".env.bak-smtp-\$TS"
KEYS='OPS_ALERT_EMAIL_TO|SMTP_HOST|SMTP_PORT|SMTP_SECURE|SMTP_USER|SMTP_PASS|SMTP_FROM'
NEW=\$(mktemp .env.smtp-new.XXXXXX)
trap 'rm -f "\$NEW"' EXIT
{
  grep -vE "^(\$KEYS)=" ".env.bak-smtp-\$TS" || true
  printf '%s\n' 'OPS_ALERT_EMAIL_TO=$ADDR' 'SMTP_HOST=smtp.gmail.com' 'SMTP_PORT=465' 'SMTP_SECURE=true' 'SMTP_USER=$ADDR'
  printf 'SMTP_PASS=%s\n' "\$PW"
  printf '%s\n' 'SMTP_FROM=$ADDR'
} > "\$NEW"
# Ghi đè nội dung thay vì mv để giữ quyền và chủ sở hữu của .env.
cat "\$NEW" > .env
unset PW
wait_healthy() {
  local s=unknown
  for _ in \$(seq 1 40); do
    s=\$(docker inspect -f '{{.State.Health.Status}}' "\$(\$DC ps -q api </dev/null)" 2>/dev/null || echo unknown)
    [ "\$s" = healthy ] && return 0; sleep 3
  done
  echo "api=\$s"; return 1
}
restore() {
  echo "\$1: trả .env cũ (.env.bak-smtp-\$TS) và tạo lại API."
  cat ".env.bak-smtp-\$TS" > .env
  \$DC up -d --no-build --no-deps api </dev/null 2>&1 | tail -3 || true
  if wait_healthy; then echo "API đã chạy lại với .env cũ."; else echo "API vẫn chưa healthy: làm theo docs/launch/deploy-rollback-runbook.md."; fi
  exit 1
}
OUT=\$(\$DC up -d --no-build --no-deps api </dev/null 2>&1) || { printf '%s\n' "\$OUT" | tail -5; restore "Lệnh tạo lại API lỗi"; }
printf '%s\n' "\$OUT" | tail -1
wait_healthy || restore "API không healthy sau 120 giây"
echo "API healthy. Bản .env cũ: $DIR/.env.bak-smtp-\$TS"
grep -E "^(\$KEYS)=" .env | sed -E 's/^(SMTP_PASS=).*/\1***/'
EOF
)

{ printf '%s\n' "$P"; printf '%s\n' "$REMOTE"; } | $SSH_CMD 'IFS= read -r P; export P; exec bash -s'
echo "Xong. Mật khẩu chỉ được thử khi gửi: vào Quản trị > Sức khoẻ hệ thống, thẻ Báo động qua email, bấm gửi email thử và xem hộp thư $ADDR."
