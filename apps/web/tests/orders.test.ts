import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

import type { FollowedStrategy } from "../lib/data.ts"
import { localTime } from "../lib/prices/session.ts"
import { BoardSchema, IdeasSchema, type BoardStrategy, type FundTrading, type Market, type Trade } from "../lib/schemas.ts"
import { KEYS, STRATEGIES } from "../lib/strategies.ts"
import { captionOf, wordsOf, type Card } from "../lib/telegram/card.ts"
import { nextBell, ordersCard } from "../lib/telegram/orders.ts"
import { pricedBy, type Past, type Pasts } from "../lib/trade.ts"

/** What there is to order next, as the room is told it before an open and before a close. */
const file = (name: string) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), "utf8"))
const board = BoardSchema.parse(file("strategies")), ideas = IdeasSchema.parse(file("ideas")), followed = KEYS.map((key) => ({ key, ...STRATEGIES[key], ...ideas.strategies[key] })) as FollowedStrategy[]
const at = (moment: string) => new Date(`${moment}:00+09:00`), both = (card: Card) => `${wordsOf(card)}\n${captionOf(card)}`, cells = (card: Card) => card.blocks.flatMap((b) => (b.kind === "sheet" ? [(b.heads ?? []).join("|"), ...b.rows.map((row) => ("cells" in row ? row.cells.map((c) => c.text).join("|") : `# ${row.group}`))] : []))
const pairs = (card: Card) => card.blocks.flatMap((b) => (b.kind === "pairs" ? b.pairs.map((p) => `${p.label}: ${p.text}`) : []))

const FUND = { market: "KR" as const, ticker: "A", name: "가" }, OTHER = { ...FUND, ticker: "B", name: "나" }, held = (fund: string) => [{ fund, since: "2026-12-28", take: null, until: null }]
const plain: FundTrading = { as_of: "2026-12-28", funds: [FUND], sells: "open", late: null, weekdays: [1, 2, 3, 4], range: null, keep: null, average: null, opens: null, lines: null, parts: null, held: held("A"), orders: [], trades: [], also: [], until: "2026-12-24" }
const made = (name: string, trade: Partial<FundTrading>): BoardStrategy => ({ ...board.strategies.find((s) => s.trade && s.beside === "KR")!, key: `${name}-kr`, name, title: `한국 ${name}`, trade: { ...plain, ...trade } })
const night = made("밤", {}), gap = made("갭", { keep: 1 }), weak = made("저가", { sells: "close", weekdays: [], range: [0.2, 0.8], funds: [FUND, OTHER], held: [] })
const morning = made("아침", { sells: "close", weekdays: [], funds: [FUND, OTHER], held: [], opens: [{ fund: "A", usual: 0.1, per: 2, edge: 1.5 }, { fund: "B", usual: 0, per: -1, edge: 0.8 }] })
const trend = made("추세", { sells: "close", late: "open", weekdays: [], average: { name: "지수", days: 200, gap: 1 }, held: [], orders: [{ side: "buy", fund: "A" }] })
const past = (last: string, rows: Record<string, [number, number, number, number]>): Past => ({ bars: new Map(Object.entries(rows).map(([day, [open, high, low, close]]) => [day, { open, high, low, close }] as const)), price: Object.values(rows).at(-1)![3], at: at(last).getTime() })
const DAY: [number, number, number, number] = [4000, 4000, 4000, 4000], york = past("2026-12-29T06:05", { "2026-12-24": [5000, 5000, 5000, 5000], "2026-12-28": [5050, 5050, 5050, 5050] })
const evening = past("2026-12-28T15:30", { "2026-12-28": DAY }), other = past("2026-12-28T15:30", { "2026-12-28": [2000, 2000, 2000, 2000] })
const show = (list: BoardStrategy[], moment: string, pasts: Pasts, following: FollowedStrategy[] = []) => ordersCard("KR", list, following, pasts, at(moment))
/** One of the followed, as it stands on an evening. */
const following = (key: "top3" | "dual", as_of: string, next: string, trades: Partial<Trade>[] = []): FollowedStrategy => ({ ...followed.find((s) => s.key === key)!, as_of, next, trades: trades.map((t) => ({ market: "KR", day: "2026-12-29", lines: [""], sell: [], less: [], buy: [], more: [], keep: [], funds: null, ...t })) }) as FollowedStrategy

test("the next open or close of a market, over the night, a holiday and an opening an hour later", () => {
  const next = (market: Market, moment: string) => { const { day, time } = nextBell(market, at(moment)), seoul = localTime("KR", new Date(time)); return `${day.slice(5)} ${seoul.day.slice(5)} ${String(Math.floor(seoul.minute / 60)).padStart(2, "0")}:${String(seoul.minute % 60).padStart(2, "0")}` }
  assert.deepEqual(["2026-12-28T08:40", "2026-12-28T09:00", "2026-12-28T15:29", "2026-12-28T15:30", "2026-12-30T15:30"].map((moment) => next("KR", moment)), ["12-28 12-28 09:00", "12-28 12-28 15:30", "12-28 12-28 15:30", "12-29 12-29 09:00", "01-04 01-04 10:00"])
  assert.deepEqual(["2026-12-28T08:40", "2026-12-29T01:00", "2026-12-29T06:00"].map((moment) => next("US", moment)), ["12-28 12-28 23:30", "12-28 12-29 06:00", "12-29 12-29 23:30"])
})

test("before the open stands what the expected price has to reach, beside the last close, and nothing of the close", () => {
  // New York made 1%: A opens 0.1 + 2 x 1 = 2.1% up as a rule, and is bought from 1.5 over that on.
  const card = show([night, morning, gap], "2026-12-29T08:40", { A: evening, B: other, SP500: york })
  assert.deepEqual([card.title, card.stamp], ["국내 시가 주문", "12.29(화) 09:00"])
  assert.deepEqual(cells(card), ["|예상 체결가|12.28 종가|", "# 밤", "가|시장가|₩4,000|매도", "# 아침", "가|₩4,145 이상|₩4,000|매수", "나|₩2,000 이상|₩2,000|매수", "# 갭", "가|₩4,040 이하|₩4,000|매도"])
  assert.equal(captionOf(card), "KR OPEN 12.29 TUE 09:00 KST\n밤\nSELL 가\n아침\nBUY 가 IF OPEN ≥ ₩4,145\nBUY 나 IF OPEN ≥ ₩2,000\n갭\nSELL 가 IF OPEN ≤ ₩4,040")
  // Before New York has closed, or without its price, the condition is in words, and needs the room of the last price.
  assert.deepEqual(cells(show([morning], "2026-12-29T00:30", { A: evening, B: other })), ["|조건|", "# 아침", "가|상승률 > S&P × 2.0 + 1.6%|매수", "나|상승률 > S&P × -1.0 + 0.8%|매수"])
  assert.deepEqual(cells(show([night], "2026-12-29T08:40", { A: evening })), ["|주문가|12.28 종가|", "# 밤", "가|시장가|₩4,000|매도"])
})

test("before the close stands the price of the order, with the hour of the last price, and which of two is lower now", () => {
  const today = (rows: [number, number, number, number], before = DAY) => past("2026-12-29T14:41", { "2026-12-28": before, "2026-12-29": rows })
  const pasts: Pasts = { A: today([4100, 4200, 4000, 4030]), B: today([2000, 2100, 2000, 2010], [2000, 2000, 2000, 2000]), SP500: york }
  const card = show([weak, night, gap], "2026-12-29T15:05", pasts)
  assert.deepEqual([card.title, card.stamp], ["국내 종가 주문", "12.29(화) 15:30"])
  assert.deepEqual(cells(card), ["|지정가|14:41 시세|", "# 저가", "가|₩4,035 이하|₩4,030|매수", "나|₩2,015 이하|₩2,010|매수", "# 밤", "가|시장가|₩4,030|매수"], "what opened high is kept, and has no order")
  assert.deepEqual(pairs(card), ["둘 다 해당하면: 더 낮게 마감한 쪽만 매수, 지금은 나"])
  // What was bought at the open is sold; where that did not open high enough, there is nothing to order.
  const bought = { ...pasts, A: today([4145, 4200, 4100, 4190]), B: today([1990, 2100, 1990, 2010], [2000, 2000, 2000, 2000]) }
  assert.deepEqual(cells(show([morning], "2026-12-29T15:05", bought)), ["|주문가|14:41 시세|", "# 아침", "가|시장가|₩4,190|매도"])
  // Without any price it is said in words.
  assert.deepEqual(cells(show([weak, morning, gap], "2026-12-29T15:05", {})), ["|조건|", "# 저가", "가|저가권(하위 20%) 마감 시|매수", "나|저가권(하위 20%) 마감 시|매수", "# 아침", "매수한 ETF|시가 매수 시|매도", "# 갭", "가|시가 매도 시|매수"])
})

test("an open without an order is passed over for the close that has one, and a day without any says so", () => {
  const idle = made("쉼", { sells: "close", late: "open", weekdays: [], held: [], orders: [] })
  assert.deepEqual([show([idle, { ...weak }], "2026-12-29T08:40", { A: evening, B: other }).stamp, cells(show([trend, idle], "2026-12-29T08:40", { A: evening }))], ["12.29(화) 15:30", ["|주문가|12.28 종가|", "# 추세", "가|시장가|₩4,000|매수"]])
  const none = show([idle], "2026-12-29T08:40", { A: evening })
  assert.deepEqual([none.stamp, both(none).includes("주문 없음"), none.caption], ["12.29(화) 09:00", true, ["KR OPEN 12.29 TUE 09:00 KST", "NO ORDERS"]])
})

test("orders that have not come are named, first with the evening that brings them and then as late, and never pass for none", () => {
  const waits = (moment: string) => { const card = show([night, trend], moment, { A: evening }); return [cells(card).slice(1), pairs(card), captionOf(card).split("\n").at(-1)] }
  // What the close of the 29th brings is known in the evening; by the next morning it is late.
  assert.deepEqual(waits("2026-12-29T16:00"), [["# 밤", "가|시장가|₩4,000|매도"], ["12.29(화) 저녁 갱신: 추세"], "추세: UPDATE 12.29 TUE EVENING"])
  assert.deepEqual(waits("2026-12-30T08:40"), [["# 밤", "가|시장가|₩4,000|매도"], ["갱신 지연: 추세"], "추세: UPDATE LATE, TRADES POSSIBLE"])
  const alone = show([trend], "2026-12-30T08:40", {})
  assert.ok(!/주문 없음|NO ORDERS/.test(both(alone)) && pairs(alone).join() === "갱신 지연: 추세", both(alone))
  // One that orders only at the close is not missed before an open.
  assert.deepEqual(pairs(show([night, weak], "2026-12-29T18:00", { A: evening })), [])
})

test("what the followed strategies trade at the same open stands with it, and one whose decision is still to come is named", () => {
  const dual = following("dual", "2026-12-28", "2027-01-29", [{ sell: ["1"], buy: ["2", "3"], keep: ["4"], funds: [40, 30] }, { market: "US", buy: ["5"] }]), card = show([night], "2026-12-29T08:40", { A: evening }, [dual])
  assert.deepEqual([cells(card).slice(1), pairs(card)], [["# 밤", "가|시장가|₩4,000|매도"], ["듀얼 모멘텀 매도: 1", "듀얼 모멘텀 매수: 2, 3", "듀얼 모멘텀 올웨더 ETF: 40% → 30%"]])
  assert.ok(captionOf(card).endsWith("DUAL\nSELL 1\nBUY 2, 3\nALL-WEATHER ETFS 40% → 30%"), captionOf(card))
  assert.deepEqual(pairs(show([night], "2026-12-29T15:05", { A: evening }, [dual])), [], "its open is over")
  // The three American shares are no matter of an open in Seoul.
  const late = [following("dual", "2026-12-28", "2026-12-29"), following("top3", "2026-12-24", "2026-12-28")]
  assert.deepEqual(["2026-12-29T15:05", "2026-12-29T18:00", "2026-12-30T08:40"].map((moment) => pairs(show([night], moment, { A: evening }, late))), [[], ["12.29(화) 저녁 갱신: 듀얼 모멘텀"], ["갱신 지연: 듀얼 모멘텀"]])
  assert.deepEqual(pairs(ordersCard("US", [], [following("top3", "2027-01-07", "2027-01-08")], {}, at("2027-01-10T12:00"))), ["01.11(월) 저녁 갱신: 상위 3종목"], "a Friday's close is told on Monday")
})

test("nobody is told to order on figures whose updates have stopped", () => {
  const card = show([night, weak, trend], "2027-02-10T08:40", { A: evening }), text = both(card)
  assert.ok(text.includes("매매하지 마세요") && text.includes("ENDED, DO NOT TRADE") && !/시장가|BUY|SELL|NO ORDERS/.test(text), text)
})

test("every strategy of the board that trades funds comes out at its hours, in a caption that is not cut", () => {
  const closed = board.strategies.flatMap((s) => s.trade?.as_of ?? []).sort().at(-1)!, from = Date.parse(`${closed}T16:00:00+09:00`)
  for (const market of ["KR", "US"] as const) {
    const trading = board.strategies.filter((s) => s.trade && s.beside === market), seen = new Set<string>()
    // Every hour of two days, with prices that put every fund at the edge of what is bought, and with none.
    for (let hour = 0; hour < 48; hour++) {
      const now = new Date(from + hour * 3_600_000), days = Array.from({ length: 60 }, (_, i) => new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10)), bar = { open: 100, high: 110, low: 100, close: 101 }
      const pasts: Pasts = Object.fromEntries(trading.flatMap((s) => pricedBy(s.trade!)).map((key) => [key, { bars: new Map(days.map((day) => [day, bar])), price: 101, at: now.getTime() }]))
      for (const known of [pasts, {}]) {
        const card = ordersCard(market, trading, followed, known, now), text = both(card)
        assert.doesNotMatch(text, /[—·]|NaN|undefined|null|false|Infinity/)
        assert.equal(captionOf(card).split("\n").length, card.caption.length, "nothing under the picture is cut off")
        for (const s of trading) if (text.includes(s.name)) seen.add(s.key)
      }
    }
    for (const s of trading) if (s.trade!.orders.length || !s.trade!.late) assert.ok(seen.has(s.key), `${s.key} never came out`)
  }
})
