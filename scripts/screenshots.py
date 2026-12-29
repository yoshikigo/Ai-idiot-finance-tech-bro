"""README 截圖：對一個「示範資料」模式的終端機（FT_FAKE_DATA=1）依序開各分頁並截圖到 docs/screenshots/。

  cd terminal && FT_FAKE_DATA=1 FT_DATA=$(mktemp -d) PYTHONPATH=../common python -m uvicorn app:app --port 8765 &
  curl -XPOST -H "x-ft: 1" localhost:8765/api/events/refresh
  python scripts/screenshots.py            # 全部；或指定檔名，例 09-macro-tw

各功能頁用「簡潔版面」（預設）截；01-overview 與 14-mobile 是「經典版面」（四格終端機）。
00-clean／17-validate／18-track 另外產生（要 AI 引擎或策略研究引擎），這支不動它們。
需要 playwright（pip install playwright && playwright install chromium）。會在示範資料庫建立 demo 帳號與示範持股。
"""
import asyncio
import os
import sys

from playwright.async_api import async_playwright

B = os.environ.get("FT_URL", "http://127.0.0.1:8765")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "docs", "screenshots") + "/"
LOGIN = """async () => { const H = {'content-type': 'application/json', 'x-ft': '1'};
  await fetch('/api/auth/register', {method: 'POST', headers: H, body: JSON.stringify({username: 'demo', password: 'demo-password-123'})});
  await fetch('/api/auth/login', {method: 'POST', headers: H, body: JSON.stringify({username: 'demo', password: 'demo-password-123'})}); }"""
SEED = """async () => {
  const H = {'content-type': 'application/json', 'x-ft': '1'};
  if ((await (await fetch('/api/me/holdings')).json()).rows.length) return 'exists';
  for (const x of [['2330.TW', 2000], ['0050.TW', 3000], ['00878.TW', 10000], ['2454.TW', 200], ['NVDA', 3]])
    await fetch('/api/me/holdings', {method: 'POST', headers: H, body: JSON.stringify({symbol: x[0], shares: x[1], cost: 1, opened: '2025-03-10'})});
  const f = {'2330.TW': 0.82, '0050.TW': 0.9, '00878.TW': 1.04, '2454.TW': 0.95, 'NVDA': 0.7};
  for (const r of (await (await fetch('/api/me/holdings')).json()).rows)
    await fetch('/api/me/holdings/' + r.id, {method: 'PUT', headers: H, body: JSON.stringify({symbol: r.symbol, shares: r.shares, cost: +(r.last * f[r.symbol]).toFixed(2), opened: '2025-03-10'})});
  for (const x of [['0050.TW', 5000, '6,16,26'], ['VOO', 3000, '6'], ['BTC-USD', 1000, '16']])
    await fetch('/api/me/dca', {method: 'POST', headers: H, body: JSON.stringify({symbol: x[0], amount: x[1], freq: 'monthly', days: x[2], start: '2023-01-01'})});
  const H1 = await (await fetch('/api/history?s=0050.TW&range=2y')).json(), H2 = await (await fetch('/api/history?s=NVDA&range=2y')).json();
  const T = [];
  [30, 95, 160, 210, 290, 350].forEach((k) => H1[k] && T.push([H1[k].time, '0050', '買', 300, H1[k].close, 20, 0].join(',')));
  if (H1[400]) T.push([H1[400].time, '0050', '賣', 500, H1[400].close, 20, 60].join(','));
  [60, 200].forEach((k) => H2[k] && T.push([H2[k].time, 'NVDA', '買', 2, H2[k].close, 1, 0].join(',')));
  await fetch('/api/me/trades/import', {method: 'POST', headers: H, body: JSON.stringify({text: T.join('\\n')})});
  return 'seeded'; }"""
PAGES = [("02-chart-events", "^TWII 走勢", 4000), ("03-etf", "ETF", 3000), ("04-etf-detail", "0056 ETF", 3500),
         ("05-focus", "焦點", 4000), ("06-supply-chain", "供應鏈 CoWoS", 3500), ("07-events", "大事", 3000),
         ("08-macro-us", "總經 NETLIQ", 4000), ("09-macro-tw", "台經 SIGNAL", 4000), ("10-twfx", "台幣 JPY", 4000),
         ("11-toolkit", "技術 2330", 4000), ("15-sectors-us", "產業 美股", 4000), ("16-sectors-tw", "產業 台股", 4000),
         ("12-holdings", "持股", 4500)]


async def cmd(pg, text, wait=2500):
    await pg.fill("#cmd", text)
    await pg.press("#cmd", "Enter")
    await pg.wait_for_timeout(wait)
    # a late search suggestion must not cover the page
    await pg.evaluate("document.getElementById('suggest').classList.add('hidden'); document.activeElement && document.activeElement.blur()")


async def layout(pg, name, wait=3500):
    await pg.evaluate(f"localStorage.setItem('ft.layout', '{name}')")
    await pg.reload()
    await pg.wait_for_timeout(wait)


async def main(only):
    want = lambda n: not only or n in only  # noqa: E731
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 1600, "height": 960}, color_scheme="dark")
        pg = await ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        await pg.goto(B + "/")
        await pg.wait_for_timeout(2000)
        await pg.evaluate(LOGIN)
        print("holdings:", await pg.evaluate(SEED))

        async def shot(page, name):
            await page.screenshot(path=OUT + name + ".png")
            print("shot", name, errs[-1:] if errs else "")

        # ---- 經典版面（四格）
        if want("01-overview"):
            await layout(pg, "classic")
            await pg.evaluate("toggleSide(false)")
            await cmd(pg, "1 台積電", 3500)
            await shot(pg, "01-overview")
        if want("14-mobile"):
            m = await b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, color_scheme="dark")
            mp = await m.new_page()
            await mp.goto(B + "/")
            await layout(mp, "classic")
            await shot(mp, "14-mobile")
            await m.close()

        # ---- 簡潔版面（預設）：各功能頁，右側 AI 收起讓頁面寬一點
        await layout(pg, "clean")
        await pg.evaluate("toggleSide(false)")
        for name, c, w in PAGES:
            if want(name):
                await cmd(pg, c, w)
                await shot(pg, name)
        if want("24-journal"):
            await cmd(pg, "持股", 4500)
            await pg.locator(".jr-sec").evaluate("e => e.scrollIntoView()")
            await pg.wait_for_timeout(500)
            await shot(pg, "24-journal")
        if want("25-ema"):
            await cmd(pg, "2330 走勢", 3000)
            await pg.get_by_text("指標 ▾").click()
            await pg.get_by_role("button", name="月季年", exact=True).click()
            await pg.mouse.click(5, 5)
            await pg.locator(".ema-slot .btn").click()
            await pg.wait_for_timeout(2500)
            await shot(pg, "25-ema")
            await pg.evaluate("localStorage.removeItem('ft.kInd'); localStorage.removeItem('ft.kEma')")
        if want("26-kd"):
            await cmd(pg, "0050 走勢", 4000)
            await pg.locator(".five[aria-label='K 值說明']").evaluate("e => e.scrollIntoView()")
            await pg.wait_for_timeout(500)
            await shot(pg, "26-kd")
        if want("27-time"):
            await pg.evaluate("setPane(0, { fn: 'TIME', sec: '2330.TW', tmD: '2024-08-05', tmDone: { d: '2024-08-05', g: null } })")
            await pg.wait_for_selector(".tm-res .btn")
            await pg.wait_for_timeout(1500)
            await shot(pg, "27-time")
        if want("28-rotation"):
            await cmd(pg, "輪動 美股", 5000)
            await shot(pg, "28-rotation")
        if want("45-vprofile"):
            await cmd(pg, "分價量 2330", 5000)
            await shot(pg, "45-vprofile")
            await pg.evaluate("S.panes[0].vp = false")
        if want("51-walls"):
            await cmd(pg, "選擇權牆 SPY", 5000)
            await shot(pg, "51-walls")
            await pg.evaluate("S.panes[0].wall = false")
        if want("53-boxline"):
            await cmd(pg, "開倉 2330", 5000)
            await shot(pg, "53-boxline")
            await pg.evaluate("S.panes[0].box = false")
        if want("46-overlay"):
            await cmd(pg, "疊圖 2330 0050 含息大盤 NVDA", 6000)
            await shot(pg, "46-overlay")
            await pg.evaluate("S.panes[0].cmp = ''")
        if want("33-etfcmp"):
            await cmd(pg, "ETF比較 0050 0056 00878 VOO", 5000)
            await shot(pg, "33-etfcmp")
        if want("34-cryptomood"):
            await cmd(pg, "加密", 5000)
            await pg.locator("[aria-label='加密市場溫度']").evaluate("e => e.scrollIntoView()")
            await pg.wait_for_timeout(500)
            await shot(pg, "34-cryptomood")
        if want("43-whales"):
            await cmd(pg, "巨鯨", 4000)
            await shot(pg, "43-whales")
        if want("44-spotflow"):
            await cmd(pg, "現貨流入", 4000)
            await shot(pg, "44-spotflow")
        if want("42-terms"):
            await cmd(pg, "名詞 殖利率", 2500)
            await shot(pg, "42-terms")
        if want("41-weather"):
            await cmd(pg, "市場天氣", 5000)
            await shot(pg, "41-weather")
        if want("40-flow"):
            await cmd(pg, "法人輪動", 6000)
            await shot(pg, "40-flow")
        if want("39-pattern"):
            await cmd(pg, "歷史規律 0050", 5000)
            await shot(pg, "39-pattern")
        if want("38-chips"):
            await cmd(pg, "籌碼溫度 台股", 5000)
            await shot(pg, "38-chips")
        if want("50-timing"):
            await cmd(pg, "時機 0050", 3000)
            await pg.wait_for_selector(".wh-map", timeout=90000)
            await pg.wait_for_timeout(1500)
            await shot(pg, "50-timing")
        for nm, q, sel in (("54-terms", "名詞 回撤", ".tg-play"), ("55-diverse", "分散 2330 0050 VOO NVDA GLD", ".dv-dots"), ("56-crash", "大跌 SPY", ".tf"), ("57-betsim", "下注", ".bs-cv"), ("58-champ", "去年冠軍", ".tf")):
            if want(nm):
                await cmd(pg, q, 2500)
                await pg.wait_for_selector(sel, timeout=60000)
                await pg.wait_for_timeout(900)
                if nm == "54-terms":
                    await pg.locator(".tg-next").click()
                    await pg.locator(".tg-next").click()
                    await pg.wait_for_timeout(500)
                await shot(pg, nm)
        if want("52-momo"):
            await cmd(pg, "動能輪動", 3000)
            await pg.wait_for_selector(".mo-l", timeout=60000)
            await pg.wait_for_timeout(1500)
            await shot(pg, "52-momo")
        if want("48-home"):
            await cmd(pg, "今天", 8000)
            await shot(pg, "48-home")
        if want("47-calendar"):
            await cmd(pg, "行事曆", 6000)
            await shot(pg, "47-calendar")
        if want("36-alerts"):
            await pg.evaluate("""async () => { const H = {'content-type': 'application/json', 'x-ft': '1'};
              for (const x of [['0050', 'below', 40], ['2330', 'ma_down', 240], ['NVDA', 'move', 8]])
                await fetch('/api/alerts/price', {method: 'POST', headers: H, body: JSON.stringify({s: x[0], kind: x[1], v: x[2]})}); }""")
            await cmd(pg, "手機提醒", 5000)
            await shot(pg, "36-alerts")
        if want("35-econtemp"):
            await cmd(pg, "台灣經濟", 5000)
            await shot(pg, "35-econtemp")
        if want("32-digest"):
            await cmd(pg, "每日摘要", 1500)
            await pg.get_by_role("button", name="現在整理今天的摘要").click()
            await pg.wait_for_selector(".dg-pts", timeout=60000)
            await pg.wait_for_timeout(500)
            await shot(pg, "32-digest")
        # 這兩張要先啟動 research 引擎（示範資料）
        if want("30-breadth"):
            await cmd(pg, "市場健康度", 6000)
            await shot(pg, "30-breadth")
        if want("31-trend"):
            await cmd(pg, "趨勢選股 2330", 6000)
            await shot(pg, "31-trend")
        if want("29-compound"):
            await cmd(pg, "複利預測", 1500)
            await pg.locator(".cp-f input").nth(6).fill("3000000")
            await pg.wait_for_selector("text=達成機率")
            await pg.wait_for_timeout(800)
            await shot(pg, "29-compound")
        if want("61-segvol"):
            await cmd(pg, "分段 2330", 5000)
            await shot(pg, "61-segvol")
        if want("60-kdcross"):
            await cmd(pg, "KD 2330", 5000)
            await shot(pg, "60-kdcross")
        if want("23-five"):
            await cmd(pg, "2330 走勢", 4000)
            await pg.locator(".five[aria-label='五指標判讀'] .btn").click()
            await pg.wait_for_timeout(2500)
            await pg.locator(".five[aria-label='五指標判讀']").evaluate("e => e.scrollIntoView()")
            await pg.wait_for_timeout(500)
            await shot(pg, "23-five")
        if want("13-dca"):
            await cmd(pg, "定期定額 0050, VOO, BTC-USD", 1500)
            btn = pg.locator("text=開始回測")
            if await btn.count():
                await btn.first.click()
            await pg.wait_for_timeout(5000)
            await shot(pg, "13-dca")
        if want("00-clean-mobile"):
            m = await b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, color_scheme="dark")
            mp = await m.new_page()
            await mp.goto(B + "/")
            await layout(mp, "clean")
            await mp.evaluate("run('2330')")
            await mp.wait_for_timeout(3500)
            await shot(mp, "00-clean-mobile")
            await m.close()
        if want("22-light"):  # 簡潔版面跟隨系統的淺色外觀
            lc = await b.new_context(viewport={"width": 1600, "height": 960}, color_scheme="light")
            lp = await lc.new_page()
            await lp.goto(B + "/")
            await lp.evaluate(LOGIN)
            await layout(lp, "clean")
            await lp.evaluate("toggleSide(false)")
            await cmd(lp, "2330", 4500)
            await shot(lp, "22-light")
            await lc.close()
        print("errors:", errs)
        await b.close()

if __name__ == "__main__":
    asyncio.run(main(sys.argv[1:]))
