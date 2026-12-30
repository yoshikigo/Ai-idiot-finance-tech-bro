# finance-terminal


繁體中文的個人金融終端機：台股、ETF、基金、美股、總經、匯率、重大事件一個畫面看完，右側 AI 側欄整合 TradingAgents、ai-hedge-fund、Qlib、FinRL、FinGPT、TimesFM、Kronos、Laya 等開源專案，**所有 LLM 都跑在你自己的 Ollama**。同一套資料也能從 LINE／Signal（Hermes）和 Open WebUI 查詢。整套用 rootless Podman＋Quadlet 部署在一台 Linux 主機上。

![終端機畫面](docs/screenshots/00-clean.png)

> AI 輸出僅供研究，不構成投資建議。
> 本頁截圖用內建的**示範資料模式**（`FT_FAKE_DATA=1`）產生，畫面上的數字不是真實行情。

## AI 流程（AI workflow）

```mermaid
flowchart TD
    Q["Question or stock symbol<br/>web, LINE, Signal, Open WebUI"]:::person --> CTX["Code gathers context<br/>only data published by the analysis date"]:::code
    CTX --> AG["LLM agents on local Ollama<br/>TradingAgents · ai-hedge-fund · FinGPT"]:::local
    CTX --> ML["Forecast and ML models<br/>TimesFM · Kronos · Qlib · FinRL · Laya"]:::local
    AG --> REP["Report"]:::code
    ML --> REP
    REP --> LED["Later checked against<br/>real prices"]:::code
    REP -. "optional, off by default" .-> CR["Claude scores the report<br/>on 6 criteria"]:::claude
    CR --> SK["Claude distills<br/>a writing skill"]:::claude
    SK --> BT{"Blind test on 3 held-out reports:<br/>better with the skill?"}:::claude
    BT -- "yes" --> AG
    BT -- "no" --> X["Not applied"]:::code

    classDef local fill:#d9f2e3,stroke:#1a7f4b,color:#0b2e1c
    classDef claude fill:#fde3d3,stroke:#c4562a,color:#4a1d0a
    classDef person fill:#dbe9ff,stroke:#2f6fdb,color:#0c2450
    classDef code fill:#eceff3,stroke:#6b7685,color:#1c232c
```

綠色＝本機模型・橘色＝Claude・藍色＝人・灰色＝程式或資料。所有 LLM 預設都在本機跑；Claude 審查要自己設定金鑰才會啟用，不會送出持股資料。

**目錄**：[介面](#介面) · [功能導覽](#功能導覽) · [使用方式](#使用方式) · [資料來源](#資料來源) · [部署](#部署) · [開發](#開發與測試) · [變更紀錄](CHANGELOG.md)

---

## 介面

左邊導覽、中間一頁只做一件事、右邊 AI 助理（參考 [Blave Agent](https://github.com/Blave-TW/blave-agent) 的排法）。

| 區塊 | 說明 |
|---|---|
| **頂端交易時段軸** | 台北時間、台股與美股現在交易中或幾點開盤（含美國夏令時間），一條 24 小時的軸標出兩個市場的時段與現在的位置；登入後右邊顯示你定期定額的下一次扣款日。 |
| **左側導覽** | 帳號在最上面；搜尋框（打中文名稱、代號或指令都可以），以及分組的頁面：市場、總經、事件、我的、研究、AI 引擎。最下面是自選股與即時漲跌，點一下就開那檔。 |
| **中間頁面** | 一次一頁。個股預設開「總覽」：報酬／風險／交易三欄數字、近一年走勢、各 AI 最近的結論、新聞；上方分頁切走勢、盤中、概況、新聞、財報、判斷、工具箱。左上 ‹ 回上一頁。 |
| **右側 AI 助理** | 寬度不到 1600 時預設收起（按右上「AI」或 Ctrl+B 打開），每次打開都從對話開始。對話會帶入目前頁面的標的。「多代理人分析」「K 線預測」「趨勢預測」「Laya 判斷」一鍵用預設參數送出，工作以卡片出現在對話裡，顯示進度與結論，點卡片看完整報告。右上選單可切到各引擎的完整表單、定期定額、設定。Ctrl+B 開關。 |

外觀是 iOS 風格：系統色、圓角分組卡片、毛玻璃側欄與頂列、分段控制、膠囊按鈕與對話泡泡。右上角的「自動／淺色／深色」按鈕切換外觀，選擇存在這台瀏覽器。右邊 AI 欄上方是可以左右滑動的分頁列：對話、各 AI 引擎、定期定額、設定。文字對比都在 4.5:1 以上、最小字 11 px、鍵盤操作有焦點框，「減少動態效果」也會生效。

![淺色外觀](docs/screenshots/22-light.png)

手機上左側導覽收成 ☰ 選單，AI 助理按右上「AI」打開：

<img src="docs/screenshots/00-clean-mobile.png" width="300" alt="手機版">

- 台股慣用**紅漲綠跌**、成交量以**張**計（⚙ 設定可改國際綠漲紅跌）。
- **鍵盤操作**：整個終端機都可以不用滑鼠。
  - 方向鍵選、`Tab` 換區（左邊選單、分頁、內容、AI）、`Enter` 打開、`Backspace` 回上一頁、`Esc` 關掉選單。
  - `;` 在每個能點的地方標上字母，打字母就等於點它。
  - `/` 或直接打字就是搜尋：`Tab` 補完、`↑` 叫出以前打過的指令。`[` `]` 換分頁，`,` `.` 換走勢圖的期間，`?` 看全部按鍵。

  ![鍵盤操作](docs/screenshots/62-keyboard.png)
- 網頁和資料傳出前會先壓縮（第一次開啟約 0.4 MB）。

---

## 功能導覽

### 今天：一頁看完

![今天](docs/screenshots/48-home.png)

`今天`（首頁）：每天要看的放在同一頁。最上面用固定規則挑出「今天要注意」的事，下面依序是你的風險（要登入）、大盤與市場天氣、接下來的除息／財報／大事、自選清單漲跌、提醒、策略追蹤和新聞摘要。
- 每天第一次打開會先到這頁，之後照常回到上次看的地方。一格抓不到，不影響其他格。
- 持股只在本機計算，不經過這頁的資料接口，也不給 AI；可以按「隱藏金額」。

### 走勢圖：K 線＋重大事件＋預測

![走勢圖與事件標記](docs/screenshots/02-chart-events.png)

![技術指標與畫線](docs/screenshots/21-kline-tools.png)

- 指令：`台積電`、`2330 走勢`、`^TWII`、`NVDA`；`2330 盤中` 看分時。
- 走勢主圖用 [KLineChart](https://github.com/klinecharts/KLineChart)（Apache 2.0）：
  - **指標 ▾**：疊在 K 線上的均線（預設 20／60 日）、指數均線、布林通道、SAR、BBI；副圖成交量、MACD、KD、RSI、乖離率、OBV、CCI、DMI、威廉 %R 等，勾選後所有標的都套用。
  - **畫線工具**：趨勢線、射線、水平線、垂直線、平行通道、費波納契、📏 量測（漲跌幅、價差、K 棒數）、文字註記、自由畫筆；每檔各自記住（存在這台瀏覽器），右鍵刪一條、🗑 全刪；📷 下載 PNG。
  - **成交均價 VWAP**：盤中圖每個交易日重新算，日線以上用最近 20 根；**⚓ 錨定均價**：點一天，畫出從那天起所有成交的平均價。
  - 其他小圖（淨值、匯率、定期定額、總經）仍用 TradingView Lightweight Charts。
- **EMA 選項與現象說明**：「指標 ▾」裡直接點選 2～5 條 EMA（5／10／12／20／26／50／60／120／200，或經典、短線、月季年三組）。圖下方說明排列、方向、乖離、交叉、糾結，和以前同樣排列後 20 個交易日的表現。只看 1 年的圖，EMA200 也用更早的歷史接續計算。
- **K 值說明**（走勢圖下方，在「分析 ▾」開關）：把 KD 的 K 值分成低檔、偏低、中間、偏高、高檔五區，標出現在的位置；列出以前在各區之後 20 個交易日的表現，並實測「等 K 值低於 40（或 20）再買」和「當天就買」差多少。

  ![K 值說明](docs/screenshots/26-kd.png)
- **走勢頁的排法**：上面一列是「指標」「分析」「畫線」，打開中的分析變成小標籤，按 ✕ 就關掉；畫線工具在左邊，期間在圖下面。
- **美債比較**（`美債`）：5、10、20、30 年期殖利率放在一起看，包括走勢、和一個月前／一年前比的殖利率曲線、拉桿看利率變動時各年期債券價格差多少、對應的美國 ETF 實際表現。資料來自 FRED。

  ![美債比較](docs/screenshots/63-treasuries.png)
- **分段分價量**（`分段 2330`，或「分析 ▾」）：自動把走勢切成一段漲、一段跌，標出每段成交最多的價位，並檢查以前回到那裡後，表現和平常有沒有差。畫線工具「框一段分價量」可以自己選起點和終點。轉折要等確認後才算，不偷看後來的走勢；日線的分價量是估計值。

  「測時機」裡有兩種用法可以實測：「突破大量價位」和「順勢回到大量價位」（各段最大量價位越墊越高，等股價回到那裡才買）。

  ![分段分價量](docs/screenshots/61-segvol.png)
- **標出 KD 交叉**（`KD 2330`，或「指標 ▾」勾「KD（標出交叉）」）：走勢圖下方畫出 K（黃）、D（藍）兩條線和 20／80 參考線，自動標出黃金交叉和死亡交叉；D 在 20 以下的黃金交叉、80 以上的死亡交叉會加光圈。說明卡會實測「黃金交叉買、死亡交叉賣」扣掉成本後，和一直抱著比起來如何。

  ![KD 交叉](docs/screenshots/60-kdcross.png)
- **Beta 估計**（總覽頁，或走勢頁按「Beta」）：這檔跟著大盤動多少。八種算法移植自 [pybeta](https://github.com/oronimbus/pybeta)（MIT），主要看 Welch 近期加重；另有和大盤的關聯度、漲市／跌市差別、和一年前比、大盤大跌日表現、滾動走勢，以及用過去資料檢查每種算法估得準不準。台股比加權指數、美股比 S&P 500。
- 這幾張卡都有「請 AI 用白話解釋」，由本機 Ollama 寫。

  ![EMA 現象](docs/screenshots/25-ema.png)
- **五指標判讀**（總覽頁與走勢圖下方；走勢頁按「五指標」開關）：RSI、EMA、MACD、VWAP、布林通道各說什麼，附「這是什麼」「容易誤會」的新手說明，互相矛盾時直接標出來。
  - 判讀用固定規則計算，不靠 AI。下面的回測列出同一檔過去出現同樣狀況後 20 個交易日的漲跌，和平常的日子比，並用循環平移檢定看差距是不是碰巧。
  - 「請 AI 用白話解釋」由本機 Ollama 寫新手註解；數字不在資料裡、或寫了買賣建議的段落會自動丟掉。不構成投資建議。

  ![五指標判讀](docs/screenshots/23-five.png)
- 1 月～10 年區間；**📌 大事**：指數大波動、Fed 決策、台灣央行、美國 CPI／非農／PCE、中美談判、軍演、歷史大事（滑過看說明，點一下跳到「大事」頁）；**🌐 事件**：God's Eye View 偵測到的地震、軍機、航運異常。
- **🔮 預測**：TimesFM 畫出未來 10–120 個交易日的中位數與 80% 區間；**🕯 Kronos**：K 線基礎模型抽樣多條未來路徑，畫出半透明的中位 K 棒與收盤 P10／P90。
- 每格的功能列：概況、新聞、財報（台股＋美股 SEC 原始申報）、⚖ 判斷（Laya）、🧰 工具箱、⛓ 供應鏈、AI▸。

### 台股 ETF 與基金

![ETF 總覽](docs/screenshots/03-etf.png)

- `ETF`：全部上市櫃 ETF 的市價、**投信預估淨值**、**折溢價**（±1% 標黃）、規模、**單位數增減**（淨申購／買回），依股票型／高股息／債券／主動式／槓反／期貨篩選排序。
- `0056 概況`：配息紀錄、殖利率、**前十大成分股**／每季全部持股。

![ETF 資料頁](docs/screenshots/04-etf-detail.png)

- `基金 安聯 台灣科技`：境內、境外、期信基金搜尋，淨值走勢與 1 週～3 年報酬。官方資料只給近期淨值，本機每天累積，境外基金另以 ISIN 補長期歷史。

### 今日焦點

![今日焦點](docs/screenshots/05-focus.png)

`焦點`：主要指數、題材（供應鏈環節）漲跌排行、供應鏈強勢／弱勢股、三大法人買賣超、今日新聞（自動標上相關題材）、登入者的持股今日損益；「🤖 AI 今日重點」由本機 Ollama 撰寫（不會讀任何人的持股）。

### 供應鏈地圖

![供應鏈地圖](docs/screenshots/06-supply-chain.png)

`供應鏈`、`供應鏈 CoWoS`、`供應鏈 奇鋐`：AI 資料中心、半導體製造、記憶體、高速網路、電力與散熱 5 張圖、25 個環節、約 120 家公司，色塊是成分股今日平均漲跌。點環節看上下游、公司在這個環節做什麼、即時價格；「🇺🇸 美國對照」比較同類美股。

### 重大事件

![重大事件](docs/screenshots/07-events.png)

`大事`：依月份排列的市場時間線，上方「即將到來」列出接下來的日程。

| 類型 | 內容 |
|---|---|
| 指數大波動 | 加權、S&P 500、Nasdaq、費半的不尋常漲跌（相對近 60 日波動），美股與隔天台股反應合併成一件；自動抓當時新聞、本機 AI 命名與摘要 |
| 歷史大事 | 2020 年起 38 件（疫情股災、俄烏戰爭、SVB、DeepSeek、對等關稅、717 股災…） |
| Fed 決策 | 實際升降息（由 FRED 目標區間比對）；展開看**聲明稿逐句差異**、SEP 經濟預測、會議紀要與 AI 解讀 |
| 台灣央行、美國數據 | 理監事會日期；CPI、非農、PCE 公布日，公布後附實際數字 |
| 中美談判、軍演 | 關稅休戰與到期日、川習會、經貿會談；美軍與盟國聯合軍演（利劍、RIMPAC…） |
| 自訂、世界事件 | 自己新增的事件（可標未來日期）；God's Eye View 偵測的地震、氣旋等 |

每件都可編輯、隱藏、重抓新聞；你改過的標題與摘要永遠優先。

### 產業分布（美股、台股）

![美股產業分布](docs/screenshots/15-sectors-us.png)

`產業`、`產業 美股`、`產業 台股`（或在「美股科技」「台股焦點」頁按「🥧 產業分布 ▸」）：各產業**市值占比圓餅圖**＋今日市值加權漲跌；點產業看成分股（價格、漲跌、市值、產業內占比、市場占比），單擊成分股在下一格看圖。
- 美股：Nasdaq 股票篩選器的全部上市股票，依科技、金融、醫療保健、非必需消費、通訊服務、工業／製造、必需消費、能源、原物料、公用事業、房地產分類，另把**運輸航運**（海運、貨運、鐵路、航空）和**農業**（農作物、農用化學、肉品、農機）獨立出來；同一家公司的多種股份（GOOG／GOOGL）只算一次。篩選器抓不到時改用內建約 130 檔代表性大型股估算，畫面會註明。
- 台股：上市＋上櫃普通股，證交所產業別（半導體、金融保險、航運、塑膠、鋼鐵、食品…），市值＝每日收盤價 × 發行股數。

![台股產業分布](docs/screenshots/16-sectors-tw.png)

### 經濟溫度（美國、台灣）

![台灣經濟溫度](docs/screenshots/35-econtemp.png)

美國總經、台灣總經頁最上面的卡片，給新手一眼看懂現在的經濟：
- 綜合分數用官方的，不自己發明：美國是[芝加哥聯準銀行活動指數](https://www.chicagofed.org/cfnai)三個月平均（85 項數據，-0.7 衰退警戒、+0.7 通膨警戒），台灣是[景氣對策信號](https://index.ndc.gov.tw/n/zh_tw)。
- 五項白話說明：成長、通膨、就業、利率、金融壓力（美國）或資金（台灣），點開有「這是什麼」和「容易誤會」。
- 附「經濟好的時候，股市就會漲嗎」歷史檢查，只用當時已經公布的月份。

### 美國總經（FRED）

![美國總經](docs/screenshots/08-macro-us.png)

`總經`、`總經 DGS10`：Fed 淨流動性（資產負債表 − TGA − 逆回購）、利率與殖利率曲線、CPI／PCE、就業、GDP、信心、衰退機率、信用利差、VIX、美元、M2、油價；頂端是最新一次 Fed 經濟預測（SEP）中位數。點一列看長期走勢，可疊 S&P 500、標 Fed 升降息。

### 台灣總經

![台灣總經](docs/screenshots/09-macro-tw.png)

`台經`（`台灣總經`、`景氣燈號`）：國發會**景氣對策信號**（分數與燈號）、領先／同時指標、經濟成長率、CPI 與核心 CPI、失業率、央行重貼現率、隔夜拆款利率、M1B／M2 年增率與 **M1B − M2**。燈號以顏色長條呈現，可疊加權指數。資料來自國發會、主計總處（SDMX API）、中央銀行（統計資料庫 API 與網站）；`/api/twmacro/diag` 顯示每項的來源表、序列與資料月份。

### 台幣匯率

![台幣匯率](docs/screenshots/10-twfx.png)

`台幣`、`匯率 日圓`：新台幣對 32 種貨幣（1 外幣＝台幣、日／月／年變動、台銀牌告、近一年走勢），換算器（中價＋台銀牌告價）。走勢圖標出**異常波動日**與 Fed／央行／中美事件，🔮 預測 1–6 個月區間。

### 時光機

![時光機](docs/screenshots/27-time.png)

個股、ETF、指數、加密貨幣的「⏪ 時光機」分頁：回到過去某一天（自己選或隨機），只看得到那天以前的走勢、五指標、新聞和大事；猜 20／60／120 個交易日後漲還是跌，再看走勢一根一根播出來。
- 未來的走勢由伺服器扣住，按下答案才送到瀏覽器；價格是當時的實際價格；標題列的現價和你畫過的線會先藏起來。
- 揭曉後比較四種做法：抱著不動、固定停損、移動停損、跌破 20 日線就賣。除了「這次」，也列出把過去每一天都當作買進日的平均和運氣最差時的結果。
- 成績和「每次都猜漲」一起列，記在這個瀏覽器。

### 法人買賣輪動

![法人買賣輪動](docs/screenshots/40-flow.png)

`法人輪動`（或台股產業分布頁的「法人買賣」）：外資、投信、自營商最近在買哪些產業。橫軸是近 5 天買賣超占該產業成交金額的比例，縱軸是和近 20 天比，分成買更多、買變少、賣更多、賣變少。
- 除以成交金額，大小產業才能公平比較；表格另列金額、外資與投信各自多少、連續幾天。點產業看是哪幾檔。
- 重播近 30 個交易日，或拉時間軸看某一天。
- 歷史檢查：以前在每一區的產業，之後 20 天有沒有比其他產業好（資料傍晚公布，所以從隔天算起）。
- **今日三句話**在「今日焦點」最上面：連續買賣最久、和平常差最多、買最多和賣最多的產業。數字由程式算，本機 AI 只負責解釋。

資料是研究資料庫裡證交所與櫃買中心的官方檔，不需要另外的帳號。看圖方式參考 tide-tw.app 等公開工具，沒有使用它們的資料或程式。

### 歷史規律

![歷史規律](docs/screenshots/39-pattern.png)

個股、ETF、指數、加密貨幣的「📅 歷史規律」分頁（`歷史規律 0050`、`五窮六絕 0050`），兩張卡都附本機 AI 白話註解：
- **重要日子之後**：Fed 例行會議、美國 CPI、非農（2016 年起，日期取自 Fed 與 BLS 官網）、台指期結算、單日大跌之後，當天、隔天、5 天、20 天的平均漲跌，和平常比。美國的消息在亞洲收盤後才出來，所以台股的「當天」是下一個交易日。
- **月份規律**：最多 20 年，每個月的平均、上漲年數，以及「五窮六絕」每年空手的結果。
- 兩張都檢查是不是碰巧：事件用整組日期平移（低於 1% 才算有差），月份用每年打亂 12 個月（已把「總會有一個月最好」算進去）。看不出差別就直說。

點子參考高盛開源的 [gs-quant](https://github.com/goldmansachs/gs-quant)（Apache-2.0）的事件研究與季節分析，沒有使用它的程式或資料。

### ETF 比較

![ETF 比較](docs/screenshots/33-etfcmp.png)

`ETF比較`、`ETF比較 0050 0056 VOO`：2～12 檔（ETF 或股票）從同一天開始比，可選今年以來、1／3／5 年。
- 總報酬（配息再投入）、只看股價、殖利率、最大跌幅、現在離高點多遠；圖可切換「累積報酬」和「從高點跌多少」。
- 有剛上市的就全部從它上市那天算起，並寫明是哪一檔。殖利率高但股價下跌、上市不滿一年、查不到配息、價格疑似沒調整分割，都會標出來。
- **撞籃檢查**：每兩檔有多同步（相關係數）、大盤最差的 10% 日子有沒有一起跌，並算出這幾檔合起來大約是幾籃。至少用近一年資料；跨市場用週報酬，避免時差造成的假分散。
- **胃痛指數**（Ulcer Index）：把跌多深和跌多久一起算，越低越好抱；另外列出最久多長時間沒回到前一個高點。只適合在同一張表裡互相比。

### 分價量

![分價量](docs/screenshots/45-vprofile.png)

`分價量 2330`，或走勢圖按「分價量」：成交量集中在哪些價位（最大量價位、七成成交的密集區、上下最近的大量區），橫條直接畫在 K 線右側，跟著期間按鈕換。
- 附「真的會撐住、會壓住嗎」的歷史檢查：過去每一天只用當時往前一年的資料，看之後 20 個交易日和平常有沒有差；一次比五種情況，門檻訂得比較嚴。
- 是估計值：每天的成交量平均分給當天最低到最高之間。沒有成交量的標的（匯率、部分指數）不能看。

### 開倉線與停損線

![開倉線與停損線](docs/screenshots/53-boxline.png)

`開倉 2330`、`停損 2330`，或走勢圖按「開倉停損」：把突破的價位和認錯的價位畫在 K 線上。
- 開倉線＝最近 20（或 60、120）天的最高點，收盤站上去才算突破；停損線＝同一段最低點，再低半個平常一天的震盪。
- 可以改成自己的價位、算出最多買幾股，並一鍵設定手機提醒。價位和金額只存在瀏覽器；提醒每天收盤後檢查，不會下單。
- 附「以前這樣做有用嗎」：賺錢比例、碰到停損和假突破的比例，並和隨便挑日子買比 500 次。跳空跌破時用開盤價算，不會美化結果。

### 選擇權牆

![選擇權牆](docs/screenshots/51-walls.png)

`選擇權牆 SPY`、`選擇權牆 BTC`、`選擇權牆 大盤`，或走勢圖按「選擇權牆」：45 天內到期、還沒結清的選擇權集中在哪些價位，上下最大的牆直接畫在 K 線上。
- 支援美股和美國 ETF（Yahoo Finance）、BTC／ETH（Deribit）、台股大盤（期交所 OpenAPI 的台指選擇權）。都是公開資料、不用金鑰，不是即時。
- 列出離現在多遠、比第二名多多少、以前波動差不多時 10 個交易日內走到這麼遠的比例、什麼時候到期消失。
- 每天自動存檔。大約 200 個交易日後，會檢查牆是不是真的比「同樣遠的一般價位」難突破；在那之前只會說還不能下結論。
- 只數張數，不估計造市商避險（GEX），因為公開資料看不出造市商站在哪一邊。不想自動存檔可設 `FT_WALLS=0`。

### 走勢疊圖

![走勢疊圖](docs/screenshots/46-overlay.png)

`疊圖 2330 0050 含息大盤`，或走勢圖按「疊圖」：最多把 4 檔疊到同一張走勢圖，從同一天、同一個起點比漲跌幅。列出差幾個百分點、領先多少時間、同步程度，並檢查「現在領先，接下來會繼續領先嗎」。晚上市的會讓大家一起延後起點。

### 加密市場溫度

![加密市場溫度](docs/screenshots/34-cryptomood.png)

「加密貨幣」頁報價下面：恐懼與貪婪指數（[Alternative.me](https://alternative.me/crypto/fear-and-greed-index/)）、BTC／ETH 的資金費率與未平倉金額（OKX），都不用金鑰。附「恐懼的時候買，真的比較好嗎」的歷史檢查。一個來源連不上不影響其他的。

### 巨鯨監控

![巨鯨監控](docs/screenshots/43-whales.png)

`巨鯨`：[Hyperliquid](https://hyperliquid.xyz/) 是公開帳本，每個錢包的合約部位都查得到。這頁把部位超過 100 萬美元的錢包加起來，看做多還是做空、各幣差在哪、最近的大動作、誰離強平價 5% 以內。
- 名單是官方排行榜的帳戶金額前 300 加月成交量前 300；背景每 10 分鐘看一次大戶、每 6 小時重看整份名單，用量不到官方上限的一半。
- 部位變化只看數量，不受價格漲跌影響。一輪裡超過兩成抓不到就整輪不算，避免誤認成平倉。
- 歷史從裝好那天開始累積（`data/whales.json`，保留 30 天）。`FT_WHALES=0` 關閉。

### 現貨流入流出

![現貨流入流出](docs/screenshots/44-spotflow.png)

`現貨流入`、`現貨流入 ETH`：14 個幣在 1 小時到 30 天內，主動買進減主動賣出的金額（幣安現貨公開 K 線），點幣名看每日圖。附「流入多，下一週就會漲嗎」的歷史檢查。只有一家交易所，金額會比合併多家的網站小。

「加密貨幣」頁的恐懼貪婪另外加了 [CoinMarketCap](https://coinmarketcap.com/charts/fear-and-greed-index/) 的指數（官方免金鑰版，6 小時最多問一次），和 13 個幣自己的分數（和自己過去一年比：動能、震盪、離一年高點、現貨買賣，四項平均）。

### 籌碼溫度（台股、美股、加密貨幣）

![籌碼溫度](docs/screenshots/38-chips.png)

`籌碼溫度`、`籌碼溫度 美股`、`籌碼溫度 加密`：期貨大戶押哪一邊、選擇權 Put/Call 比，和自己平常比；附「跟著做真的比較好嗎」歷史檢查，只用當時已經公布的資料。

| 市場 | 期貨大戶 | Put/Call 比 |
|---|---|---|
| 台股 | 期交所資料（經 [FinMind](https://finmindtrade.com/) 整理，2018 年起）：外資、投信、自營商的臺股期貨淨部位（每日） | 期交所 OpenAPI（每日，從安裝日往前約 20 天開始累積） |
| 美股 | [CFTC](https://www.cftc.gov/MarketReports/CommitmentsofTraders/index.htm)：資產管理公司、避險基金的 E-mini S&P 500 淨部位（每週） | SPY 兩個月內到期（Yahoo，從安裝日開始記） |
| 加密貨幣 | CFTC：CME 比特幣期貨（每週） | Deribit 比特幣、以太幣（從安裝日開始記） |

期交所網站的下載頁有機器人檢查，所以不使用。資料存在 `data/chips.json`；`FT_CHIPS=0` 關閉背景收集。

### 部位大小計算機

![部位大小](docs/screenshots/37-possize.png)

`部位大小 2330`：最多願意賠多少、跌多少就認賠 → 最多買多少（台股含手續費和稅）。另外算這個認賠點以前多常碰到、賣掉後又漲回來的比例。金額只在瀏覽器裡計算，不送到伺服器。

### 手機提醒

![手機提醒](docs/screenshots/36-alerts.png)

`手機提醒`：狀況「改變」的那天才透過 Hermes 傳到 LINE／Signal，一天最多一則，沒事不傳。
- 四種：從近一年高點跌超過 10、20、30%…（自己填標的）、景氣燈號變色、美國經濟進出警戒區、ETF 溢價超過 2%。每種都能關。
- **自訂到價提醒**（`到價提醒 0050`，或走勢圖「分析 ▾」選「設提醒」）：漲到、跌到、一天漲跌幾 %、站上或跌破均線、創一年新高或新低，最多 20 個。每天收盤後檢查，不是盤中即時；剛設好時已經符合的不會馬上響，離開門檻 1% 以上再碰到才會再傳；偵測到分割會先停用並通知。
- 只看公開市場資料，不讀持股、定期定額、交易日誌；文字由程式固定產生，不經過 AI。
- 安裝：`./scripts/install-hermes-alerts.sh`（每天台北 19:10，沿用 Hermes 現有排程的 LINE 對象；`AT=20:30`、`DELIVER=signal` 可改；`--off` 移除）。

### 財報與除息行事曆

![財報與除息行事曆](docs/screenshots/47-calendar.png)

`行事曆`、`行事曆 2330 NVDA`：自選清單接下來 45 天的除息日、財報日，加上 Fed、CPI 等經濟大事，和台股月營收、財報的最晚公布日。
- 台股除權息用證交所、櫃買中心的官方預告表（也能展開看全部）；美股用 Yahoo。財報日多半是預估，會標「未確定」。
- 還沒公布除息日的，只列出去年同一段時間的紀錄，不當成確定日期。一個來源抓不到時會寫出來，其他照常顯示。

### 產業輪動圖

![產業輪動圖](docs/screenshots/28-rotation.png)

`輪動`、`輪動 台股`（或產業分布頁的「輪動圖」）：橫軸是近 3 個月比大盤強多少，縱軸是最近有沒有在加速，分成轉強、轉弱、落後、改善四區；點產業看過去 4 週的軌跡。美股用 11 檔 SPDR 類股 ETF，台股用各產業市值前 5 大個股。下面附各區以前後來怎樣的檢查。

兩頁都有「請 AI 用白話解釋」，由本機 Ollama 寫。點子參考 [OpenAlice](https://github.com/TraderAlice/OpenAlice)，程式全部自己寫，沒有使用它的程式碼。

### 每日摘要

![每日摘要](docs/screenshots/32-digest.png)

`每日摘要`：每天 18:30 整理一次（`FT_DIGEST_AT` 可改），不做即時推播。

| 來源 | 等級 | 內容 |
|---|---|---|
| 證交所 OpenAPI `t187ap04_L` | 官方 | 重大訊息，只留 0050 前十大成分股 |
| 美國聯準會 RSS | 官方 | 利率決策、官員談話；另外直接顯示利率和美債殖利率 |
| SEC EDGAR | 官方 | 10 家大型美股的 8-K／10-Q／10-K（要設 `FT_SEC_USER_AGENT`，沒設就略過） |
| CNBC RSS | 媒體 | 頭條、金融、科技 |
| Google 新聞 | 媒體／社群 | 台股、半導體、聯準會；來自論壇或社群平台的標成「社群」 |
| Epoch AI | 媒體 | AI 趨勢，看最近 7 天，星期一才放進 AI 摘要 |

- 同一件事只留一則（等級高的優先），列出另外幾家有報導；前 7 天出現過的不再重複。
- 下面幾條由程式檢查，不合格的重點直接刪掉：每點要附出處，出處至少一則官方或媒體；數字要在出處裡找得到；不可以有買賣建議或漲跌預測。
- 社群說法沒有官方或媒體佐證，不會送給 AI。
- 存一篇到 Obsidian `finance/每日摘要/`。不會用到任何人的持股或定期定額。

### Claude 審查 → 寫作技能 → 地端模型

地端 AI 寫完、**而且已存進 Obsidian** 的分析（TradingAgents、投資大師、FinGPT 預測），由 Claude 審查，再把學到的東西教回地端模型。預設關閉，要自己設定金鑰才會開始：

```bash
./scripts/claude-review-setup.sh          # 貼上 Claude API 金鑰（不顯示）；--off 移除
```

1. **審查**：六個項目評分、列出有問題的句子。Claude 引用的原文如果在報告裡找不到，那一條直接丟掉。結果另存一篇 Obsidian 筆記，不動原本的分析（TradingAgents 放在該次資料夾的 `Claude 審查.md`，其他在 `finance/AI 審查/`）。
2. **整理技能**：審滿 6 篇（之後每 5 篇）把通則濃縮成一份短的寫作技能，存成 `data/skills/<引擎>/SKILL.md` 和 `finance/AI 技能/`。
3. **測試**：最新 3 篇不拿來整理，留作考題。地端模型用同一份資料各寫一次（舊寫法、新寫法），Claude 不知道哪篇是哪篇，選比較好的。贏的比輸的多才套用。
4. **套用**：下次分析時放進提示詞。套用後 5 篇以上平均低 5 分以上會自動停用。

- 進度、技能內容、測試結果、通則開關、每月費用估算都在 `AI 預測追蹤` 頁；報告頁會顯示那篇的審查。
- 技能只教寫法和證據，不教看多看空。看法對不對由「事後核對」用實際股價判斷。
- 會送到 Anthropic：報告本文和當時的市場資料。不會送：持股、定期定額、淨值、交易日誌、執行紀錄。
- 金鑰在 `~/.config/fin-terminal/claude.env`（權限 600），只有 `fin-terminal` 容器讀得到。可加 `FT_CLAUDE_MODEL`、`FT_CLAUDE_DAILY`（每天最多自動審幾篇，預設 8）。
- 想在自架 Langfuse 看每次呼叫的 token 和費用：`./scripts/claude-review-setup.sh --langfuse`。tag 是 `fin-terminal`，另外有 `review`／`distill`／`judge`。只送 token、費用和 Claude 的回答，不送報告本文。換模型時記得一起改 `FT_CLAUDE_PRICE_IN`／`FT_CLAUDE_PRICE_OUT`。
- 「讓學生重做、和原本比」的想法來自 [sybil-solutions/skill-distill](https://github.com/sybil-solutions/skill-distill)（MIT），程式自己寫。

### 名詞小字典與測驗

![名詞小字典](docs/screenshots/42-terms.png)

`名詞 殖利率`：94 個投資名詞，每個都有白話解釋、生活例子、新手常誤會什麼，還能跳到終端裡用得到的頁面，或請本機 AI 換個說法。
- 各張卡片上的名詞會加虛線，點一下就看解釋（可以在小字典頁關掉）。
- `測驗`：一次 5 題，答錯的下次會再考。紀錄只存在瀏覽器裡。
- 解釋與題目寫在 `terminal/static/terms.json`，可以自己加。

### 市場天氣

![市場天氣](docs/screenshots/41-weather.png)

`市場天氣`（台股、美股、加密貨幣）：現在是趨勢往上、趨勢往下、盤整，還是混亂。用 0050、SPY、BTC 的價格判斷，附本機 AI 白話註解。
- 混亂：近 20 天的震盪比過去三年 85% 的日子大。趨勢：近 60 天走的距離超過同樣震盪下亂晃的距離。其他是盤整。新的天氣要連續 3 天才換。
- 只用當天以前的資料，不回頭改；附「以前這種天氣之後怎麼走」和「壞天氣就停手有沒有用」（隔天收盤才換手，扣成本，和隨便挑日子停手比）。

策略研究的回測結果多了「這個策略怕什麼天氣？」：策略在四種天氣各賺賠多少，和 0050 比。一句話測試策略也會提醒明顯怕哪種天氣。

### 市場健康度

![市場健康度](docs/screenshots/30-breadth.png)

`市場健康度`：不看指數，看全部上市櫃股票有多少在漲、站上月線／季線／200 日線、創一年新高或新低，和 0050 是不是同方向，以及各產業的狀況。下面附「以前在每一區之後怎樣」的檢查，看不出差別就直接寫看不出差別。

### 趨勢選股（Minervini）

![趨勢選股](docs/screenshots/31-trend.png)

`趨勢選股`、`趨勢選股 2330`：Minervini 趨勢樣板的八個條件，列出每一條篩掉多少、哪些股票全部符合，也可以查單一股票過了哪幾條。按「用過去的資料測試」會和 0050、和隨機選股比較。同一套條件也在「策略研究」的內建策略裡，可以改條件、往後追蹤。

兩頁都用策略研究的台股資料庫（`ft-research`），收盤後更新，可以請本機 AI 用白話解釋（只送全市場統計，不送個股名單）。點子參考 [xang1234/stock-screener](https://github.com/xang1234/stock-screener)（Apache-2.0），程式全部自己寫。

### 定期定額複利預測

![定期定額複利預測](docs/screenshots/29-compound.png)

`複利預測`（或側欄「我的 → 複利預測」）：輸入每月金額、年數、假設的年報酬，看最後大約有多少錢。
- 除了固定報酬率的複利，也用標的過去的月漲跌（換算成台幣）抽樣模擬 4,000 次，列出一般、運氣差、運氣好的結果、賠錢機率和途中的下跌。
- 年報酬是**你的假設**（預設 6%）。歷史只拿來估波動，不會因為過去漲很多就跟著樂觀。
- 另外算：扣掉通膨的購買力、達到目標的機率和每月要投多少、報酬率差 2% 的影響、晚 5 年開始少多少、第幾年賺的錢超過本金。
- 「帶入我的計畫」把登入帳號進行中的定期定額加總（每月金額、比重、目前市值）。金額只在你的主機計算，不存檔；「請 AI 用白話解釋」只送年數、假設的百分比和本金倍數，不送金額和標的。
- 沒有扣手續費、稅和匯差。

### 分析工具箱

![分析工具箱](docs/screenshots/11-toolkit.png)

個股的「🧰 工具箱」或 `技術 2330`、`NVDA 選擇權`、`評等 2330`、`財報季 AAPL`、`價值 KO`、`情報`：技術面（均線、RSI、KD、MACD、布林、一目均衡表、型態、支撐壓力）、美股選擇權（IV、Greeks、Put/Call、max pain）、分析師評等與籌碼（台股三大法人、融資券）、財報季、價值檢查（Graham、NCAV、Piotroski）、市場情報（類股輪動、市場廣度）。全部本機計算，不需要券商帳戶。

### 我的持股與定期定額（需登入）

![我的持股](docs/screenshots/12-holdings.png)

- 持股：即時市值、損益、報酬、今日損益、權重（外幣自動換台幣）、**供應鏈曝險**；匯出 CSV；「問 AI 我的持股」（只在當次對話，不存檔）。
- 定期定額計畫：台股、美股、ETF、基金、比特幣，每月幾號／每週／每日扣款，自動補算已扣過的期數，算平均成本、報酬、**年化（XIRR）**、下次扣款日。
- **配息紀錄**：照券商通知書記下每筆入帳（標的、參與股數、配息、扣稅、台幣入帳），列出累計與今年入帳、累計扣稅。不加進損益，因為損益用還原權息價，已假設配息再投入。
- **組合體檢**（[skfolio](https://github.com/skfolio/skfolio)，只在本機計算）：每檔持股的資金比重 vs 風險貢獻（例如只佔 20% 資金卻貢獻 50% 波動）、日報酬相關係數，以及等權重、反波動率、風險平價、階層風險平價（HRP）、最小 CVaR 的建議權重；每種方法都用「每季用前一年資料重算、持有一季」的樣本外方式比較年化報酬、波動、最大回撤與最差 5% 日。可設單檔上限。
- **交易日誌：我的買賣 vs 定期定額**：記下每次買賣（逐筆輸入，或匯入券商 CSV，支援民國年與 Big5），把結果拆成兩塊：
  - 挑買點：同樣的錢改成每月固定一天買會差多少；再和同期間「隨便挑日子買」4000 次比，看是眼光還是運氣。
  - 賣出：和一直抱著沒賣比差多少。另外列出平均買在近 60 天高低區間的哪個位置（是不是追高）。
  - 自動處理股票分割與配息；價格和當天行情差太多會提醒，不混進合計。只在本機計算，不送給 AI。
- **目標配置與再平衡**：每檔（和現金）設目標比重，偏離超過門檻（預設 5 個百分點）就算出要買賣幾股：依各市場交易單位往下取整（台股可選零股或整張、日股 100 股、基金與加密貨幣可為小數），不會買過頭；顯示買賣合計與照做後的現金，現金不夠會提醒。可輸入台幣／美元／日圓現金。不含手續費與稅。
- **每日淨值**：總資產（持股＋現金，台幣）每天記一筆（打開持股頁或每 3 小時背景更新），畫出走勢與成本線，顯示近 1／3／12 個月、今年以來與最大回落。
- **定期定額金額分配**：兩個以上的計畫時，把每月總金額依風險平價／HRP／反波動率／最小 CVaR 分給各標的，並和目前的金額用同一段歷史回測比較。
- 隱私：每個帳號只看得到自己的資料；持股與計畫**不會**進 Obsidian、Hermes、Open WebUI、agent API 或 AI 工作紀錄。

![交易日誌](docs/screenshots/24-journal.png)

![目標配置與再平衡](docs/screenshots/20-rebalance.png)

![組合體檢](docs/screenshots/19-health.png)

![定期定額回測](docs/screenshots/13-dca.png)

側欄 **📈 定期定額**（`定期定額 0050, VOO, BTC-USD`）：任何標的過去 1–30 年的定期定額績效，與同金額單筆投入比較，畫出市值與累積投入；「🤖 AI 評估」只根據回測數字撰寫。

### 策略研究：可信度檢查與模擬追蹤

![可信度檢查](docs/screenshots/17-validate.png)

- **可信度檢查**（參考 [Blave Agent](https://github.com/Blave-TW/blave-agent) 的回測檢查）：
  - 最上面是白話總結，每一項寫「過／沒過」，可以請本機 AI 解釋；下面是詳細數字。
  - 隨機選股檢定：每個換股日從當天合格的股票裡隨機挑同樣檔數，重複幾百次。p 值＝隨機組合夏普值不輸策略的比例，> 0.05 代表可能只是運氣；同時給「隨機選股基準」（年化中位數與 90% 範圍）。
  - 樣本內／外：前 70% 與後 30% 期間的表現，看是不是越來越差。
  - 參數掃描：策略裡的數字（門檻、天數、前 N 檔）各取 5 個值做成夏普熱圖；好的策略是一片顏色相近的區域，只有一格特別亮就是調參過度。
  - 樣本外前進：每年只用之前的資料挑參數、套到那一年，串起來看真正樣本外的績效。
  - 組合式交叉驗證與**過度擬合機率（PBO）**（skfolio CombinatorialPurgedCV）：把期間切 8 段、任取 2 段當測試共 28 種切法，看訓練期最好的參數到測試期是不是掉到後半段；PBO > 50% 代表「挑最好的參數」本身沒有用。
  - **夏普信賴區間**（區塊自助法）：把每日報酬切成數週的區塊重抽 1000 次，保留連續好壞日子的特性，給出夏普的 90% 範圍；下限 ≤ 0 就無法排除運氣。
  - **Deflated Sharpe**（Bailey & López de Prado）：參數掃描試了 25 組，就算全是雜訊，最好那組的夏普也會偏高。它算出「試這麼多次、純靠運氣能拿到的夏普」，再看策略勝過它的機率（要 ≥ 95%），並考慮報酬的偏態與峰態。沒做參數掃描時只顯示「夏普大於 0 的機率」。
  - 回測預設**排除處置股**（處置期間分盤撮合，實際很難照回測價格買到），資料來自證交所與櫃買的處置公告。
- **權重方式**：選出的股票可以等權重、反波動率、風險平價或 HRP（依過去 120 個交易日的波動與相關性，只用訊號當天以前的資料），一樣受單檔上限限制。
- **模擬追蹤**：績效報告按「📡 開始模擬追蹤」，從今天開始每天收盤後用最新資料算一次策略會買賣什麼（不花真錢）。換股名單當天凍結、之後資料修正也不改寫；淨值和「回測預期的 90% 範圍」、基準並列，到 20／60／120／250 個交易日自動核對（跟分析紀錄一樣）。Obsidian：`finance/策略追蹤/<策略>/總覽.md`（每天更新）與每次換股一篇 `<日期> 換股.md`。指令 `追蹤`。

![策略追蹤](docs/screenshots/18-track.png)

### AI 整頁顯示

 AI 引擎、對話、定期定額和設定，預設用整頁開啟，看長報告比較舒服。按「‹ 返回」或 `Ctrl+B` 回到剛才的頁面；想邊看走勢邊用，按右上角「放到右側」，這個選擇會記住。

### 小字典圖解

![小字典圖解](docs/screenshots/54-terms.png)

120 個名詞都有一步一步的圖解，其中十幾個可以自己拉數字試（複利、回撤、槓桿、本益比、多重檢定…）。圖和文字都是事先寫好的，不是 AI 當場生成。新增一類「統計觀念」：多重檢定、回歸平均、辛普森悖論、厚尾、波動拖累等。

### 四個觀念頁

![真的有分散嗎](docs/screenshots/55-diverse.png)

- **`分散 2330 0050 VT`**：看起來好幾檔，其實像幾檔？不打代號就用自己的持股，只在本機計算，不經過 AI。用每週漲跌、換成台幣計算。
- **`大跌 0050`**：一天或一週跌這麼多，大約幾年一次。用極端值理論估計並附範圍，和一般鐘形曲線、真實次數放在一起比。
- **`下注`**：下注模擬器。看為什麼平均會賺、大多數人卻賠，以及賠了就加倍會怎樣。全部在瀏覽器裡計算。
- **`去年冠軍`**：每年漲最多的那檔，隔年還強嗎？和隨便挑一檔比 4,000 次。

另外，`時機` 的結果會按市場天氣分開看，檢查是不是只靠某一種時期。

### 動能輪動測試

![動能輪動測試](docs/screenshots/52-momo.png)

`動能輪動 META AAPL AMZN`（3～12 檔）：每個月換到過去幾個月漲最多的 1～3 檔，和「平均買、一直抱著」比。
- 四關：比每月隨便挑好、換個月數也有用、拿掉漲最多的那檔還是有用、前半和後半都贏。
- 會提醒最大的陷阱：名單是現在才挑的，等於先看過答案。內建「美股各產業 ETF」這種不是事後挑贏家的名單可以對照。
- 月底排名、下個月第一個交易日開盤才換，扣手續費和證交稅，不含所得稅和匯率。

### 買賣時機測試

![買賣時機測試](docs/screenshots/50-timing.png)

`時機 0050`，或走勢圖「分析 ▾」選「測時機」：用均線交叉、突破新高、KD、RSI、布林通道、MACD、爆量突破、突破大量價位、順勢回到大量價位決定進出，一次試幾百到幾千組數字，和「一直抱著」比。
- 四關：不像碰巧、附近的數字也有用、以前賺得比一直抱著多、沒看過的那段也比較多。
- **不像碰巧**：把這檔每天的漲跌順序打亂 199 次，每次都重試全部數字，看亂數裡的第一名有多好；因為有九種規則可以輪流試，門檻是 0.56%。
- 「全部一起比」把九種規則用同一套考試排出來，適合驗證網路上的指標排名。
- 只用前 80% 的資料挑數字，挑的是附近也穩定的那一區，不是第一名；最後 20% 只拿來考。收盤後看訊號、隔天開盤成交，扣手續費和稅。
- 全部自己用 NumPy 計算，不需要另外安裝回測套件。
- 打亂重試的部分會分給多顆 CPU 核心一起算：預設留一顆給網頁、最多用 8 顆，而且優先順序比較低。要自己指定可設 `FT_TIMING_WORKERS`（1＝只用一顆）。

### 策略進化

![策略進化](docs/screenshots/49-evolve.png)

`策略進化`，或在策略研究的績效報告按「🧬 讓它進化」：本機 AI 一次提一個小修改，程式用固定規則考試，通過才問你要不要採用。沒有任何真實下單的功能。
- **一次只改一個地方**：條件、排名、持股檔數（只能變多）或換股頻率。停損、單檔上限、成本、期間都鎖住。
- **資料切三段**：練習 55%、考試 25%、封存 20%。封存的最近一段在進化時完全不計算，最後只能考一次，考完不能再改。至少要 750 個交易日。
- **試越多次越嚴**：用成對的區塊自助法算「碰巧也能進步這麼多」的機率，門檻是 10% ÷ 嘗試次數，最多 30 次；拿掉規則只要成績沒變差就能過。AI 只知道過或沒過，看不到分數。
- 最後考試要有賺、贏過 0050、不輸第一代，通過才能開始模擬追蹤（假錢）。
- **發明新指標**：讓本機 AI 寫一條新公式來排名，和原本的排名各占一份。只能用資料庫欄位和允許的函數（最多 3 種欄位、6 個函數），不會執行 AI 寫的程式，也沒辦法用到未來的資料。先用練習段體檢：大部分股票算得出來、和 11 個常見老指標的相似度低於 0.9、排前面的之後 20 天真的比較會漲（t 值 1.65 以上）；過了才進同一套考試。最多放 3 個。點子參考微軟 [RD-Agent](https://github.com/microsoft/RD-Agent)，沒有使用它的程式。

![發明新指標](docs/screenshots/59-factor.png)

### 其他頁面

| 頁面 | 指令 | 內容 |
|---|---|---|
| 世界事件 | `世界`、`上帝視角` | 整合 [God's Eye View](https://github.com/bilawalsidhu/gods-eye-view)：台海、南海、紅海、荷莫茲等區域的地震、軍機、船舶、氣旋讀數與 30 天事件，可開 3D 地球；這些訊號也會送進 TradingAgents 與 TimesFM |
| 策略研究 | `研究`、`選股 營收連續成長、投信在買` | 用中文描述選股想法，AI 轉成條件；或用 7 個內建策略。回測報告（年化、回撤、夏普、月報酬熱力圖）、今日選股名單、交易明細。資料（股價、估值、法人、融資券、月營收、季財報）從官方來源抓到本機，公布日對齊避免偷看未來 |
| 期望值 | 策略研究 →「② 績效報告」 | 每筆交易扣成本後平均賺賠多少、賺賠各多少、至少要多少勝率才不會賠，以及拿掉賺最多的 5% 之後還賺不賺 |
| 趨勢選股名單核對 | `趨勢選股` →「這份名單後來準不準？」 | 每個交易日自動存下名單（不再修改、不回補），之後和隨便買、0050 比抱 5／20／60 個交易日的結果 |
| 可信度檢查 | 策略研究 →「③ 可信度檢查」 | 回測漂亮是真的還是運氣？**蒙地卡羅**（把歷史打散重組 1000 次，看運氣好壞時 5 年後剩多少、中途跌超過 20／30／50% 的機率）、隨機選股檢定（同樣檔數隨機挑幾百次，給 p 值與隨機選股基準）、樣本內／外比較、參數掃描熱圖（看是一片穩定區域還是孤立高點）、樣本外前進（每年只用之前的資料挑參數）。預設排除處置股 |
| 策略追蹤 | `追蹤`；績效報告的「📡 開始模擬追蹤」 | 從今天起每天收盤後用最新資料算一次策略會買賣什麼（不花真錢），換股名單當天凍結；和回測預期的 90% 範圍、基準比較，20／60／120／250 個交易日自動核對；寫進 Obsidian `finance/策略追蹤/<策略>/` |
| 資料庫 | `資料庫` | 策略研究用的資料目錄、收集進度與錯誤 |
| AI 預測追蹤（以前叫分析紀錄） | `紀錄`、`紀錄 2330` | 每次 AI 分析自動記錄，5／20／60 日後**自動核對**對錯與超額報酬；各引擎成績單；AI 檢討後把「給下次的提醒」帶回分析提示詞。TimesFM／Kronos 的預測區間另外打分：實際包住幾成（目標 80%）、漲過上緣或跌破下緣幾次、Winkler 分數，並和「只用過去 60 日波動」的基準區間比較，分成波動放大／一般／縮小三種行情各自統計 |
| 監控表 | `台股`、`熱門ETF`、`全球`、`美股`、`外匯`、`商品`、`利率`、`加密`、`自選` | 報價列表，單擊在下一格看圖 |

### AI 引擎（右側欄）

| 分頁 | 上游 | 做什麼 |
|---|---|---|
| TradingAgents | [TauricResearch/TradingAgents](https://github.com/TauricResearch/TradingAgents) | 分析師團隊 → 多空辯論 → 交易員 → 風控 → 經理，5 級評等；流程儀表板顯示每個代理人的進度 |
| 大師基金 | [virattt/ai-hedge-fund](https://github.com/virattt/ai-hedge-fund) | 巴菲特、蒙格、葛拉漢、林區、杜肯米勒觀點；ETF 改評估前幾大成分股 |
| Qlib | [microsoft/qlib](https://github.com/microsoft/qlib) | Alpha158＋LightGBM 選股排名與回測（台股成本） |
| FinRL | [AI4Finance-Foundation/FinRL](https://github.com/AI4Finance-Foundation/FinRL) | 強化學習（PPO／A2C／SAC…）資產配置 vs 等權買進持有 |
| FinGPT | [AI4Finance-Foundation/FinGPT](https://github.com/AI4Finance-Foundation/FinGPT) | 下週走勢預測、新聞情緒（台股用中文新聞） |
| TimesFM | [google-research/timesfm](https://github.com/google-research/timesfm) | 時間序列基礎模型，零樣本預測價格、匯率、基金淨值＋回測（CPU） |
| Kronos | [shiyu-coder/Kronos](https://github.com/shiyu-coder/Kronos) | 金融 K 線基礎模型（45+ 交易所預訓練），抽樣產生未來的開高低收量路徑：中位 K 棒、80% 區間、收高比例＋回測（CPU） |
| Laya 判斷 | [receptron/laya](https://github.com/receptron/laya) | 一次推論給出買進／持有／觀望／賣出／放空的機率（CPU，非金融專用模型，請看命中率再參考） |
| ASK | 本機 Ollama | 問任何問題；自動帶入問題提到的標的、總經、匯率、事件、世界訊號等相關資料 |

**FT 市場背景**：分析開始前，終端機會把引擎本身讀不到的資料整理成一段送進去，且只取**分析基準日當天以前已公布的**（回測不會偷看未來）：

| 段落 | 內容 |
|---|---|
| 台股個股 | 中文新聞、三大法人與融資券、月營收、證交所本益比／殖利率／淨值比（含近一年百分位）、季財報、除權息 |
| 台股 ETF | 預估淨值、折溢價、規模、單位數增減、分類與追蹤指數、成分股權重、配息紀錄 |
| 美股個股 | 英文新聞、SEC 最近申報 |
| 今日（只在當日分析） | 所屬產業強弱與排名、供應鏈環節與上下游今日表現 |
| 市場 | 台灣總經、台幣匯率（美元、日圓、人民幣、歐元、韓元）、美國總經與 Fed 淨流動性、最近一次 FOMC 聲明措辭變化與 SEP、近 30 天大事（含中美、軍演）與接下來的日程 |
| 交叉參考 | 其他 AI 引擎近 30 天對同一檔的結論、世界訊號 |

TradingAgents 每個代理人都看得到；投資大師每位大師；FinGPT 的提示詞；Qlib／FinRL／TimesFM／Kronos 的 Ollama 解讀；Laya 轉成英文狀態（台股中文新聞先由本機 Ollama 翻成英文）。引擎自己已經有的不重複送（例如 TradingAgents 的世界訊號與英文新聞、FinGPT 的新聞）。ASK 問到個股時也一律帶入這份背景（之前要出現「總經」「匯率」等字眼才會帶）。每個引擎的表單有「加入 FT 市場背景」可關閉；`/api/brief?s=2330` 預覽內容，執行紀錄與報告最後列出帶入了哪些段落。

完成的分析可自動寫成 Obsidian 筆記（`finance/AI 預測/`），並每天產生「AI 預測回顧」對答案。

---

## 使用方式

### 常用指令

| 指令 | 功能 |
|---|---|
| `台積電`、`2330`、`2330 走勢`、`NVDA`、`^TWII` | K 線走勢（中文名稱、代號、Yahoo 代號都可以） |
| `加權指數`、`櫃買指數`、`含息大盤`、`櫃買含息` | 台股大盤走勢；含息版（`^TWII-TR`、`^TWOII-TR`）把配息算進去，適合拿來和 ETF 比 |
| `<標的> 盤中`／`概況`／`新聞`／`財報` | 分時、基本資料、新聞、財報（英文代碼 GIP／DES／N／FA 也可） |
| `ETF`、`0056 概況` | ETF 總覽、ETF 資料頁 |
| `基金 安聯 台灣科技` | 基金搜尋 → 淨值走勢與報酬 |
| `焦點`、`大事`、`紀錄` | 今日焦點、重大事件、AI 分析紀錄 |
| `總經`、`總經 NETLIQ`、`台經`、`台幣`、`匯率 日圓` | 美國總經、台灣總經、台幣匯率 |
| `供應鏈`、`供應鏈 CoWoS` | 供應鏈地圖 |
| `產業 美股`、`產業 台股` | 產業分布圓餅圖與成分股 |
| `持股` | 我的持股與定期定額（需登入） |
| `技術 2330`、`NVDA 選擇權`、`價值 KO`、`情報` | 分析工具箱 |
| `分析 2330`、`大師 AAPL`、`量化`、`強化學習 2330 2317`、`預測 NVDA` | 開啟 AI 分頁並帶入標的 |
| `判斷 台積電` | Laya 交易判斷 |
| `K線預測 2330`、`KR 0050` | Kronos K 線預測（側欄分頁，含回測與解讀） |
| `定期定額 0050, VOO` | 定期定額回測 |
| `研究`、`選股 營收連續成長、投信在買`、`資料庫` | 策略研究 |
| `世界` | 世界事件 |
| `問 0056 和 00878 哪個配息好？` | 問 AI |
| `2 鴻海 概況` | 開頭 1–4 指定視窗 |

完整說明在畫面上的 **說明（HELP）** 頁。

### Hermes（LINE／Signal）

```bash
./scripts/install-hermes-skill.sh
```

把 `hermes/fin-terminal/` 安裝成 Hermes skill（用 `podman unshare` 複製到 `~/.hermes/skills/`、實測一次、有變更才重啟 Hermes）。之後在 LINE／Signal 用自然語言問，Hermes 會呼叫 `ft.py`：

| 你說 | Hermes 執行 |
|---|---|
| 「台積電、0050 現在多少」 | `ft.py quote 台積電 0050` |
| 「大盤今天怎樣」「盤後簡報」 | `ft.py market`／`ft.py brief` |
| 「00878 折溢價和配息」「哪些 ETF 溢價最高」 | `ft.py etf 00878`／`ft.py etf-rank --sort premium` |
| 「台灣景氣燈號」「美國總經」「Fed 淨流動性」 | `ft.py twmacro`／`ft.py macro`／`ft.py liquidity` |
| 「美股各產業占比」「台股哪個產業權重最大」 | `ft.py sectors us`／`ft.py sectors tw` |
| 「中美談判進度」「最近有什麼軍演」 | `ft.py geo uscn`／`ft.py geo drill` |
| 「下週有什麼重要數據」「上次 Fed 聲明改了什麼」 | `ft.py calendar`／`ft.py fomc` |
| 「日圓匯率」「0050 定期定額 5 年績效」 | `ft.py twfx JPY`／`ft.py dca 0050 --years 5` |
| 「台積電技術面」「NVDA 選擇權」 | `ft.py tech 2330`／`ft.py options NVDA` |
| 「台積電該買還是賣」「0050 未來一個月預測」 | `ft.py decide 台積電`／`ft.py forecast 0050 --days 20` |
| 「用 Kronos 看 0050 K 線預測」 | `ft.py kronos 0050 --days 20` |
| 「找營收連續成長、投信在買的股票」 | `ft.py strategy "營收連續成長、投信在買"` |
| 「幫我測試：營收連續成長、投信在買的股票」→「測試 S1」→「追蹤 S1」 | `ft.py lab draft "…"` → `ft.py lab test S1` → `ft.py lab track S1` |
| 「我的策略表現怎樣」 | `ft.py lab status` |
| 「外資期貨多還是空」「台灣經濟好不好」「0050 和 0056 比」 | `ft.py chips 台股`／`ft.py econ 台灣`／`ft.py compare 0050 0056` |
| 「台海最近有什麼動靜」 | `ft.py world 台灣` |
| 「用 TradingAgents 分析 2330」 | `ft.py analyze tradingagents 2330`（沒跑完回 PENDING，再用 `ft.py job` 接著等） |

`ft.py` 只用 Python 標準函式庫，輸出純文字並截在 4500 字內（適合 LINE）。完整指令：`hermes/fin-terminal/scripts/ft.py --help`。

#### 一句話測試策略

在 LINE 或 Open WebUI 說一句選股想法，分三步，每一步都等你回覆：

1. **條件**：本機 AI 把想法變成選股條件，給你看對不對。
2. **測試**：回測（扣成本）、每筆期望值、和隨機選股比、前後半段比、換數字、考沒看過的年份、蒙地卡羅。過不過由程式判斷，六關全過才算通過：至少 30 筆交易、贏過 0050、扣成本後平均每筆有賺、隨機選股做得一樣好的機率在 5% 以下、後半段沒有失效、換個數字還有效（旁邊的數字也不差，而且每年只用以前的資料挑數字仍然有賺）。90 天內測到第 5 個想法起，5% 改嚴成 1%，因為試越多越容易碰巧過關。
3. **追蹤**：通過的才能用假錢追蹤，每天收盤後更新，之後和回測、0050 核對。

AI 只負責把中文變成條件和傳話；數字、順序、過關與否都在 `common/ft_common/stratlab.py`。沒有真實下單，也讀不到持股。限台股。

### Open WebUI

**Workspace → Tools → ＋**，貼上 `openwebui/ft_terminal_tool.py` 的內容並儲存；在模型設定（或對話的 ＋ 工具）勾選「FT Terminal 金融終端」，建議 Function Calling 設為 **Native**。Valves：`FT_URL`（預設 `http://127.0.0.1:8130`）、`MAX_WAIT`（AI 分析最多等幾秒）。**每次升級後要重新貼上**（看檔頭的 `version`）。

提供的工具：報價、個股、ETF、ETF 排行、基金、市場總覽、新聞、今日焦點、供應鏈、產業分布、重大事件、分析紀錄、美國總經、台灣總經、Fed 淨流動性、FOMC 文件、經濟日曆、中美談判／軍演、台幣匯率、技術面、選擇權、評等、財報季、價值檢查、市場情報、定期定額回測、SEC 申報、TimesFM 預測、Laya 判斷、選股、世界事件、預測回顧、啟動 AI 分析與取結果。

### Agent API

Hermes 與 Open WebUI 都是呼叫這組 API，你的腳本也可以：

```bash
curl localhost:8130/api/agent/help                       # 全部端點
curl 'localhost:8130/api/agent/quote?q=台積電,0050,AAPL'
curl 'localhost:8130/api/agent/twmacro?plain=1'          # plain=1 去掉 Markdown
curl 'localhost:8130/api/agent/etf/rank?sort=premium&format=json'   # format=json 拿資料
curl -XPOST localhost:8130/api/agent/analyze -H 'content-type: application/json' -d '{"engine":"tradingagents","q":"2330"}'
```

---

## 資料來源

全部是公開、免費的來源，大多不需要金鑰：

| 資料 | 來源 |
|---|---|
| 台股即時報價、加權／櫃買指數 | 證交所 MIS（約 5 秒） |
| 證券清單、公司資料 | 證交所 ISIN、證交所／櫃買 OpenAPI |
| ETF 預估淨值、折溢價、單位數 | 證交所 ETF 淨值揭露（約 15 秒） |
| ETF 成分股、基金淨值 | 投信投顧公會、集保結算所開放資料 |
| 三大法人、融資券、估值、月營收、季財報 | 證交所、櫃買、公開資訊觀測站 |
| K 線、海外市場、美股財報、交叉匯率 | Yahoo Finance（yfinance，延遲報價） |
| 櫃買指數（2005 起）、加權／櫃買含息報酬指數（2003／2006 起）、Yahoo 開高低缺漏的台股、2013 年以前的台股日線（重建） | 證交所、櫃買中心，經 [FinMind](https://finmindtrade.com/) 整理；抓不到時用磁碟上最近一次的資料 |
| 美股官方申報 | SEC EDGAR（需設定 `FT_SEC_USER_AGENT`） |
| 美國總經、Fed 淨流動性 | FRED（St. Louis Fed） |
| FOMC 聲明、紀要、SEP | federalreserve.gov |
| 台灣總經 | 國發會（data.gov.tw）、主計總處 SDMX、中央銀行 |
| 台銀牌告匯率 | 臺灣銀行 |
| 新聞 | Google 新聞 RSS（中文、英文） |
| 世界訊號 | God's Eye View（地震、航班、船舶 AIS、氣旋、野火；船舶需 AISStream 金鑰） |

投信投顧公會頁面的解析移植自 [TWSEMCPServer](https://github.com/twjackysu/TWSEMCPServer)（MIT）。

---

## 部署

### 需求

| 項目 | 說明 |
|---|---|
| 作業系統 | Linux（開發與使用於 Arch Linux），systemd 使用者服務 |
| Podman | **rootless**，≥ 4.4（使用 Quadlet）；以一般使用者執行，不要用 root |
| Ollama | 預設 `http://127.0.0.1:11434`，需要一個支援 tool calling 的模型（預設 `qwen3:32b`，可在 ⚙ 設定或 env 改） |
| 硬體 | 建置約 15–25 分鐘；TimesFM、Kronos、Laya、FinRL 跑在 CPU；記憶體建議 16 GB 以上；磁碟數十 GB（映像、模型權重、策略研究資料） |
| 選用 | Tailscale（tailnet HTTPS）、Cloudflare Tunnel（公開網址）、Obsidian vault、Hermes、Open WebUI |

讓服務開機自動啟動（不用登入）：

```bash
sudo loginctl enable-linger $USER
```

### 安裝

```bash
git clone https://github.com/yoshikigo/fin_terminal.git fin-terminal
cd fin-terminal
./install.sh                 # 建 9 個映像、安裝 Quadlet 單元與 Obsidian 搬運器、啟動
./tests/smoke.sh             # 用真實資料逐項檢查（報價、ETF、基金、總經、匯率、AI 引擎…）
```

裝好後打開 `http://127.0.0.1:8130`。第一次啟動會下載證券清單與基金淨值（約 1–2 分鐘）；TimesFM（約 0.8 GB）、Kronos（small 約 100 MB）與 Laya（約 1.7 GB）的權重會在第一次使用時從 Hugging Face 下載；策略研究的歷史資料在背景回補（月營收、財報約 1 小時，日資料數小時）。

`install.sh` 選項：

| 指令 | 用途 |
|---|---|
| `./install.sh terminal` | 只重建終端機（UI、資料層、FinGPT、策略研究）；多數升級只需要這個 |
| `./install.sh tradingagents hedgefund` | 只重建指定引擎（`gev terminal tradingagents hedgefund qlib finrl timesfm laya kronos`） |
| `./install.sh --no-build` | 只重新安裝 Quadlet 單元並重啟 |
| `./install.sh --no-build --tailscale` | 用 `tailscale serve` 開 tailnet HTTPS：`:8130`（終端）與 `:4173`（God's Eye View） |
| `FT_PUBLIC_HOST=fin.example.com ./install.sh --no-build --cloudflare` | 透過 Cloudflare Tunnel 公開（見下方） |
| `FT_DATA_ROOT=/mnt/disk ./install.sh` | 資料放到別處（預設 `~/fin-terminal-data`；已安裝的會沿用原位置） |
| `FT_VAULT=~/Obsidian/vault ./install.sh` | Obsidian vault 位置 |
| `TA_REF=main ./install.sh tradingagents` | 用上游其他版本建置（`TA_REF`／`HF_REF`／`FINRL_REF`／`FINGPT_REF`／`GEV_REF`／`KRONOS_REF`） |

### 設定檔

| 檔案 | 內容 |
|---|---|
| `~/.config/fin-terminal/fin-terminal.env` | 主要設定（範本：`config/fin-terminal.env.example`），改完 `systemctl --user restart fin-terminal` |
| `~/.config/fin-terminal/gods-eye-view.env` | God's Eye View 金鑰：`AISSTREAM_API_KEY`（船舶）、`CESIUM_ION_TOKEN`、`FIRMS_MAP_KEY` |
| `~/.config/fin-terminal/obsidian.env` | `FT_VAULT`、`FT_OBSIDIAN_FOLDER` |
| 網頁 ⚙ 設定 | Ollama 網址、各引擎模型、漲跌顏色、自動存 Obsidian（公開網址上不能改） |

常用 env：

| 變數 | 說明 |
|---|---|
| `OLLAMA_URL`、`FT_MODEL`、`FT_NUM_CTX` | Ollama 位置、預設模型、context 長度 |
| `FT_SEC_USER_AGENT` | `"FT-Terminal 你的email"`，SEC 規定要附聯絡方式；沒設就退回 Yahoo |
| `FT_FRED_API_KEY` | 選用；fredgraph.csv 抓不到時改走 FRED 官方 API |
| `FT_SIGNUP` | `open`（預設，可自行註冊）／`off`（只能由管理者建帳號） |
| `FT_EVENTS_YEARS`、`FT_EVENTS_AI` | 重大事件背景偵測年數、是否讓 AI 命名 |
| `FT_TA_OBSIDIAN_DIR` | TradingAgents 每位分析師筆記的 vault 資料夾（預設 `trading-agent`，底下每次分析一個「時間 代號 名稱」資料夾） |
| `FT_TA_REASONING` | TradingAgents 的思考強度（`none`／`low`／`medium`／`high`；`off` 不送）。空白時跟 ⚙ 的 think 設定：關 → `none` |
| `FT_TA_MAX_TOKENS_*`、`FT_TA_TIMEOUT`、`FT_TA_RESUME_HOURS`、`FT_TA_CTX_ROUTE` | TradingAgents 各節點輸出上限與逾時（本機模型容易寫不停）；失敗後沿用已完成分析師報告的有效時間（預設 12 小時）；FT 市場背景依角色分送（預設開，`0` 改回每位代理人都讀全部） |
| `FT_RESEARCH_START`、`FT_RESEARCH_DAILY_YEARS` | 策略研究資料回補範圍 |
| `FT_PUBLIC_HOSTS`、`FT_PUBLIC_TOTP`、`FT_PUBLIC_SIGNUP` | 公開網址設定（`--cloudflare` 會自動寫入） |

### 服務與埠號

全部只聽 `127.0.0.1`：

| 服務 | 埠 |
|---|---|
| fin-terminal（UI＋agent API） | 8130 |
| ft-tradingagents／ft-hedgefund／ft-qlib／ft-finrl／ft-fingpt／ft-timesfm／ft-laya／ft-research／ft-kronos | 8131–8139 |
| gods-eye-view（3D 地球＋MCP） | 4173 |

```bash
systemctl --user status fin-terminal
journalctl --user -u fin-terminal -f
```

### 資料位置

所有資料在 `~/fin-terminal-data/`（或 `FT_DATA_ROOT`）：設定、AI 工作紀錄、基金淨值庫、策略研究資料、模型權重快取、帳號資料庫（權限 600）。目錄下的 `.ft-root` 是哨兵檔：**外接硬碟沒掛上時服務不會啟動**，不會把資料寫進空的掛載點，掛上後自動起來。SQLite 不用 WAL，exFAT／NTFS 也能用。

### 從外面連線

**Tailscale（建議，私人使用）**：`./install.sh --no-build --tailscale` → `https://myhost.<tailnet>.ts.net:8130`。

**Cloudflare Tunnel（公開網址）**：

1. Cloudflare Zero Trust → Networks → Tunnels → Create a tunnel（Cloudflared），複製 token。
2. 同一個 tunnel 加 Public Hostname：`fin.example.com` → HTTP → `127.0.0.1:8130`。
3. `FT_PUBLIC_HOST=fin.example.com ./install.sh --no-build --cloudflare`，貼上 token（存成 podman secret，不寫進檔案）。

從公開網址進來時：所有 API 都要先登入、不能註冊、不能改設定、`/api/agent/*` 與 `/docs` 回 404；登入**一定要 TOTP 兩步驟驗證**（在本機或 tailnet 先到 持股 → 帳號 → 兩步驟驗證 設定，並存好救援碼）。God's Eye View 不會公開。建議再加一層 Cloudflare Access。關掉公開：`systemctl --user disable --now fin-terminal-tunnel`。

### 帳號管理

```bash
podman exec -it fin-terminal python /app/terminal/auth.py list
podman exec -it fin-terminal python /app/terminal/auth.py add <帳號>
podman exec -it fin-terminal python /app/terminal/auth.py reset-password <帳號>
podman exec -it fin-terminal python /app/terminal/auth.py totp <帳號>       # 終端機顯示 TOTP QR
podman exec -it fin-terminal python /app/terminal/auth.py totp-off <帳號>
```

密碼以 scrypt 雜湊、session token 只存 SHA-256、cookie 為 HttpOnly＋SameSite=Strict、修改類請求需要 `X-FT` 標頭、密碼錯 5 次鎖 5 分鐘。這是同一台主機上的帳號隔離，不是端對端加密。

### 升級與移除

```bash
git pull && ./install.sh terminal     # 多數版本只需重建 terminal；CHANGELOG 會註明要重建哪些引擎
./scripts/install-hermes-skill.sh     # 有用 Hermes 時
./tests/smoke.sh
./uninstall.sh                        # 停止並移除單元（--images 一併刪映像、--hermes 移除 skill）；資料不會被刪
```

### 疑難排解

| 狀況 | 處理 |
|---|---|
| 所有服務沒起來，`ExecStartPre … .ft-root` 失敗 | 資料硬碟沒掛上，掛上後會自動啟動 |
| 全部報價都是 no data，記錄有 `Could not resolve host` | 容器的 DNS 設定過期了（主機的 Tailscale／NetworkManager 改寫了 `/etc/resolv.conf`）。`./install.sh --no-build` 會把容器 DNS 固定下來（Tailscale 主機：MagicDNS＋1.1.1.1／8.8.8.8；自訂 `FT_DNS="…"`，取消 `FT_DNS=off`） |
| 中文名稱查不到 | 證券清單沒下載成功：`journalctl --user -u fin-terminal \| grep securities` |
| ETF 淨值 0 檔 | 證交所 MIS 暫時擋 IP 或非交易時段，稍後再試 |
| 美國總經抓不到 | 看總經頁頂端的原因；可設 `FT_FRED_API_KEY` |
| 台灣總經某項抓不到 | `curl localhost:8130/api/twmacro/diag` 看每項來源與錯誤 |
| 策略研究說「還沒有資料」 | 背景還在回補，看「資料庫」頁的進度與錯誤 |
| Laya／TimesFM 一直在下載 | 第一次要從 Hugging Face 下載權重：`journalctl --user -u ft-laya -n 50` |
| TradingAgents 卡很久 | 本機模型寫不停：調低 `FT_TA_MAX_TOKENS_*`；側欄流程儀表板會顯示卡在哪個代理人 |
| TradingAgents `OpenAITimeoutError` | 單次呼叫超過 `FT_TA_TIMEOUT`（預設 600 秒），多半是 Ollama 在排隊或模型有一部分跑在 CPU（`ollama ps`）。可調成 `FT_TA_TIMEOUT=1200`；按「用相同參數」重跑時，上次已完成的分析師報告會沿用（↺），只重跑失敗的 |
| 世界頁「軍機：無法取得」 | 來源沒回應。先試 adsb.lol，失敗自動改用 [adsb.fi](https://adsb.fi)（限個人非商業使用）；兩個都沒回應才顯示這行。看 `podman logs gods-eye-view 2>&1 \| grep adsb`。更新這部分要跑 `./install.sh gev` |
| 世界頁「God's Eye View 未連線」 | `systemctl --user status gods-eye-view`；第一次啟動約需 1 分鐘編譯 |
| Obsidian 沒出現筆記 | `ls ~/fin-terminal-data/data/obsidian-outbox`，再看 `journalctl --user -u ft-obsidian-apply`（多半是 vault 路徑或沒掛上） |

---

## 開發與測試

```bash
pip install -r terminal/requirements.lock pytest
pytest tests/                                   # 離線測試（示範資料、假 Ollama）

# 示範資料模式：不連任何外部來源，適合開發 UI
cd terminal && FT_FAKE_DATA=1 FT_DATA=$(mktemp -d) PYTHONPATH=../common python -m uvicorn app:app --port 8765
```

README 的截圖由 `scripts/screenshots.py`（Playwright）在示範資料模式下產生。

專案結構：`terminal/`（FastAPI＋前端）、`common/ft_common/`（共用資料層）、`engines/`（各 AI 引擎容器）、`gods-eye-view/`、`quadlet/`、`systemd/`、`hermes/`、`openwebui/`、`config/`、`scripts/`、`tests/`。

各版本的詳細變更與驗證紀錄見 [CHANGELOG.md](CHANGELOG.md)。

## 致謝

TradingAgents、ai-hedge-fund、Qlib、FinRL、FinGPT、TimesFM、Kronos、Laya、God's Eye View、TWSEMCPServer、KLineChart、pybeta、TradingView Lightweight Charts 等開源專案；各專案依其原授權使用，模型權重授權請見各上游（例如 TimesFM 3.0 權重限非商業用途）。

## 授權

本 repo 的程式：Apache-2.0（見 [LICENSE](LICENSE)）。移植或內附的第三方程式保留原授權，清單見 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。部分模型權重和資料來源限非商業用途。
