#!/usr/bin/env bash
# 在已有 VLESS + Reality 配置上追加 Hysteria2 入站（UDP 8443）。
# 运行：sudo bash add-hysteria2.sh
# 幂等：重复执行不会重复添加入站，也不会覆盖已生成的密码与证书。
set -euo pipefail

CONFIG=/etc/sing-box/config.json
CERT=/etc/sing-box/hy2.crt
KEY=/etc/sing-box/hy2.key
PASS_FILE=/etc/sing-box/hy2.password
PORT="${HY2_PORT:-8443}"
SERVER_NAME="${HY2_SERVER_NAME:-gw.loong.me.uk}"

if [ "$(id -u)" -ne 0 ]; then
  echo "请用 sudo 运行" >&2
  exit 1
fi

cp -n "$CONFIG" "${CONFIG}.bak-hy2" 2>/dev/null || true

if [ ! -f "$PASS_FILE" ]; then
  openssl rand -hex 16 > "$PASS_FILE"
  chmod 0600 "$PASS_FILE"
fi
PASSWORD=$(cat "$PASS_FILE")

if [ ! -f "$CERT" ] || [ ! -f "$KEY" ]; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
    -keyout "$KEY" -out "$CERT" \
    -subj "/CN=${SERVER_NAME}" >/dev/null 2>&1
fi
chown root:singbox "$CERT" "$KEY"
chmod 0640 "$KEY"
chmod 0644 "$CERT"

python3 - "$CONFIG" "$PORT" "$CERT" "$KEY" "$PASSWORD" <<'PY'
import json, sys

config_path, port, cert, key, password = sys.argv[1:6]
with open(config_path) as fh:
    cfg = json.load(fh)

inbounds = cfg.setdefault("inbounds", [])
inbounds[:] = [i for i in inbounds if i.get("tag") != "hy2-in"]
inbounds.append({
    "type": "hysteria2",
    "tag": "hy2-in",
    "listen": "::",
    "listen_port": int(port),
    "users": [{"password": password}],
    "tls": {
        "enabled": True,
        "certificate_path": cert,
        "key_path": key,
    },
})

with open(config_path, "w") as fh:
    json.dump(cfg, fh, indent=2, ensure_ascii=False)
    fh.write("\n")
PY

sed -i 's/^MemoryMax=.*/MemoryMax=256M/' /etc/systemd/system/sing-box.service

sing-box check -c "$CONFIG"
systemctl daemon-reload
systemctl restart sing-box
sleep 2
systemctl is-active sing-box
ss -lunp | grep ":${PORT}" || true

cat <<EOF
=== HYSTERIA2 CLIENT PARAMS ===
SERVER=gw.loong.me.uk
PORT=${PORT}
PASSWORD=${PASSWORD}
SERVER_NAME=${SERVER_NAME}
EOF
