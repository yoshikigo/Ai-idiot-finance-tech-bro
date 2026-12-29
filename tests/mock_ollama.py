"""A fake Ollama (native /api + OpenAI /v1) for offline smoke tests. Not shipped to production."""
import json
import os
import time

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse

app = FastAPI()
CALLS = []


@app.post("/v1/messages")
async def claude(req: Request):
    """假的 Claude Messages API：照 schema 的欄位回答。"""
    b = await req.json()
    if req.headers.get("x-api-key") != "sk-test" or "tool_choice" in b or "temperature" in b:
        return JSONResponse({"error": {"message": "bad request"}}, 401)
    props, user = b["output_config"]["format"]["schema"]["properties"], b["messages"][0]["content"]
    if "scores" in props:
        rep = user.split("<報告>")[1]
        line = next((x.strip() for x in rep.splitlines() if len(x.strip()) > 14 and not x.startswith(("#", ">", "|"))), rep.strip()[:30])
        out = {"summary": "（模擬）結論有方向，但有一個數字找不到出處，先當參考就好。", "scores": {"claim": 4, "evidence": 2, "context": 3, "counter": 2, "logic": 4, "useful": 3},
               "good": "（模擬）一開始就講清楚看法。", "issues": [{"quote": line[:30], "kind": "無法查證", "problem": "（模擬）這句的依據在資料裡找不到。", "fix": "（模擬）寫出數字來自哪一份資料。"},
                                                    {"quote": "報告裡沒有這句話喔", "kind": "其他", "problem": "x", "fix": "x"}],
               "lessons": [{"text": "每個數字後面都寫出它來自哪一段資料", "same_as": 0}, {"text": "結論前先寫出一個代表自己看錯的價位或指標", "same_as": 0}]}
        for x in user.split("<已有的通則>")[1].split("</已有的通則>")[0].splitlines():
            for le in out["lessons"]:
                if le["text"] in x:
                    le["same_as"] = int(x.split(".")[0])
    elif "rules" in props:
        out = {"rules": [{"do": "每個數字後面寫出來自哪一段資料", "check": "有沒有找不到出處的數字"}, {"do": "寫出一個代表自己看錯的指標", "check": "有沒有反方"}],
               "bad": "某公司營收很好。", "good": "某公司營收年增 X%（月營收資料），高於前一期的 Y%。"}
    else:
        jia = user.split("<甲>")[1].split("</甲>")[0]
        out = {"reason": "（模擬）甲有寫出數字的來源，乙沒有。" if "出處" in jia else "（模擬）乙有寫出數字的來源，甲沒有。", "winner": "甲" if "出處" in jia else "乙"}
    return {"content": [{"type": "thinking", "thinking": ""}, {"type": "text", "text": json.dumps(out, ensure_ascii=False)}], "stop_reason": "end_turn",
            "usage": {"input_tokens": len(user), "output_tokens": 900}}


def answer(messages, json_mode=False):
    full = " ".join(str(m.get("content", "")) for m in messages)
    text = full[-4000:]
    if "寫出這次分析的最後結論" in full:
        return "（模擬）結論：先觀察。" + ("營收年增 12%（出處：月營收資料）。" if "寫作技能，請照做" in full else "營收很好。")
    if "看懂「買賣時機測試」" in full:
        return json.dumps({"summary": "（模擬）像一直換車道，不一定比待在同一條車道快。", "luck": "（模擬）幾千個人猜銅板，一定有人連對十次。", "exam": "（模擬）換一張沒看過的考卷，成績就不一樣了。", "remind": "（模擬）第一名常常只是運氣最好的那個。"}, ensure_ascii=False)
    if "看懂「策略進化」" in full:
        return json.dumps({"summary": "（模擬）像學生考試，一次只改一個讀書方法。", "change": "（模擬）這次拿掉一條規則，成績沒有變差。", "remind": "（模擬）被退回很多次是正常的。"}, ensure_ascii=False)
    if "\n已經試過的新指標" in full:
        seq = [{"name": "便宜又有量", "expr": "收盤價 / ma(收盤價, 20)", "higher": True, "why": "（模擬）最近漲得比較多。"}, {"name": "走得穩的強勢股", "expr": "pct(收盤價, 60) / std(pct(收盤價, 1), 60)", "higher": True, "why": "（模擬）漲得多、又不會大起大落的股票。"},
               {"name": "量縮回檔", "expr": "ma(成交量, 5) / ma(成交量, 60)", "higher": False, "why": "（模擬）最近比較沒有人買賣。"}]
        return json.dumps(seq[full.count("：沒過（") % len(seq)] if "：過了" not in full else seq[2], ensure_ascii=False)
    if "一次只改一個地方" in full:
        seq = [{"op": "add_condition", "value": "收盤價 > ma(收盤價, 120)", "why": "（模擬）只買長期往上走的股票。"}, {"op": "rebalance", "value": "W", "why": "（模擬）換得勤一點，比較跟得上變化。"},
               {"op": "remove_condition", "index": 0, "why": "（模擬）規則越少，越不容易只是背答案。"}, {"op": "top_n", "value": 15, "why": "（模擬）多買幾檔，風險比較分散。"}]
        return json.dumps(seq[sum(full.count(x) for x in ("：沒過", "：過了")) % len(seq)], ensure_ascii=False)
    if "台股量化研究助理" in full:
        bad = "這個 JSON 有錯" not in full and "測試重試" in full
        return json.dumps({"name": "營收成長＋投信買超（模擬）", "description": "（模擬）",
                           "conditions": ["營收年增率 > 15", "rise(月營收, 2)" if not bad else "不存在的欄位 > 1",
                                          "sum(投信買賣超, 10) > 0", "本益比 < 25"],
                           "rank": "營收年增率", "ascending": False, "top_n": 10, "rebalance": "revenue", "stop_loss": 0.1,
                           "explanation": "（模擬）把「營收連續成長」寫成營收年增率>15 且連 2 個月成長，投信最近在買用 10 日買超加總>0，本益比低於 25。"},
                          ensure_ascii=False)
    if "看懂 beta" in full:
        return json.dumps({"summary": "（模擬）大盤像一台公車，這檔像站在車尾的乘客，車一晃它晃得更大。", "market": "（模擬）不是每次晃動都是公車造成的，也有自己站不穩的時候。",
                           "updown": "（模擬）看它在上坡和下坡是不是一樣黏著公車。", "trend": "（模擬）和一年前比，黏公車的程度有沒有變。", "crash": "（模擬）緊急煞車那幾天，它平均往前撲多遠。",
                           "methods": "（模擬）換幾把尺去量，結果差不多就比較放心。", "remind": "（模擬）beta 高不代表一定會漲，只代表晃得大。"}, ensure_ascii=False)
    if "回到過去」練習" in full:
        return json.dumps({"summary": "（模擬）那天看起來像站在霧裡的岔路口，走過去才知道哪條是下坡。", "rules": "（模擬）四種做法像四個不同的煞車習慣，這次剛好有人煞得早、有人煞得晚。",
                           "all": "（模擬）把每一天都試過一遍，差別就沒有這次看起來那麼大。", "remind": "（模擬）猜對一次不代表會猜，多練幾次再看比例。"}, ensure_ascii=False)
    if "整理成每日摘要" in full:
        return json.dumps({"headline": "（模擬）今天最重要的是台積電核准了新的資本支出。", "points": [
            {"text": "（模擬）台積電董事會核准資本支出 200 億美元，也就是準備花錢蓋廠、買設備。", "why": "（模擬）台積電佔台股大盤很重，但一次董事會決議不會改變長期投資的做法。", "ids": [1]},
            {"text": "（模擬）建議你逢低買進。", "why": "", "ids": [1]}]}, ensure_ascii=False)
    if "看懂「市場健康度」" in full:
        return json.dumps({"summary": "（模擬）指數像班上前三名的平均，健康度是看全班有多少人及格。", "today": "（模擬）今天舉手的人和沒舉手的人各有多少。", "ma": "（模擬）多數人有沒有比自己平常的成績好。",
                           "high": "（模擬）破個人紀錄的人多不多。", "div": "（模擬）前三名和其他人有沒有一起進步。", "remind": "（模擬）及格的人多，不代表下次考試也會好。"}, ensure_ascii=False)
    if "看懂「趨勢樣板選股」" in full:
        return json.dumps({"summary": "（模擬）像在找已經跑在前面、而且步伐穩定的跑者。", "rules": "（模擬）短、中、長期都往上，還要跑得比多數人快。", "risk": "（模擬）大家突然一起往回跑時，跑在前面的人常常摔得比較重。",
                           "remind": "（模擬）過去跑得快，不代表接下來也會。"}, ensure_ascii=False)
    if "看懂「定期定額複利試算」" in full:
        return json.dumps({"summary": "（模擬）像種樹：前面幾年看起來沒什麼動靜，越後面長得越快。", "compound": "（模擬）賺到的錢也會繼續幫你賺錢，所以後段比前段快。", "range": "（模擬）同樣的投法，運氣好壞會差很多。",
                           "drop": "（模擬）中間一定會遇到大跌，要先想好自己撐不撐得住。", "late": "（模擬）晚開始，少掉的是長得最快的那幾年。", "remind": "（模擬）年報酬是你自己假設的，不是保證。"}, ensure_ascii=False)
    if "看懂「事件研究」" in full:
        return json.dumps({"summary": "（模擬）像每次颱風預報那天，大家都很緊張，但風往哪邊吹不一定。", "shake": "（模擬）晃得大，是上下都晃，不代表會往上。", "drop": "（模擬）摔一跤之後，有時馬上站起來，有時再摔一次。",
                           "remind": "（模擬）建議你在開會前先賣出。"}, ensure_ascii=False)
    if "看懂「月份規律」" in full:
        return json.dumps({"summary": "（模擬）像班上每次考試都有第一名，但不一定是他特別厲害。", "luck": "（模擬）丟 12 次骰子，一定會有一次最大。", "skip": "（模擬）躲開了跌，也躲開了漲。", "remind": "（模擬）月份不會自己讓股價漲跌。"}, ensure_ascii=False)
    if "看懂「ETF 比較」" in full:
        return json.dumps({"summary": "（模擬）像幾個人同一天出發跑步，看誰跑得遠，也看誰中途跌倒最痛。", "yield": "（模擬）配息像從自己的存錢筒拿錢出來，拿得多不代表存得多。", "drop": "（模擬）中途跌得深，就像坐到一半突然急墜的雲霄飛車。", "basket": "（模擬）三個籃子如果綁在同一台車上，翻車時還是一起翻。",
                           "remind": "（模擬）殖利率高不等於賺得多。"}, ensure_ascii=False)
    if "看懂「今天的一頁總覽」" in full:
        return json.dumps({"summary": "（模擬）像出門前看一眼鏡子，今天沒有什麼特別要處理的。", "market": "（模擬）有的漲有的跌，像平常的菜市場。", "calendar": "（模擬）接下來幾天有人要發獎金。", "remind": "（模擬）沒事的日子不用硬要做什麼。"}, ensure_ascii=False)
    if "看懂「財報與除息行事曆」" in full:
        return json.dumps({"summary": "（模擬）像看學校行事曆，先知道哪天考試、哪天發獎金。", "ex": "（模擬）配息像把口袋裡的錢換到另一個口袋。", "earn": "（模擬）財報日像發成績單，考得好也可能有人失望。", "macro": "（模擬）有些日子全班都會受影響。",
                           "remind": "（模擬）除息不是多賺錢。"}, ensure_ascii=False)
    if "看懂「動能輪動測試」" in full:
        return json.dumps({"summary": "（模擬）像每個月都改幫跑第一的選手加油，有時候剛好換到快沒力的。", "luck": "（模擬）閉著眼睛挑，也常常有差不多的成績。", "peek": "（模擬）像看完比賽才說自己早就知道誰會贏。", "remind": "（模擬）回測很漂亮，不代表當年真的做得到。"}, ensure_ascii=False)
    if "看懂「開倉線與停損線」" in full:
        return json.dumps({"summary": "（模擬）像先說好過了哪個路口才繼續走，走錯了在哪裡回頭。", "entry": "（模擬）過了這個門檻才算數。", "stop": "（模擬）先想好在哪裡認錯，比較不會越陷越深。", "risk": "（模擬）兩條線離得越遠，錯一次就越痛。", "record": "（模擬）翻以前的紀錄，沒有比較厲害。", "remind": "（模擬）過了門檻，也常常又退回來。"}, ensure_ascii=False)
    for name, keys in (("真的有分散嗎", "summary count like common risk bad remind"), ("大跌有多常見", "summary why range remind"), ("去年冠軍，今年呢", "summary luck remind")):
        if f"看懂「{name}」" in full:
            return json.dumps({k: "（模擬）這裡會用生活例子說明這一段在講什麼。" for k in keys.split()}, ensure_ascii=False)
    if "看懂「選擇權牆」" in full:
        return json.dumps({"summary": "（模擬）像看大家約在哪幾個路口見面，人多的路口走起來比較慢。", "call": "（模擬）上面這個價位約了最多人。", "put": "（模擬）下面這個價位也約了很多人。", "ratio": "（模擬）有人是押注，有人只是買保險。", "expiry": "（模擬）約定的日子一過，人就散了。",
                           "record": "（模擬）紀錄還太短，先不要下結論。", "remind": "（模擬）塞車的路口還是開得過去。"}, ensure_ascii=False)
    if "看懂「美債比較」" in full:
        return json.dumps({"summary": "（模擬）美國政府借錢，借越久通常要付越多利息。", "curve": "（模擬）長的比短的高一點，是常見的樣子。", "change": "（模擬）和上個月差不多。", "risk": "（模擬）年期越長，利率一動，價格晃得越大。",
                           "etf": "（模擬）長天期的 ETF 以前跌得比較深。", "remind": "（模擬）殖利率上升，債券價格是下跌的。"}, ensure_ascii=False)
    if "看懂「分段分價量」" in full:
        return json.dumps({"summary": "（模擬）把走勢切成一段一段，看每段大家在哪裡買賣最多。", "now": "（模擬）現在這段還沒走完，轉折點要事後才確認。", "up": "（模擬）上面這個價位以前很多人買過。",
                           "down": "（模擬）下面這個價位也是。", "record": "（模擬）以前回到那裡，看不出和平常有差。", "remind": "（模擬）線畫得準，是因為事後才畫。"}, ensure_ascii=False)
    if "看懂「分價量」" in full:
        return json.dumps({"summary": "（模擬）像統計一家便當店，哪個價錢賣出去最多個。", "poc": "（模擬）最多人在這個價錢掏錢。", "area": "（模擬）大部分的買賣都擠在這一段。", "over": "（模擬）有些人買得比現在貴，但不知道他們賣掉了沒有。",
                           "up": "（模擬）上面有一群人在等。", "down": "（模擬）建議你在這裡買進。", "record": "（模擬）翻以前的紀錄，看不出特別容易撐住。", "remind": "（模擬）地板是紙做的，有時會破。"}, ensure_ascii=False)
    if "看懂「走勢疊圖」" in full:
        return json.dumps({"summary": "（模擬）像幾個人同時起跑，看誰現在跑在前面。", "gap": "（模擬）前面的人和後面的人差了一段。", "sync": "（模擬）有些人的腳步幾乎一樣。", "record": "（模擬）現在跑在前面，不代表下一圈還是。",
                           "remind": "（模擬）換一個起跑點，名次可能就不一樣。"}, ensure_ascii=False)
    if "看懂「加密市場溫度」" in full:
        return json.dumps({"summary": "（模擬）像量體溫，只知道現在燒不燒，不知道明天會怎樣。", "fng": "（模擬）分數越高，大家越興奮。", "own": "（模擬）同一個班上，每個人的心情也不一樣。", "funding": "（模擬）人多的那一邊要付過路費給另一邊。", "oi": "（模擬）桌上還沒結清的賭注有多少。",
                           "remind": "（模擬）大家害怕，不代表一定會反彈。"}, ensure_ascii=False)
    if "看懂「巨鯨監控」" in full:
        return json.dumps({"summary": "（模擬）像看池塘裡的大魚現在比較靠哪一邊。", "coins": "（模擬）不同的幣，大魚的方向不一樣。", "near": "（模擬）有些人站在懸崖邊，價格再動一點就會被強制賣掉。", "remind": "（模擬）大魚可能在另一個池塘押了反方向。"}, ensure_ascii=False)
    if "看懂「現貨淨流入」" in full:
        return json.dumps({"summary": "（模擬）像菜市場裡，搶著買的人和急著賣的人誰比較多。", "coin": "（模擬）今天搶著買，不代表整個月都這樣。", "record": "（模擬）這週人多，猜不到下週。", "remind": "（模擬）有人買就有人賣，不是真的有錢跑進來。"}, ensure_ascii=False)
    if "看懂「經濟溫度」" in full:
        return json.dumps({"summary": "（模擬）經濟像一台車，現在車速正常，油還夠。", "head": "（模擬）綜合分數像儀表板上的時速。", "growth": "（模擬）大家賺的錢還在變多。", "inflation": "（模擬）東西還在變貴，只是速度不同。", "jobs": "（模擬）找工作的難度。",
                           "rates": "（模擬）借錢的價格。", "money": "（模擬）身邊能動用的錢多不多。", "remind": "（模擬）經濟好，不代表股市一定會漲。"}, ensure_ascii=False)
    if "看懂「策略可信度檢查」" in full:
        return json.dumps({"summary": "（模擬）像一個學生考古題考得很好，現在要看他是真的懂，還是背答案。", "luck": "（模擬）閉著眼睛選，有時也會選對。", "change": "（模擬）題目換個數字就不會，代表只是背起來。", "worst": "（模擬）運氣差的時候要先想好能不能承受。", "remind": "（模擬）考試過了，不代表以後每次都考得好。"}, ensure_ascii=False)
    if "看懂「市場天氣」" in full:
        return json.dumps({"summary": "（模擬）像出門前看窗外：現在有沒有下雨看得出來，等一下會不會下就不一定。", "past": "（模擬）以前同樣的天氣，後來有晴有雨。", "stop": "（模擬）下雨就不出門，也會錯過雨停之後的好天氣。", "remind": "（模擬）天氣說的是現在，不是預報。"}, ensure_ascii=False)
    if "看懂「籌碼溫度」" in full:
        return json.dumps({"summary": "（模擬）像看牌桌上的大玩家把籌碼推到哪一邊。", "who": "（模擬）大玩家的方向不一定一樣。", "pcr": "（模擬）買保險的人多不多。", "remind": "（模擬）大玩家放空，可能只是替手上的股票買保險。"}, ensure_ascii=False)
    if "看懂「法人買賣輪動」" in full:
        return json.dumps({"three": "（模擬）法人就像菜市場的大批發商，三句話是在說他們這幾天常逛哪幾攤。", "summary": "（模擬）越右邊，大批發商買得越多。", "lead": "（模擬）不但在買，還越買越多。", "weak": "（模擬）還在買，但手慢下來了。",
                           "lag": "（模擬）正在出清，而且越出越多。", "impr": "（模擬）還在賣，但沒那麼急了。", "remind": "（模擬）大批發商也會看走眼，跟著買不一定會賺。"}, ensure_ascii=False)
    if "看懂「產業輪動圖」" in full:
        return json.dumps({"summary": "（模擬）把產業想成一群跑者，橫的看誰跑在前面，直的看誰正在加速。", "lead": "（模擬）跑在前面，而且還在加速。", "impr": "（模擬）還在後面，但腳步變快了。",
                           "weak": "（模擬）還在前面，但開始喘了。", "lag": "（模擬）落在後面，也還沒加速。", "remind": "（模擬）現在跑在前面，不代表下個月還會在前面。"}, ensure_ascii=False)
    if "看懂 K 值" in full:
        return json.dumps({"summary": "（模擬）K 值像電梯的樓層，只看最近 9 天這棟樓，不管整條街。", "zone": "（模擬）現在在偏上面的樓層，但還沒到頂樓。", "cross": "（模擬）K 是走得快的人，D 是慢慢跟的人。",
                           "stay": "（模擬）電梯有時會在同一層停很久。", "wait40": "（模擬）等電梯下來有時會等到，有時它就直接上去了。", "wait20": "（模擬）要等到更低的樓層，得等更久。",
                           "remind": "（模擬）K 值低不代表便宜，只代表比最近 9 天低。"}, ensure_ascii=False)
    if "看懂 EMA" in full:
        return json.dumps({"summary": "（模擬）幾條線像不同速度的跑者，現在看誰跑在前面。", "order": "（模擬）快的在前、慢的在後，隊形很整齊。", "slope": "（模擬）看每個人是在上坡還是下坡。",
                           "gap": "（模擬）股價像被橡皮筋綁在平均線上，拉遠了會有拉力。", "cross": "（模擬）快跑者追過慢跑者的那一刻，就叫交叉。", "spread": "（模擬）大家擠在一起，還看不出誰會領先。",
                           "remind": "（模擬）線是跟著股價走的，不是股價跟著線走。"}, ensure_ascii=False)
    if "完全沒有投資經驗的新手" in full:
        return json.dumps({"summary": "（模擬）五個指標像五個朋友在看同一場球賽，大家看法不完全一樣，先弄懂每個人在說什麼就好。",
                           "rsi": "（模擬）RSI 像體溫計，量的是最近漲得有多急。", "ema": "（模擬）兩條平均線像快慢兩個跑者，看誰跑在前面。",
                           "macd": "（模擬）MACD 看的是力道有沒有在變大，像踩油門還是放油門。", "vwap": "（模擬）VWAP 是大家的平均成本，像團購的平均價。",
                           "boll": "（模擬）布林通道像馬路的兩邊，路變窄代表最近很平靜。", "remind": "（模擬）五個一起偏多，也不代表一定會漲。"}, ensure_ascii=False)
    if json_mode or '"signal"' in text:
        return json.dumps({"signal": "bullish", "confidence": 72, "reasoning": "（模擬）護城河穩固、ROE 高，估值合理。"})
    if "What is the sentiment of this news" in text:
        return ["positive", "neutral", "negative"][len(text) % 3]
    if "[Positive Developments]" in text or "Prediction & Analysis" in text:
        return ("[Positive Developments]:\n1. 營收成長\n\n[Potential Concerns]:\n1. 估值偏高\n\n"
                "[Prediction & Analysis]\nPrediction: Up by 1-2%\nAnalysis: （模擬）短期動能偏多。")
    if "FINAL TRANSACTION PROPOSAL" in text or "Rating" in text or "rating" in text:
        return "<think>hidden</think>**Rating: Buy**\n\n（模擬）最終決策：買進。FINAL TRANSACTION PROPOSAL: **BUY**"
    return "<think>hidden</think>（模擬回答）這是 mock Ollama 產生的內容。Rating: Hold"


@app.get("/api/tags")
def tags():
    return {"models": [{"name": "qwen3:32b", "size": 17_000_000_000,
                        "details": {"parameter_size": "27B", "quantization_level": "Q4_K_M"}},
                       {"name": "qwen3-embedding:4b", "size": 2_500_000_000, "details": {"parameter_size": "4B"}}]}


@app.post("/api/chat")
async def chat(req: Request):
    b = await req.json()
    CALLS.append(b)
    out = answer(b["messages"], b.get("format") == "json")
    if b.get("stream"):
        def gen():
            for i in range(0, len(out), 6):
                yield json.dumps({"message": {"content": out[i:i + 6]}, "done": False}) + "\n"
                time.sleep(0.01)
            yield json.dumps({"message": {"content": ""}, "done": True}) + "\n"
        return StreamingResponse(gen(), media_type="application/x-ndjson")
    return {"message": {"role": "assistant", "content": out}, "done": True}


@app.post("/v1/chat/completions")
async def oai(req: Request):
    b = await req.json()
    CALLS.append(b)
    out = answer(b["messages"], (b.get("response_format") or {}).get("type") == "json_object")
    out = out.replace("<think>hidden</think>", "")
    if b.get("response_format", {}).get("type") == "json_schema" or b.get("tools") and any(
            t.get("function", {}).get("name", "").lower().startswith(("research", "trader", "portfolio", "rating"))
            for t in b.get("tools", [])):
        pass
    head = json.dumps(b.get("messages", [])[:1], ensure_ascii=False)
    finish = "stop"
    if os.environ.get("MOCK_LENGTH_FOR") and os.environ["MOCK_LENGTH_FOR"] in head:
        finish = "length"  # pretend the node hit max_tokens
    if os.environ.get("MOCK_SLOW_FOR") and os.environ["MOCK_SLOW_FOR"] in head:
        time.sleep(float(os.environ.get("MOCK_SLOW_SEC", "8")))
    return JSONResponse({"id": "x", "object": "chat.completion", "created": int(time.time()), "model": b["model"],
                         "choices": [{"index": 0, "finish_reason": finish,
                                      "message": {"role": "assistant", "content": out}}],
                         "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}})


@app.get("/stats")
def stats():
    return {"calls": len(CALLS)}


@app.get("/last")
def last():
    """Last request's system prompt (to check what context the terminal sent)."""
    if not CALLS:
        return {}
    msgs = CALLS[-1].get("messages", [])
    return {"system": next((m["content"] for m in msgs if m.get("role") == "system"), "")[:3000]}


@app.get("/calls")
def calls():
    """Per-call summary: tool names offered and whether the world block reached the prompt."""
    out = []
    for b in CALLS:
        text = json.dumps(b.get("messages", []), ensure_ascii=False)
        first = next((m.get("content") for m in b.get("messages", []) if isinstance(m.get("content"), str)), "") or ""
        out.append({"tools": [t.get("function", {}).get("name") for t in b.get("tools", []) or []],
                    "world": "God's Eye View" in text, "max_tokens": b.get("max_tokens"),
                    "max_completion_tokens": b.get("max_completion_tokens"), "head": first[:80]})
    return out
