#!/usr/bin/env bash
# 設定「Claude 審查」的 API 金鑰：輸入不顯示、只寫進 claude.env（600），只有 fin-terminal 容器讀得到。
#   ./scripts/claude-review-setup.sh          設定或更換金鑰
#   ./scripts/claude-review-setup.sh --off    移除金鑰（停止審查，紀錄保留）
set -euo pipefail
F="$HOME/.config/fin-terminal/claude.env"
[[ -d ${F%/*} ]] || { echo "✗ 還沒安裝：先跑 ./install.sh terminal" >&2; exit 1; }
umask 077
[[ -f $F ]] || printf 'FT_CLAUDE_API_KEY=\n' >"$F"
save() {  # $1 = key（空的＝移除）；其他設定保留
  local t; t=$(mktemp "$F.XXXX")
  { grep -v '^FT_CLAUDE_API_KEY=' "$F" || true; printf 'FT_CLAUDE_API_KEY=%s\n' "$1"; } >"$t"
  mv "$t" "$F"; chmod 600 "$F"
}
if [[ ${1:-} == --off ]]; then
  save ""; systemctl --user restart fin-terminal.service; echo "✓ 已移除金鑰，Claude 審查停止"; exit 0
fi
cat <<'T'
開啟後，會自動送到 Anthropic 的內容：
  - TradingAgents、投資大師、FinGPT 的分析報告（只有已存進 Obsidian 的）
  - 那次分析用到的市場資料（新聞、籌碼、營收、總經）
不會送：持股、定期定額、淨值、交易日誌、帳號資料。
金鑰在 https://console.anthropic.com → API Keys 建立。建議另外建一把，並設定每月花費上限。
T
KEY=""
H="$HOME/.hermes/.env"
if [[ -r $H ]]; then
  for k in FOOD_REVIEW_API_KEY ANTHROPIC_API_KEY; do
    v=$(sed -n "s/^$k=//p" "$H" | tail -1 | tr -d "\"' \r")
    if [[ $v == sk-ant-* ]]; then
      read -rp "在 Hermes 設定找到 $k，直接沿用？ [y/N] " a
      [[ $a == [yY]* ]] && KEY=$v
      break
    fi
  done
fi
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
save "$KEY"; unset KEY
systemctl --user restart fin-terminal.service
echo "✓ 完成。約 4 分鐘後開始審查最近 7 天的分析；進度在終端的「分析紀錄」頁。"
