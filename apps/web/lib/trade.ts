import type { History } from "@/lib/prices/contract"
import type { FundTrading, Market } from "@/lib/schemas"

import { num } from "./format.ts"
import { closing, opening, sessionAfter } from "./prices/session.ts"

/**
 * What a strategy that trades funds holds now and what it orders next. The night's file knows it up to a close (verdict/factory/trade.py);
 * the sessions since follow from the same rule and the prices of now. The page and the bot both ask here.
 */
const DAY = 86_400_000, LATE = 60 * 60_000 // ms after a close: prices that have not come by then will not come soon
const STEP: Record<Market, number> = { KR: 5, US: 0.01 } // the smallest step of an ETF's price, in won from 2,000 won up

type Bar = Record<"open" | "high" | "low" | "close", number>
/** A fund's sessions by their day, the one in progress among them, and its last trade (ms). */
export type Past = { bars: Map<string, Bar>; price: number; at: number }
export type Pasts = Record<string, Past>
export const pastOf = ({ day, open, high, low, close, price, at }: History): Past =>
  ({ bars: new Map(day.map((d, i) => [new Date(d * DAY).toISOString().slice(0, 10), { open: open[i]!, high: high[i]!, low: low[i]!, close: close[i]! }])), price, at: at * 1000 })

type Held = FundTrading["held"]
/**
 * What is held now, the next session or the one in progress, and the day of the last close that is counted. `missing`: the open of that
 * session has been and decides, but has not come yet; or the session is over, and what its close brought is not known.
 */
export type Standing = { day: string; last: string; held: Held; missing: "open" | "close" | null }
/** `only`: if it was sold, or kept, at the open before; or if the price is over a limit, or not. No price: the session that makes it has not begun. */
export type Order = { day: string; at: "open" | "close"; side: "buy" | "sell"; fund: string; only?: "sold" | "kept" | { over: boolean; price: number | null } }

const weekdayOf = (day: string) => new Date(day).getUTCDay() // 1 is Monday
/** One fund, bought at the close of certain weekdays and sold at the open: the calendar alone tells its orders. */
const nightly = (t: FundTrading) => t.sells === "open" && t.weekdays.length > 0 && t.funds.length === 1
/** Whether the days since the file cannot be told without prices. */
export const needsPrices = (t: FundTrading) => t.keep !== null || t.range !== null

/** Whether the fund is held on after an open; undefined while that has not come. */
function keeps({ keep }: FundTrading, past: Past | undefined, day: string, last: string): boolean | undefined {
  if (keep === null) return false
  const opened = past?.bars.get(day)?.open, before = past?.bars.get(last)?.close
  return opened === undefined || before === undefined ? undefined : (opened / before - 1) * 100 > keep
}

/** What is held once the session of `day` is over; undefined where its prices are missing, or where only the night's file can tell. */
function through(t: FundTrading, market: Market, held: Held, day: string, last: string, pasts: Pasts): Held | undefined {
  if (nightly(t)) {
    const kept = held !== null && keeps(t, pasts[held.fund], day, last)
    if (kept === undefined) return undefined
    return t.weekdays.includes(weekdayOf(day)) ? (kept ? held : { fund: t.funds[0]!.ticker, since: day }) : null
  }
  if (!t.range) return undefined
  const [weak, strong] = t.range, places = new Map<string, number>()
  for (const { ticker } of t.funds) {
    const past = pasts[ticker], bar = past && past.at >= closing(market, day) ? past.bars.get(day) : undefined // the last price of a session that is over by the clock comes twenty minutes later
    if (!bar) return undefined
    places.set(ticker, bar.high > bar.low ? (bar.close - bar.low) / (bar.high - bar.low) : 0.5)
  }
  if (held && places.get(held.fund)! <= strong) return held
  const [weakest] = [...places].filter(([, place]) => place < weak).sort(([, a], [, b]) => a - b)
  return weakest ? { fund: weakest[0], since: day } : null
}

export function standing(t: FundTrading, { market, as_of }: { market: Market; as_of: string }, pasts: Pasts, now: Date): Standing {
  let last = as_of, held = t.held
  for (;;) {
    const day = sessionAfter(market, last)
    if (t.late && last === as_of && now.getTime() >= opening(market, day)) held = t.orders.reduce<Held>((_, { side, fund }) => (side === "buy" ? { fund, since: day } : null), held)
    if (now.getTime() < closing(market, day)) {
      const kept = held && nightly(t) && now.getTime() >= opening(market, day) ? keeps(t, pasts[held.fund], day, last) : true
      return { day, last, held: kept === false ? null : held, missing: kept === undefined ? "open" : null }
    }
    const next = through(t, market, held, day, last, pasts)
    if (next === undefined) return { day, last, held, missing: "close" }
    held = next
    last = day
  }
}

/**
 * The next two orders of a nightly one; what may be ordered at the next close, or at one whose last price is still to come; or what the
 * night's file has for the next open. None where prices are missing for good.
 */
export function ordersOf(t: FundTrading, market: Market, { day, last, held, missing }: Standing, pasts: Pasts, now: Date): Order[] {
  if (t.range) {
    if (missing && now.getTime() > closing(market, day) + LATE) return []
    const [weak, strong] = t.range
    const limit = (fund: string, over: boolean) => {
      const bar = now.getTime() >= opening(market, day) ? pasts[fund]?.bars.get(day) : undefined, step = STEP[market]
      if (!bar) return { over, price: null }
      const steps = (bar.low + (bar.high - bar.low) * (over ? strong : weak)) / step
      return { over, price: (over ? Math.ceil(steps - 1e-6) : Math.floor(steps + 1e-6)) * step }
    }
    return held ? [{ day, at: "close", side: "sell", fund: held.fund, only: limit(held.fund, true) }] : t.funds.map(({ ticker: fund }) => ({ day, at: "close", side: "buy", fund, only: limit(fund, false) }))
  }
  if (missing === "close") return []
  if (!nightly(t)) return t.late && now.getTime() < opening(market, day) ? t.orders.map((order) => ({ day, at: "open", ...order })) : []
  const fund = t.funds[0]!.ticker, past = pasts[fund], out: Order[] = []
  for (let at = day, before = last, holds = held !== null; out.length < 2; before = at, at = sessionAfter(market, at)) {
    const ahead = now.getTime() < opening(market, at), kept = holds && keeps(t, ahead ? undefined : past, at, before), buys = t.weekdays.includes(weekdayOf(at))
    if (holds && ahead) {
      const close = now.getTime() >= closing(market, before) ? past?.bars.get(before)?.close : undefined
      out.push({ day: at, at: "open", side: "sell", fund, ...(t.keep !== null && { only: { over: false, price: close === undefined ? null : Math.floor((close * (1 + t.keep / 100)) / STEP[market] + 1e-6) * STEP[market] } }) })
    }
    if (buys ? kept !== true : kept !== false) out.push({ day: at, at: "close", side: buys ? "buy" : "sell", fund, ...(kept === undefined && { only: buys ? "sold" : "kept" }) })
    holds = buys
  }
  return out.slice(0, 2)
}

/** When an order is sent, if not in any case: in words where its price is not known yet, and in fewer of them for a picture. */
export function conditionOf({ at, only }: Order, { keep, range }: FundTrading, priceOf: (value: number) => string, short = false): string | null {
  if (!only) return null
  if (only === "sold") return "시가에 매도했을 때"
  if (only === "kept") return "시가에 매도하지 않았을 때"
  if (at === "open") return only.price === null ? `시가 상승률이 ${num(keep)}% 이하일 때` : `시가가 ${priceOf(only.price)} 이하일 때`
  if (only.price !== null) return `종가가 ${priceOf(only.price)} ${only.over ? "초과" : "미만"}일 때`
  const part = `${only.over ? "상위" : "하위"} ${num(100 * (only.over ? 1 - range![1] : range![0]))}%`
  return short ? `${only.over ? "고가권" : "저가권"}(${part}) 마감 시` : `종가가 그날 저가와 고가 사이의 ${part}일 때`
}

/** What the fund that is held has made at its last price, in %. It was bought at the close of its day, or at the open if the orders wait for that. */
export function madeOf(t: FundTrading, held: Held, pasts: Pasts): number | null {
  const past = held ? pasts[held.fund] : undefined, bar = past?.bars.get(held!.since)
  return past && bar ? (past.price / (t.late ? bar.open : bar.close) - 1) * 100 : null
}
