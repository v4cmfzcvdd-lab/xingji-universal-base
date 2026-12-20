#!/usr/bin/env bash
# 星集优选 · 进程外看门狗
# 由 systemd timer（或 cron）周期调用，独立于 Node 进程：
#   - 健康检查失败达到阈值后：向 ALERT_WEBHOOK 发送告警，并可选执行 RESTART_CMD 尝试恢复。
#   - 服务恢复后发送恢复通知。
# 配置示例（/etc/default/xingji-watchdog）：
#   HEALTH_URL=http://127.0.0.1:8787/api/health
#   FAIL_THRESHOLD=3
#   RESTART_CMD="systemctl restart xingji-mall"
#   ALERT_WEBHOOK=https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxxx
# 注意：该脚本不读取应用 .env；告警通道请单独配置，避免应用配置错误时无法通知。
set -u

HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:8787/api/health}"
FAIL_THRESHOLD="${FAIL_THRESHOLD:-3}"
STATE_FILE="${STATE_FILE:-/tmp/xingji-watchdog.failcount}"
RESTART_CMD="${RESTART_CMD:-}"
ALERT_WEBHOOK="${ALERT_WEBHOOK:-}"
ALERT_TOKEN="${ALERT_TOKEN:-}"
TAG="${WATCHDOG_TAG:-$(hostname 2>/dev/null || echo server)}"
TIMEOUT="${HEALTH_TIMEOUT:-6}"

log() {
  if command -v logger >/dev/null 2>&1; then logger -t xingji-watchdog -- "$1" 2>/dev/null || true; fi
  echo "[xingji-watchdog] $(date '+%Y-%m-%d %H:%M:%S') $1"
}

send_alert() {
  local message="$1"
  if [ -z "$ALERT_WEBHOOK" ]; then
    log "alert (webhook not configured): $message"
    return 0
  fi
  local payload
  payload=$(printf '{"msgtype":"markdown","markdown":{"content":"%s"},"title":"星集优选外部看门狗","content":"%s","kind":"external_watchdog","source":"xingji-watchdog","sentAt":"%s"}' \
    "$message" "$message" "$(date -u '+%Y-%m-%dT%H:%M:%SZ')")
  if [ -n "$ALERT_TOKEN" ]; then
    curl -fsS -m 10 -X POST -H 'Content-Type: application/json' -H "Authorization: Bearer ${ALERT_TOKEN}" -d "$payload" "$ALERT_WEBHOOK" >/dev/null 2>&1 \
      && log "alert sent" || log "alert webhook failed"
  else
    curl -fsS -m 10 -X POST -H 'Content-Type: application/json' -d "$payload" "$ALERT_WEBHOOK" >/dev/null 2>&1 \
      && log "alert sent" || log "alert webhook failed"
  fi
}

count=0
if [ -f "$STATE_FILE" ]; then
  count=$(cat "$STATE_FILE" 2>/dev/null || echo 0)
  case "$count" in ''|*[!0-9]*) count=0 ;; esac
fi

body=$(curl -fsS -m "$TIMEOUT" "$HEALTH_URL" 2>/dev/null || true)
if printf '%s' "$body" | grep -q '"status":"ok"'; then
  if [ "$count" -ge "$FAIL_THRESHOLD" ]; then
    log "service recovered after $count failed checks"
    send_alert "【星集优选 · 服务恢复】${TAG} 的健康检查已恢复正常，商城服务重新可用。"
  fi
  printf '0\n' > "$STATE_FILE"
  exit 0
fi

count=$((count + 1))
printf '%s\n' "$count" > "$STATE_FILE"
log "health check failed ($count/$FAIL_THRESHOLD) — $HEALTH_URL"

if [ "$count" -ge "$FAIL_THRESHOLD" ]; then
  send_alert "【星集优选 · 服务不可用告警】${TAG} 连续 ${FAIL_THRESHOLD} 次健康检查失败（${HEALTH_URL}）。系统将$( [ -n "$RESTART_CMD" ] && echo '尝试自动重启服务' || echo '等待人工处理，请尽快检查服务器' )。"
  if [ -n "$RESTART_CMD" ]; then
    log "attempting recovery: $RESTART_CMD"
    if bash -c "$RESTART_CMD" >/dev/null 2>&1; then
      log "recovery command exit=0"
    else
      log "recovery command FAILED"
      send_alert "【星集优选 · 自动恢复失败】${TAG} 的健康检查仍不可用，自动重启命令执行失败。请立即登录服务器排查（磁盘、内存、进程与数据库）。"
    fi
  fi
  # 重置计数，避免每个周期重复告警/重复重启；下一次持续故障会重新累计。
  printf '0\n' > "$STATE_FILE"
fi
exit 0
