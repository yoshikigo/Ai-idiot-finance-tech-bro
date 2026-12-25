#!/usr/bin/env bash
# 手機提醒：在 Hermes 建一個每天執行一次的排程，有事才傳到 LINE／Signal。
#   ./scripts/install-hermes-alerts.sh              自動沿用 Hermes 現有排程的 LINE 對象，每天 19:10（台北）
#   AT=20:30 ./scripts/install-hermes-alerts.sh     換時間
#   DELIVER=signal ./scripts/install-hermes-alerts.sh   指定送達（line:Uxxxx、signal、line,signal…）
#   ./scripts/install-hermes-alerts.sh --off        移除
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."
HERMES_HOME="${HERMES_HOME:-$HOME/.hermes}"
C="${HERMES_CONTAINER:-hermes}"
OWNER="${HERMES_UID:-9999}"
NAME=ft-alerts
ok()  { printf '\e[32m✓\e[0m %s\n' "$*"; }
die() { printf '\e[31m✗\e[0m %s\n' "$*" >&2; exit 1; }
hc()  { podman exec "$C" hermes cron "$@"; }

podman container exists "$C" || die "找不到容器 $C"
jobs_py='import json,sys
try: d=json.load(sys.stdin)
except ValueError: sys.exit()
js=d.get("jobs",d) if isinstance(d,dict) else d
js=list(js.values()) if isinstance(js,dict) else js
js=[j for j in js if isinstance(j,dict)]
if sys.argv[1]=="ids": print("\n".join(str(j.get("id") or "") for j in js if j.get("name")==sys.argv[2]))
else:
    t=[p.strip() for j in js for p in str(j.get("deliver") or "").split(",") if p.strip().startswith("line:")]
    print(max(set(t),key=t.count) if t else "")'
jobs() { podman unshare cat "$HERMES_HOME/cron/jobs.json" 2>/dev/null | python3 -c "$jobs_py" "$@"; }
remove() { local id; while read -r id; do if [[ -n $id ]]; then hc remove "$id" >/dev/null; fi; done < <(jobs ids "$NAME" || true); hc remove "$NAME" >/dev/null 2>&1 || true; }

if [[ ${1:-} == --off ]]; then
  remove; podman unshare rm -f "$HERMES_HOME/scripts/$NAME.py"; ok "已移除手機提醒"; exit 0
fi

AT="${AT:-19:10}"
[[ $AT =~ ^([01]?[0-9]|2[0-3]):([0-5][0-9])$ ]] || die "AT 要像 19:10"
DELIVER="${DELIVER:-$(jobs line || true)}"
[[ -n $DELIVER ]] || die "找不到現有的 LINE 對象。請指定：DELIVER=line:Uxxxx 或 DELIVER=signal（用 podman exec $C hermes cron list 看現有排程）"

curl -fsS -m 5 http://127.0.0.1:8130/healthz >/dev/null || die "FT 終端沒有回應，先跑 ./install.sh terminal"
code=$(curl -s -m 60 -o /dev/null -w '%{http_code}' http://127.0.0.1:8130/api/alerts || true)
[[ $code == 200 ]] || die "FT 終端還是舊版（$code），先跑 ./install.sh terminal"

podman unshare sh -c "mkdir -p '$HERMES_HOME/scripts' && cp hermes/scripts/$NAME.py '$HERMES_HOME/scripts/$NAME.py' && chown $OWNER:$OWNER '$HERMES_HOME/scripts/$NAME.py' && chmod 0755 '$HERMES_HOME/scripts/$NAME.py'"
podman exec "$C" python3 -c 'import urllib.request as u; u.urlopen("http://127.0.0.1:8130/healthz", timeout=5)' || die "Hermes 容器連不到 127.0.0.1:8130（需要 Network=host）"
ok "腳本已放進 Hermes，容器連得到 FT 終端"

# Hermes 容器的時區可能不是台北，換算成它的時間
z=$(podman exec "$C" date +%z); off=$(( 10#${z:1:2} * 60 + 10#${z:3:2} )); [[ ${z:0:1} == - ]] && off=$(( -off ))
m=$(( (10#${AT%:*} * 60 + 10#${AT#*:} - 480 + off + 2880) % 1440 ))
remove
hc create "$(( m % 60 )) $(( m / 60 )) * * *" --no-agent --script "$NAME.py" --deliver "$DELIVER" --name "$NAME" >/dev/null
ok "已排程：每天台北時間 $AT（Hermes 容器時間 $(printf '%02d:%02d' $(( m / 60 )) $(( m % 60 )))），送到 ${DELIVER%%:*}"
echo
echo "現在就試一次（會收到一則「提醒接好了」）："
echo "  podman exec $C hermes cron run $NAME"
echo "如果它說找不到名稱，用 podman exec $C hermes cron list 查 id 再執行。"
