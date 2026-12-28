import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

import { sessionAfter } from "../lib/prices/session.ts"
import { BoardSchema, type FundTrading } from "../lib/schemas.ts"
import { conditionOf, limitText, madeOf, madeOfAll, needsPrices, ordersOf, pastOf, pricedBy, standing, type Held, type Order, type Pasts } from "../lib/trade.ts"

const board = BoardSchema.parse(JSON.parse(readFileSync(new URL("../data/strategies.json", import.meta.url), "utf8")))
const at = (moment: string) => new Date(`${moment}:00+09:00`)
const FUND = { market: "KR" as const, ticker: "A", name: "가" }, OTHER = { ...FUND, ticker: "B", name: "나" }, own = (fund: string, since: string, more: Partial<Held> = {}): Held => ({ fund, since, take: null, until: null, ...more })
const plain: FundTrading = { as_of: "2026-12-24", funds: [FUND], sells: "open", late: null, weekdays: [1, 2, 3, 4], range: null, keep: null, average: null, opens: null, lines: null, parts: null, held: [own("A", "2026-12-24")], orders: [{ side: "sell", fund: "A" }], trades: [], also: [], until: "2026-12-24" }
const night = { ...plain, keep: 1 }, weak: FundTrading = { ...plain, sells: "close", weekdays: [], range: [0.2, 0.8], funds: [FUND, OTHER], orders: [] }
const trend: FundTrading = { ...plain, sells: "close", late: "open", weekdays: [], average: { name: "지수", days: 200, gap: 1 }, held: [], orders: [{ side: "buy", fund: "A" }] }
const morning: FundTrading = { ...plain, sells: "close", weekdays: [], funds: [FUND, OTHER], held: [], orders: [], opens: [{ fund: "A", usual: 0.1, per: 2, edge: 1.5 }, { fund: "B", usual: 0, per: -1, edge: 0.8 }] }
const parts: FundTrading = { ...plain, sells: "close", weekdays: [], orders: [], parts: { of: 3, limit: 5, take: 2.5, days: 7 }, held: [own("A", "2026-12-23", { take: 2.5, until: "2026-12-28" }), own("A", "2026-12-24", { take: 0.2, until: "2027-02-01" })] }
/** Open, high, low and close of 12.24, 12.28 and the days after, or of others, and the time of the last trade. */
const pastsOf = (last: string, bars: Record<string, [number, number, number, number][]>, days = ["2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30"]): Pasts => Object.fromEntries(Object.entries(bars).map(([ticker, rows]) => {
  const day = rows.map((_, i) => Date.parse(days[i]!) / 86_400_000), column = (i: number) => rows.map((row) => row[i]!)
  return [ticker, pastOf({ ticker, name: null, currency: "KRW", price: rows.at(-1)![3], previous: null, at: at(last).getTime() / 1000, day, open: column(0), high: column(1), low: column(2), close: column(3), volume: rows.map(() => 1) })]
}))
const seen = (t: FundTrading, moment: string, pasts: Pasts = {}, as_of = "2026-12-24") => {
  const state = standing({ ...t, as_of }, "KR", pasts, at(moment))
  return { ...state, orders: ordersOf(t, "KR", state, pasts, at(moment)).map(({ day, at: when, side, fund, part, only }) => [day.slice(5), when, side, fund ?? "it", ...(part ? [part.slice(5)] : []), ...(only ? [typeof only === "string" ? only : `${only.price}`] : [])].join(" ")) }
}

test("one that holds the night needs no price: the calendar tells what it holds and orders", () => {
  assert.ok(!needsPrices(plain))
  // Thursday's close was bought and Christmas is no session, so that Monday's open sells it.
  assert.deepEqual(seen(plain, "2026-12-27T12:00").orders, ["12-28 open sell A", "12-28 close buy A"])
  const during = seen(plain, "2026-12-28T10:00")
  assert.deepEqual([during.held, during.orders], [[], ["12-28 close buy A", "12-29 open sell A"]])
  const evening = seen(plain, "2026-12-28T16:00")
  assert.deepEqual([evening.held, evening.last, evening.orders], [[own("A", "2026-12-28")], "2026-12-28", ["12-29 open sell A", "12-29 close buy A"]])
  const friday = seen({ ...plain, held: [own("A", "2027-01-07")] }, "2027-01-08T16:00", {}, "2027-01-07")
  assert.deepEqual([friday.held, friday.orders], [[], ["01-11 close buy A", "01-12 open sell A"]], "nothing over the weekend")
})

test("one that keeps what opens high gives the price it goes by before the open, and the open tells afterwards", () => {
  const close: [number, number, number, number] = [4400, 4400, 4300, 4345], before = pastsOf("2026-12-24T15:30", { A: [close] })
  assert.deepEqual(seen(night, "2026-12-28T08:30", before).orders, ["12-28 open sell A 4385", "12-28 close buy A sold"]) // 4,388.45, in steps of five won
  const high = pastsOf("2026-12-28T10:00", { A: [close, [4395, 4500, 4390, 4450]] }), low = pastsOf("2026-12-28T10:00", { A: [close, [4385, 4500, 4380, 4450]] })
  const kept = seen(night, "2026-12-28T10:20", high), sold = seen(night, "2026-12-28T10:20", low)
  assert.deepEqual([kept.held, kept.orders], [[own("A", "2026-12-24")], ["12-29 open sell A null", "12-29 close buy A sold"]])
  assert.deepEqual([sold.held, sold.orders], [[], ["12-28 close buy A", "12-29 open sell A null"]])
  assert.deepEqual([seen(night, "2026-12-28T16:00", high).held, seen(night, "2026-12-28T16:00", low).held], [[own("A", "2026-12-24")], [own("A", "2026-12-28")]])
  const unseen = seen(night, "2026-12-28T09:05", before) // the first price of the day comes twenty minutes late
  assert.deepEqual([unseen.missing, unseen.orders], ["open", ["12-28 close buy A sold", "12-29 open sell A null"]])
  assert.deepEqual([seen(night, "2026-12-28T18:00").missing, seen(night, "2026-12-28T18:00").orders], ["close", []], "no prices, no orders")
  // At 15:40 the price is still that of 15:20: the next open is measured by the close, not by that.
  const early = pastsOf("2026-12-28T15:20", { A: [close, [4385, 4500, 4380, 4450]] }), closed = pastsOf("2026-12-28T15:30", { A: [close, [4385, 4500, 4380, 4460]] })
  assert.deepEqual([["2026-12-28T15:40", early], ["2026-12-28T15:55", closed]].map(([moment, pasts]) => seen(night, moment as string, pasts as Pasts).orders[0]), ["12-29 open sell A null", "12-29 open sell A 4500"])
})

test("what is kept over a Friday's open is sold at its close", () => {
  const friday = pastsOf("2027-01-08T10:00", { A: [[1000, 1000, 1000, 1000], [1020, 1030, 1020, 1030]] }, ["2027-01-07", "2027-01-08"])
  assert.deepEqual(seen({ ...night, held: [own("A", "2027-01-07")] }, "2027-01-08T10:20", friday, "2027-01-07").orders, ["01-08 close sell A", "01-11 close buy A"])
})

test("one that goes by the range of the day gives its price while the market is open, and words before", () => {
  const before = pastsOf("2026-12-24T15:30", { A: [[100, 110, 90, 95]], B: [[100, 110, 90, 95]] }), held = seen(weak, "2026-12-27T12:00", before), cash = seen({ ...weak, held: [] }, "2026-12-27T12:00", before)
  assert.deepEqual([held.orders, cash.orders], [["12-28 close sell A null"], ["12-28 close buy A null", "12-28 close buy B null"]])
  const during = pastsOf("2026-12-28T14:40", { A: [[100, 110, 90, 95], [5000, 5200, 5000, 5100]], B: [[100, 110, 90, 95], [3000, 3103, 3000, 3050]] })
  // 5,160 and 5,040 are not past the edges themselves, the next steps are; 3,020 is the last one below 3,020.6. All of them can be sent as they are.
  assert.deepEqual(seen(weak, "2026-12-28T15:00", during).orders, ["12-28 close sell A 5165"])
  assert.deepEqual(seen({ ...weak, held: [] }, "2026-12-28T15:00", during).orders, ["12-28 close buy A 5035", "12-28 close buy B 3020"])
  // Over by the clock, but its last price is not here yet: the order may still be sent after hours. An hour later it is of no use.
  const waiting = seen(weak, "2026-12-28T15:40", during)
  assert.deepEqual([waiting.missing, waiting.held, waiting.orders], ["close", weak.held, ["12-28 close sell A 5165"]])
  assert.deepEqual([seen(weak, "2026-12-28T17:00", during).orders, seen(weak, "2026-12-28T17:00").orders], [[], []])
})

test("the lower of two low closes is bought, a high one sold, and what is sold may be bought again", () => {
  const over = (a: number, b: number) => pastsOf("2026-12-28T15:30", { A: [[100, 110, 90, 95], [100, 110, 90, a]], B: [[100, 110, 90, 95], [100, 110, 90, b]] }), after = (t: FundTrading, a: number, b: number) => seen(t, "2026-12-28T15:55", over(a, b)).held
  assert.deepEqual(after({ ...weak, held: [] }, 93, 92), [own("B", "2026-12-28")])
  assert.deepEqual([after({ ...weak, held: [] }, 95, 95), after(weak, 100, 91), after(weak, 109, 100)], [[], weak.held, []])
  assert.deepEqual(after(weak, 109, 91), [own("B", "2026-12-28")])
})

test("an order for the next open, or the next close, is filled there, and what the close after it brings is for the night to tell", () => {
  assert.deepEqual(seen(trend, "2026-12-28T08:00").orders, ["12-28 open buy A"])
  const open = seen(trend, "2026-12-28T10:00"), closed = seen(trend, "2026-12-28T16:00")
  assert.deepEqual([open.held, open.orders, open.missing], [[own("A", "2026-12-28")], [], null])
  assert.deepEqual([closed.held, closed.orders, closed.missing], [open.held, [], "close"])
  assert.deepEqual(seen({ ...trend, held: plain.held, orders: [{ side: "sell", fund: "A" }] }, "2026-12-28T10:00").held, [])
  const waits: FundTrading = { ...trend, late: "close", average: null, held: plain.held, funds: [FUND, OTHER], orders: [{ side: "sell", fund: "A" }, { side: "buy", fund: "B" }] }, before = seen(waits, "2026-12-28T10:00")
  assert.ok(!needsPrices(waits))
  assert.deepEqual([before.held, before.orders], [plain.held, ["12-28 close sell A", "12-28 close buy B"]])
  assert.deepEqual([seen(waits, "2026-12-28T16:00").held, seen(waits, "2026-12-28T16:00").orders], [[own("B", "2026-12-28")], []])
  assert.deepEqual(seen({ ...waits, orders: [] }, "2026-12-28T16:00").held, plain.held, "nothing was ordered")
})

// Seoul's session of 12.28 comes after those of New York on 12.24 and before that of 12.28; the one of 12.25 is none in either.
const YORK = ["2026-12-23", "2026-12-24", "2026-12-28"], york = (last: string, ...closes: number[]) => pastsOf(last, { SP500: closes.map((c) => [c, c, c, c]) }, YORK)
test("an open is measured by what New York has made since Seoul closed: in words until it has, then as a price", () => {
  assert.deepEqual([needsPrices(morning), pricedBy(morning), pricedBy(plain)], [true, ["A", "B", "SP500"], ["A"]])
  const funds = pastsOf("2026-12-24T15:30", { A: [[4000, 4000, 4000, 4000]], B: [[2000, 2000, 2000, 2000]] })
  const words = seen(morning, "2026-12-25T01:00", { ...funds, ...york("2026-12-25T00:59", 5000, 5050) })
  assert.deepEqual([words.held, words.orders], [[], ["12-28 open buy A null", "12-28 open buy B null", "12-28 close sell it bought"]], "it still trades there")
  // +1% there: A opens 0.1 + 2 x 1 = 2.1% up as a rule, and more than 1.5 over that it is bought; B 1% down, and more than 0.8 over that.
  const night = york("2026-12-25T03:05", 5000, 5050)
  assert.deepEqual(seen(morning, "2026-12-27T12:00", { ...funds, ...night }).orders, ["12-28 open buy A 4145", "12-28 open buy B 2000", "12-28 close sell it bought"]) // 4,144 and 1,996, in steps of five won
  const opened = (a: number, b: number, moment = "2026-12-28T10:00") => seen(morning, moment, { ...pastsOf(moment, { A: [[4000, 4000, 4000, 4000], [a, a, a, a]], B: [[2000, 2000, 2000, 2000], [b, b, b, b]] }), ...night })
  assert.deepEqual([opened(4145, 1990).held, opened(4145, 1990).orders], [[own("A", "2026-12-28")], ["12-28 close sell A"]])
  assert.deepEqual([opened(4145, 2020).held, opened(4300, 2000).held], [[own("B", "2026-12-28")], [own("A", "2026-12-28")]], "the one that opened further over its own measure")
  assert.deepEqual([opened(4140, 1995).held, opened(4140, 1995).orders], [[], ["12-29 open buy A null", "12-29 open buy B null", "12-29 close sell it bought"]], "neither: the next chance is tomorrow")
  const unseen = seen(morning, "2026-12-28T09:05", { ...funds, ...night }) // the opens come twenty minutes late
  assert.deepEqual([unseen.missing, unseen.held, unseen.orders], ["open", [], ["12-28 close sell it bought"]])
  const evening = opened(4145, 1990, "2026-12-28T16:00")
  assert.deepEqual([evening.held, evening.last, evening.orders], [[], "2026-12-28", ["12-29 open buy A null", "12-29 open buy B null", "12-29 close sell it bought"]], "sold at the close, and the next day is ahead")
})

test("parts are bought and sold on their own at prices that are known the day before", () => {
  const known = pastsOf("2026-12-24T15:30", { A: [[1000, 1000, 1000, 1000], [2000, 2000, 2000, 2000]] }, ["2026-12-23", "2026-12-24"])
  const orders = ["12-28 close buy A 2100", "12-28 close sell A 12-23", "12-28 close sell A 12-24 2005"] // the first has been held for long enough; 2,004 for the other
  for (const moment of ["2026-12-27T12:00", "2026-12-28T15:00"]) assert.deepEqual(seen(parts, moment, known).orders, orders, "nothing that happens on the day changes them")
  assert.deepEqual(seen({ ...parts, parts: { ...parts.parts!, of: 2 } }, "2026-12-27T12:00", known).orders, orders.slice(1), "no part is free")
  assert.deepEqual(seen(parts, "2026-12-27T12:00").orders, ["12-28 close buy A null", "12-28 close sell A 12-23", "12-28 close sell A 12-24 null"])
  assert.deepEqual([seen(parts, "2026-12-28T16:00", known).missing, seen(parts, "2026-12-28T16:00", known).orders], ["close", []], "the next ones come with the night's file")
  assert.equal(madeOfAll(parts, parts.held, known)!.toFixed(2), "50.00") // +100% and nothing
  assert.deepEqual([madeOfAll(parts, [], known), madeOfAll(parts, parts.held, {})], [null, null])
})

test("when an order is sent is said in words that need no price until there is one", () => {
  const order = (when: Order["at"], only: Order["only"], more: Partial<Order> = {}): Order => ({ day: "2026-12-28", at: when, side: "buy", fund: "A", ...(only && { only }), ...more }), won = (value: number) => `${value}원`
  assert.deepEqual([null, "sold", "kept", "bought"].map((only) => conditionOf(order("close", only as Order["only"]), night, won)), [null, "시가에 매도했을 때", "시가에 매도하지 않았을 때", "시가에 매수했을 때"])
  assert.deepEqual([conditionOf(order("close", "sold"), night, won, true), conditionOf(order("open", { over: false, price: null }), night, won, true)], ["시가 매도 시", "상승률 1% 이하"])
  assert.deepEqual([order("close", null as unknown as Order["only"]), order("close", "sold"), order("open", { over: true, price: null }), order("open", { over: true, price: 4145 }), order("close", { over: false, price: 5035 })].map((o) => limitText(o, won)), [null, null, null, "4145원 이상", "5035원 이하"])
  assert.deepEqual([null, 4385].map((price) => conditionOf(order("open", { over: false, price }), night, won)), ["시가 상승률이 1% 이하일 때", "시가가 4385원 이하일 때"])
  assert.deepEqual([null, 5035].map((price) => conditionOf(order("close", { over: false, price }), weak, won)), ["종가가 그날 저가와 고가 사이의 하위 20%일 때", "종가가 5035원 이하일 때"])
  assert.deepEqual([conditionOf(order("close", { over: true, price: 5165 }), weak, won), conditionOf(order("close", { over: true, price: null }), weak, won, true)], ["종가가 5165원 이상일 때", "고가권(상위 20%) 마감 시"])
  assert.deepEqual([null, 4145].map((price) => conditionOf(order("open", { over: true, price }), morning, won)), ["시가 상승률이 밤사이 S&P 500 등락률 × 2.0 + 1.6%보다 높을 때", "시가가 4145원 이상일 때"])
  assert.equal(conditionOf(order("open", { over: true, price: null }, { fund: "B" }), morning, won, true), "상승률 > S&P × -1.0 + 0.8%")
  assert.deepEqual([null, 2100].map((price) => conditionOf(order("close", { over: false, price, by: 5 }), parts, won)), ["종가가 전일보다 5% 넘게 오르지 않았을 때", "종가가 2100원 이하일 때"])
  const sale = { side: "sell" as const, part: "2026-12-24" }
  assert.deepEqual([null, 2005].map((price) => conditionOf(order("close", { over: true, price, by: 0.2 }, sale), parts, won)), ["종가가 매수가보다 0.2% 이상 높을 때", "종가가 2005원 이상일 때"])
  assert.deepEqual([conditionOf(order("close", { over: false, price: null, by: 5 }), parts, won, true), conditionOf(order("close", { over: true, price: null, by: 0.2 }, sale), parts, won, true)], ["전일 대비 +5.0% 이하", "매수가 대비 +0.2% 이상"])
  assert.equal(conditionOf(order("close", undefined, sale), parts, won), "매도 기한이라 가격과 관계없이")
})

test("what is held has made what its price says since it was bought", () => {
  const pasts = pastsOf("2026-12-28T10:00", { A: [[90, 110, 90, 100], [104, 110, 100, 105]] }), [held] = plain.held
  assert.equal(madeOf(plain, held!, pasts)!.toFixed(4), "5.0000")
  assert.equal(madeOf(trend, held!, pasts)!.toFixed(4), "16.6667") // from the open
  assert.equal(madeOf(plain, held!, {}), null)
})

test("the last trades on the board are nights and days of the calendar, one after the other unless they are parts", () => {
  const trading = board.strategies.filter((s) => s.trade)
  assert.ok(trading.length)
  for (const { key, beside: market, trade } of trading) {
    const { trades, funds, held, sells, keep, opens, parts, lines, late } = trade!, codes = new Set(funds.map((f) => f.ticker))
    assert.ok(trades.length && trades.every((t, i) => codes.has(t.fund) && (opens ? t.bought === t.sold : t.bought < t.sold) && (i === 0 || (parts ? t.sold <= trades[i - 1]!.sold : opens ? t.sold < trades[i - 1]!.bought : t.sold <= trades[i - 1]!.bought))), key)
    assert.ok(held.every((h) => codes.has(h.fund) && (parts ? h.until! > trades[0]!.sold : h.since >= trades[0]!.sold)) && held.length <= (parts?.of ?? 1), key)
    if (sells === "open" && keep === null) for (const t of trades) assert.equal(sessionAfter(market, t.bought), t.sold)
    // What the last close passed is what is held, or what is ordered for the next open or close.
    if (lines) assert.ok(late && lines.filter((line) => line.now).length === 1 && lines.find((line) => line.now)!.fund === (trade!.orders.find((o) => o.side === "buy")?.fund ?? (trade!.orders.length ? null : held[0]?.fund ?? null)), key)
  }
})
