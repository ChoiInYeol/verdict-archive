import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

import { sessionAfter } from "../lib/prices/session.ts"
import { BoardSchema, type FundTrading } from "../lib/schemas.ts"
import { conditionOf, madeOf, needsPrices, ordersOf, pastOf, standing, type Order, type Pasts } from "../lib/trade.ts"

const board = BoardSchema.parse(JSON.parse(readFileSync(new URL("../data/strategies.json", import.meta.url), "utf8")))
const at = (moment: string) => new Date(`${moment}:00+09:00`)
const FUND = { market: "KR" as const, ticker: "A", name: "가" }, OTHER = { ...FUND, ticker: "B", name: "나" }
const plain: FundTrading = { funds: [FUND], sells: "open", late: false, weekdays: [1, 2, 3, 4], range: null, keep: null, average: null, held: { fund: "A", since: "2026-12-24" }, orders: [{ side: "sell", fund: "A" }], trades: [], also: [], until: "2026-12-24" }
const night = { ...plain, keep: 1 }, weak: FundTrading = { ...plain, sells: "close", weekdays: [], range: [0.2, 0.8], funds: [FUND, OTHER], orders: [] }
const trend: FundTrading = { ...plain, sells: "close", late: true, weekdays: [], average: { name: "지수", days: 200, gap: 1 }, held: null, orders: [{ side: "buy", fund: "A" }] }
/** Open, high, low and close of 12.24, 12.28 and the days after, and the time of the last trade. */
const pastsOf = (last: string, bars: Record<string, [number, number, number, number][]>): Pasts => Object.fromEntries(Object.entries(bars).map(([ticker, rows]) => {
  const day = rows.map((_, i) => ["2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30"][i]!).map((d) => Date.parse(d) / 86_400_000), column = (i: number) => rows.map((row) => row[i]!)
  return [ticker, pastOf({ ticker, name: null, currency: "KRW", price: rows.at(-1)![3], previous: null, at: at(last).getTime() / 1000, day, open: column(0), high: column(1), low: column(2), close: column(3), volume: rows.map(() => 1) })]
}))
const seen = (t: FundTrading, moment: string, pasts: Pasts = {}, as_of = "2026-12-24") => {
  const state = standing(t, { market: "KR", as_of }, pasts, at(moment))
  return { ...state, orders: ordersOf(t, "KR", state, pasts, at(moment)).map(({ day, at: when, side, fund, only }) => [day.slice(5), when, side, fund, ...(only ? [typeof only === "string" ? only : `${only.price}`] : [])].join(" ")) }
}

test("one that holds the night needs no price: the calendar tells what it holds and orders", () => {
  assert.ok(!needsPrices(plain))
  // Thursday's close was bought and Christmas is no session, so that Monday's open sells it.
  assert.deepEqual(seen(plain, "2026-12-27T12:00").orders, ["12-28 open sell A", "12-28 close buy A"])
  const during = seen(plain, "2026-12-28T10:00")
  assert.deepEqual([during.held, during.orders], [null, ["12-28 close buy A", "12-29 open sell A"]])
  const evening = seen(plain, "2026-12-28T16:00")
  assert.deepEqual([evening.held, evening.last, evening.orders], [{ fund: "A", since: "2026-12-28" }, "2026-12-28", ["12-29 open sell A", "12-29 close buy A"]])
  const friday = seen({ ...plain, held: { fund: "A", since: "2027-01-07" } }, "2027-01-08T16:00", {}, "2027-01-07")
  assert.deepEqual([friday.held, friday.orders], [null, ["01-11 close buy A", "01-12 open sell A"]], "nothing over the weekend")
})

test("one that keeps what opens high gives the price it goes by before the open, and the open tells afterwards", () => {
  const close: [number, number, number, number] = [4400, 4400, 4300, 4345], before = pastsOf("2026-12-24T15:30", { A: [close] })
  assert.deepEqual(seen(night, "2026-12-28T08:30", before).orders, ["12-28 open sell A 4385", "12-28 close buy A sold"]) // 4,388.45, in steps of five won
  const high = pastsOf("2026-12-28T10:00", { A: [close, [4395, 4500, 4390, 4450]] }), low = pastsOf("2026-12-28T10:00", { A: [close, [4385, 4500, 4380, 4450]] })
  const kept = seen(night, "2026-12-28T10:20", high), sold = seen(night, "2026-12-28T10:20", low)
  assert.deepEqual([kept.held, kept.orders], [{ fund: "A", since: "2026-12-24" }, ["12-29 open sell A null", "12-29 close buy A sold"]])
  assert.deepEqual([sold.held, sold.orders], [null, ["12-28 close buy A", "12-29 open sell A null"]])
  assert.deepEqual([seen(night, "2026-12-28T16:00", high).held, seen(night, "2026-12-28T16:00", low).held], [{ fund: "A", since: "2026-12-24" }, { fund: "A", since: "2026-12-28" }])
  const unseen = seen(night, "2026-12-28T09:05", before) // the first price of the day comes twenty minutes late
  assert.deepEqual([unseen.missing, unseen.orders], ["open", ["12-28 close buy A sold", "12-29 open sell A null"]])
  assert.deepEqual([seen(night, "2026-12-28T18:00").missing, seen(night, "2026-12-28T18:00").orders], ["close", []], "no prices, no orders")
})

test("what is kept over a Friday's open is sold at its close", () => {
  const friday = pastOf({ ticker: "A", name: null, currency: "KRW", price: 1030, previous: null, at: at("2027-01-08T10:00").getTime() / 1000, day: ["2027-01-07", "2027-01-08"].map((d) => Date.parse(d) / 86_400_000), open: [1000, 1020], high: [1000, 1030], low: [1000, 1020], close: [1000, 1030], volume: [1, 1] })
  assert.deepEqual(seen({ ...night, held: { fund: "A", since: "2027-01-07" } }, "2027-01-08T10:20", { A: friday }, "2027-01-07").orders, ["01-08 close sell A", "01-11 close buy A"])
})

test("one that goes by the range of the day gives its price while the market is open, and words before", () => {
  const before = pastsOf("2026-12-24T15:30", { A: [[100, 110, 90, 95]], B: [[100, 110, 90, 95]] }), held = seen(weak, "2026-12-27T12:00", before), cash = seen({ ...weak, held: null }, "2026-12-27T12:00", before)
  assert.deepEqual([held.orders, cash.orders], [["12-28 close sell A null"], ["12-28 close buy A null", "12-28 close buy B null"]])
  const during = pastsOf("2026-12-28T14:40", { A: [[100, 110, 90, 95], [5000, 5200, 5000, 5100]], B: [[100, 110, 90, 95], [3000, 3103, 3000, 3050]] })
  assert.deepEqual(seen(weak, "2026-12-28T15:00", during).orders, ["12-28 close sell A 5160"])
  assert.deepEqual(seen({ ...weak, held: null }, "2026-12-28T15:00", during).orders, ["12-28 close buy A 5040", "12-28 close buy B 3020"])
  // Over by the clock, but its last price is not here yet: the order may still be sent after hours. An hour later it is of no use.
  const waiting = seen(weak, "2026-12-28T15:40", during)
  assert.deepEqual([waiting.missing, waiting.held, waiting.orders], ["close", weak.held, ["12-28 close sell A 5160"]])
  assert.deepEqual([seen(weak, "2026-12-28T17:00", during).orders, seen(weak, "2026-12-28T17:00").orders], [[], []])
})

test("the lower of two low closes is bought, a high one sold, and what is sold may be bought again", () => {
  const over = (a: number, b: number) => pastsOf("2026-12-28T15:30", { A: [[100, 110, 90, 95], [100, 110, 90, a]], B: [[100, 110, 90, 95], [100, 110, 90, b]] }), after = (t: FundTrading, a: number, b: number) => seen(t, "2026-12-28T15:55", over(a, b)).held
  assert.deepEqual(after({ ...weak, held: null }, 93, 92), { fund: "B", since: "2026-12-28" })
  assert.deepEqual([after({ ...weak, held: null }, 95, 95), after(weak, 100, 91), after(weak, 109, 100)], [null, weak.held, null])
  assert.deepEqual(after(weak, 109, 91), { fund: "B", since: "2026-12-28" })
})

test("an order for the next open is filled there, and what the close after it brings is for the night to tell", () => {
  assert.deepEqual(seen(trend, "2026-12-28T08:00").orders, ["12-28 open buy A"])
  const open = seen(trend, "2026-12-28T10:00"), closed = seen(trend, "2026-12-28T16:00")
  assert.deepEqual([open.held, open.orders, open.missing], [{ fund: "A", since: "2026-12-28" }, [], null])
  assert.deepEqual([closed.held, closed.orders, closed.missing], [open.held, [], "close"])
  assert.deepEqual(seen({ ...trend, held: plain.held, orders: [{ side: "sell", fund: "A" }] }, "2026-12-28T10:00").held, null)
})

test("when an order is sent is said in words that need no price until there is one", () => {
  const order = (when: Order["at"], only: Order["only"]): Order => ({ day: "2026-12-28", at: when, side: "buy", fund: "A", ...(only && { only }) }), won = (value: number) => `${value}원`
  assert.deepEqual([null, "sold", "kept"].map((only) => conditionOf(order("close", only as Order["only"]), night, won)), [null, "시가에 매도했을 때", "시가에 매도하지 않았을 때"])
  assert.deepEqual([null, 4385].map((price) => conditionOf(order("open", { over: false, price }), night, won)), ["시가 상승률이 1% 이하일 때", "시가가 4385원 이하일 때"])
  assert.deepEqual([null, 5040].map((price) => conditionOf(order("close", { over: false, price }), weak, won)), ["종가가 그날 저가와 고가 사이의 하위 20%일 때", "종가가 5040원 미만일 때"])
  assert.deepEqual([conditionOf(order("close", { over: true, price: 5160 }), weak, won), conditionOf(order("close", { over: true, price: null }), weak, won, true)], ["종가가 5160원 초과일 때", "고가권(상위 20%) 마감 시"])
})

test("what is held has made what its price says since it was bought", () => {
  const pasts = pastsOf("2026-12-28T10:00", { A: [[90, 110, 90, 100], [104, 110, 100, 105]] })
  assert.equal(madeOf(plain, plain.held, pasts)!.toFixed(4), "5.0000")
  assert.equal(madeOf(trend, plain.held, pasts)!.toFixed(4), "16.6667") // from the open
  assert.deepEqual([madeOf(plain, null, pasts), madeOf(plain, plain.held, {})], [null, null])
})

test("the last trades on the board are nights and days of the calendar, one after the other", () => {
  const trading = board.strategies.filter((s) => s.trade)
  assert.ok(trading.length)
  for (const { key, beside: market, trade } of trading) {
    const { trades, funds, held, sells, keep } = trade!, codes = new Set(funds.map((f) => f.ticker))
    assert.ok(trades.length && trades.every((t, i) => codes.has(t.fund) && t.bought < t.sold && (i === 0 || t.sold <= trades[i - 1]!.bought)) && (!held || held.since >= trades[0]!.sold), key)
    if (sells === "open" && keep === null) for (const t of trades) assert.equal(sessionAfter(market, t.bought), t.sold)
  }
})
