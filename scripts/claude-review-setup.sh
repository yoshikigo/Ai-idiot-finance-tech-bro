#!/usr/bin/env bash
# 設定「Claude 審查」的 API 金鑰：輸入不顯示、只寫進 claude.env（600），只有 fin-terminal 容器讀得到。
#   ./scripts/claude-review-setup.sh          設定或更換金鑰
#   ./scripts/claude-review-setup.sh --langfuse   只設定 Langfuse（記錄每次呼叫的 token 和費用）
#   ./scripts/claude-review-setup.sh --off    移除金鑰（停止審查，紀錄保留）
set -euo pipefail
F="$HOME/.config/fin-terminal/claude.env"
[[ -d ${F%/*} ]] || { echo "✗ 還沒安裝：先跑 ./install.sh terminal" >&2; exit 1; }
umask 077
[[ -f $F ]] || printf 'FT_CLAUDE_API_KEY=\n' >"$F"
save() {  # $1 = 名稱、$2 = 值（空的＝移除）；其他設定保留
  local t; t=$(mktemp "$F.XXXX")
  { grep -v "^$1=" "$F" || true; printf '%s=%s\n' "$1" "$2"; } >"$t"
  mv "$t" "$F"; chmod 600 "$F"
}
H="$HOME/.hermes/.env"
hermes() {  # 讀 Hermes 設定的一個值；檔案屬於容器的 uid 時改用 podman unshare
  { cat "$H" 2>/dev/null || podman unshare cat "$H" 2>/dev/null || true; } | sed -n "s/^$1=//p" | tail -1 | tr -d "\"' \r"
}
langfuse_setup() {
  local pf="$HOME/.local/state/llm-traces/langfuse-port" host pk sk a code
  host=$(hermes FOOD_LANGFUSE_HOST)
  [[ -z $host && -r $pf ]] && host="http://127.0.0.1:$(tr -dc 0-9 <"$pf")"
  if [[ -z $host ]]; then read -rp "Langfuse 網址（例 http://127.0.0.1:3000，Enter 跳過）： " host; fi
  [[ -n $host ]] || { echo "  跳過 Langfuse"; return 0; }
  pk=$(hermes FOOD_LANGFUSE_PUBLIC_KEY); sk=$(hermes FOOD_LANGFUSE_SECRET_KEY)
  if [[ -n $pk && -n $sk ]]; then
    read -rp "沿用 food-photo 的 Langfuse key（同一個 claude project）？ [Y/n] " a
    [[ $a == [nN]* ]] && pk="" sk=""
  else pk="" sk=""; fi
  if [[ -z $pk ]]; then
    echo "Langfuse（$host）→ claude project → Settings → API Keys"
    read -rp "public key（pk-lf-…，Enter 跳過）： " pk
    [[ -n $pk ]] || { echo "  跳過 Langfuse"; return 0; }
    read -rsp "secret key（sk-lf-…，不會顯示）： " sk; echo
  fi
  [[ $pk == pk-lf-* && $sk == sk-lf-* ]] || { echo "✗ key 應該是 pk-lf- 和 sk-lf- 開頭，沒有變更" >&2; return 1; }
  code=$(printf 'user = "%s:%s"\n' "$pk" "$sk" | curl -sS -m 10 -o /dev/null -w '%{http_code}' -K - "$host/api/public/projects" || true)
  case $code in
    200) echo "✓ Langfuse 可用" ;;
    401|403) echo "✗ Langfuse key 不對（$code），沒有變更" >&2; return 1 ;;
    *) echo "! 現在連不到 Langfuse（$code），先存起來" ;;
  esac
  save FT_LANGFUSE_HOST "$host"; save FT_LANGFUSE_PUBLIC_KEY "$pk"; save FT_LANGFUSE_SECRET_KEY "$sk"
}
if [[ ${1:-} == --langfuse ]]; then
  langfuse_setup && systemctl --user restart fin-terminal.service && echo "✓ 完成"; exit
fi
if [[ ${1:-} == --off ]]; then
  save FT_CLAUDE_API_KEY ""; systemctl --user restart fin-terminal.service; echo "✓ 已移除金鑰，Claude 審查停止"; exit 0
fi
cat <<'T'
開啟後，會自動送到 Anthropic 的內容：
  - TradingAgents、投資大師、FinGPT 的分析報告（只有已存進 Obsidian 的）
  - 那次分析用到的市場資料（新聞、籌碼、營收、總經）
不會送：持股、定期定額、淨值、交易日誌、帳號資料。
金鑰在 https://console.anthropic.com → API Keys 建立。建議另外建一把，並設定每月花費上限。
T
KEY=""
for k in FOOD_REVIEW_API_KEY ANTHROPIC_API_KEY; do
  v=$(hermes "$k")
  if [[ $v == sk-ant-* ]]; then
    read -rp "在 Hermes 設定找到 $k，直接沿用？ [y/N] " a
    [[ $a == [yY]* ]] && KEY=$v
    break
  fi
done
if [[ -z $KEY ]]; then read -rsp "貼上 API 金鑰（不會顯示）： " KEY; echo; fi
KEY=$(tr -d ' \r\n' <<<"$KEY")
[[ $KEY == sk-ant-* ]] || { echo "✗ 金鑰應該是 sk-ant- 開頭，沒有變更" >&2; exit 1; }
M=$(sed -n 's/^FT_CLAUDE_MODEL=//p' "$F" | tail -1); M=${M:-claude-sonnet-5-6}
# 金鑰走 stdin，不會出現在 ps 裡；查模型資訊不用錢
code=$(printf 'header = "x-api-key: %s"\n' "$KEY" | curl -sS -m 20 -o /dev/null -w '%{http_code}' -K - -H 'anthropic-version: 2023-06-01' "https://api.anthropic.com/v1/models/$M" || true)
case $code in
  200) echo "✓ 金鑰可用，模型 $M" ;;
  401|403) echo "✗ 金鑰無效或沒有權限（$code），沒有變更" >&2; exit 1 ;;
  404) echo "✗ 這把金鑰看不到模型 $M，沒有變更" >&2; exit 1 ;;
  *) echo "! 現在無法確認金鑰（$code），先存起來" ;;
esac
save FT_CLAUDE_API_KEY "$KEY"; unset KEY
langfuse_setup || echo "  （之後可以再跑 --langfuse）"
systemctl --user restart fin-terminal.service
echo "✓ 完成。約 4 分鐘後開始審查最近 7 天的分析；進度在終端的「AI 預測追蹤」頁。"
