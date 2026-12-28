import type { History } from "@/lib/prices/contract"
import type { FundTrading, Market } from "@/lib/schemas"

import { num, pct } from "./format.ts"
import { closing, opening, sessionAfter, sessionBefore } from "./prices/session.ts"

/**
 * What a strategy that trades funds holds now and what it orders next. The night's file knows it up to a close (verdict/factory/trade.py);
 * the sessions since follow from the same rule and the prices of now. The page and the bot both ask here.
 */
const DAY = 86_400_000, LATE = 60 * 60_000 // ms after a close: prices that have not come by then will not come soon
const STEP: Record<Market, number> = { KR: 5, US: 0.01 } // the smallest step of an ETF's price, in won from 2,000 won up
const ABROAD = "SP500" // an open in Seoul is measured by what it has made since

type Bar = Record<"open" | "high" | "low" | "close", number>
/** A fund's sessions by their day, the one in progress among them, and its last trade (ms). */
export type Past = { bars: Map<string, Bar>; price: number; at: number }
export type Pasts = Record<string, Past>
export const pastOf = ({ day, open, high, low, close, price, at }: History): Past =>
  ({ bars: new Map(day.map((d, i) => [new Date(d * DAY).toISOString().slice(0, 10), { open: open[i]!, high: high[i]!, low: low[i]!, close: close[i]! }])), price, at: at * 1000 })
/** Whose prices it takes to tell one. */
export const pricedBy = (t: FundTrading) => [...t.funds.map((f) => f.ticker), ...(t.opens ? [ABROAD] : [])]

export type Held = FundTrading["held"][number]
/**
 * What is held now, the next session or the one in progress, and the day of the last close that is counted. `missing`: the open of that
 * session has been and decides, but has not come yet; or the session is over, and what its close brought is not known.
 */
export type Standing = { day: string; last: string; held: Held[]; missing: "open" | "close" | null }
/**
 * `fund`: null for the one that was bought before. `part`: the day on which the part was bought that is sold.
 * `only`: if it was sold, kept or bought at the open before; or from a price on (`over`), or up to it. No price: the session that makes it has not
 * begun, or one is missing. `by`: how many % it is over the price it goes by.
 */
export type Order = { day: string; at: "open" | "close"; side: "buy" | "sell"; fund: string | null; part?: string; only?: "sold" | "kept" | "bought" | { over: boolean; price: number | null; by?: number } }

const weekdayOf = (day: string) => new Date(day).getUTCDay() // 1 is Monday
/** One fund, bought at the close of certain weekdays and sold at the open: the calendar alone tells its orders. */
const nightly = (t: FundTrading) => t.sells === "open" && t.weekdays.length > 0 && t.funds.length === 1
/** Whether the days since the file, or the orders for the next one, cannot be told without prices. */
export const needsPrices = (t: FundTrading) => t.keep !== null || t.range !== null || t.opens !== null || t.parts !== null
const whole = (fund: string, since: string): Held => ({ fund, since, take: null, until: null })
/** A limit in steps of the price, on the side that keeps to it. */
const limitAt = (market: Market, value: number, over: boolean) => (over ? Math.ceil(value / STEP[market] - 1e-6) : Math.floor(value / STEP[market] + 1e-6)) * STEP[market]
/** The same of a value that is itself not enough: the first step past it. */
const pastAt = (market: Market, value: number, over: boolean) => (over ? Math.floor(value / STEP[market] + 1e-6) + 1 : Math.ceil(value / STEP[market] - 1e-6) - 1) * STEP[market]

/** Whether the fund is held on after an open; undefined while that has not come. */
function keeps({ keep }: FundTrading, past: Past | undefined, day: string, last: string): boolean | undefined {
  if (keep === null) return false
  const opened = past?.bars.get(day)?.open, before = past?.bars.get(last)?.close
  return opened === undefined || before === undefined ? undefined : (opened / before - 1) * 100 > keep
}

/** What the S&P 500 has made in New York's sessions between Seoul's close of `last` and its open of `day`, in %; undefined while the last of them has not closed. */
function abroad(pasts: Pasts, day: string, last: string): number | undefined {
  const from = sessionBefore("US", last), to = sessionBefore("US", day), past = pasts[ABROAD]
  if (from === to) return 0
  const before = past?.bars.get(from)?.close, after = past?.bars.get(to)?.close
  return before === undefined || after === undefined || past!.at < closing("US", to) ? undefined : (after / before - 1) * 100
}

/** The fund that was bought at the open of `day` because it opened too high for what New York had made; null for none, undefined while a price is missing. */
function opened({ opens }: FundTrading, day: string, last: string, pasts: Pasts): string | null | undefined {
  const night = abroad(pasts, day, last)
  const found = opens!.map(({ fund, usual, per, edge }) => {
    const open = pasts[fund]?.bars.get(day)?.open, before = pasts[fund]?.bars.get(last)?.close
    return { fund, by: open === undefined || before === undefined || night === undefined ? NaN : ((open / before - 1) * 100 - usual - per * night) / edge }
  })
  return found.some(({ by }) => Number.isNaN(by)) ? undefined : found.filter(({ by }) => by > 1).sort((a, b) => b.by - a.by)[0]?.fund ?? null
}

/** What is held once the session of `day` is over; undefined where its prices are missing, or where only the night's file can tell. */
function through(t: FundTrading, market: Market, held: Held[], day: string, last: string, pasts: Pasts): Held[] | undefined {
  if (t.opens) return []
  const [own] = held
  if (nightly(t)) {
    const kept = own !== undefined && keeps(t, pasts[own.fund], day, last)
    if (kept === undefined) return undefined
    return t.weekdays.includes(weekdayOf(day)) ? (kept ? held : [whole(t.funds[0]!.ticker, day)]) : []
  }
  if (!t.range) return undefined
  const [weak, strong] = t.range, places = new Map<string, number>()
  for (const { ticker } of t.funds) {
    const past = pasts[ticker], bar = past && past.at >= closing(market, day) ? past.bars.get(day) : undefined // the last price of a session that is over by the clock comes twenty minutes later
    if (!bar) return undefined
    places.set(ticker, bar.high > bar.low ? (bar.close - bar.low) / (bar.high - bar.low) : 0.5)
  }
  if (own && places.get(own.fund)! <= strong) return held
  const [weakest] = [...places].filter(([, place]) => place < weak).sort(([, a], [, b]) => a - b)
  return weakest ? [whole(weakest[0], day)] : []
}

export function standing(t: FundTrading, market: Market, pasts: Pasts, now: Date): Standing {
  let last = t.as_of, held = t.held
  for (;;) {
    const day = sessionAfter(market, last), begun = now.getTime() >= opening(market, day)
    if (t.late && last === t.as_of && now.getTime() >= (t.late === "open" ? opening : closing)(market, day)) held = t.orders.reduce<Held[]>((_, { side, fund }) => (side === "buy" ? [whole(fund, day)] : []), held)
    if (now.getTime() < closing(market, day)) {
      if (t.opens && begun) {
        const fund = opened(t, day, last, pasts)
        return { day, last, held: fund ? [whole(fund, day)] : [], missing: fund === undefined ? "open" : null }
      }
      const kept = held.length && nightly(t) && begun ? keeps(t, pasts[held[0]!.fund], day, last) : true
      return { day, last, held: kept === false ? [] : held, missing: kept === undefined ? "open" : null }
    }
    const next = through(t, market, held, day, last, pasts)
    if (next === undefined) return { day, last, held, missing: "close" }
    held = next
    last = day
  }
}

/**
 * The next two orders of a nightly one, and all of those of the next session of the others: what may be ordered at the next close, or at one
 * whose last price is still to come, or what the night's file has for it. None where prices are missing for good.
 */
export function ordersOf(t: FundTrading, market: Market, { day, last, held, missing }: Standing, pasts: Pasts, now: Date): Order[] {
  const before = now.getTime() < opening(market, day), closeOf = (fund: string, on: string) => pasts[fund]?.bars.get(on)?.close
  if (t.range) {
    if (missing && now.getTime() > closing(market, day) + LATE) return []
    const [weak, strong] = t.range
    const limit = (fund: string, over: boolean) => {
      const bar = before ? undefined : pasts[fund]?.bars.get(day)
      return { over, price: bar ? pastAt(market, bar.low + (bar.high - bar.low) * (over ? strong : weak), over) : null }
    }
    return held.length ? held.map(({ fund }) => ({ day, at: "close", side: "sell", fund, only: limit(fund, true) })) : t.funds.map(({ ticker: fund }) => ({ day, at: "close", side: "buy", fund, only: limit(fund, false) }))
  }
  if (missing === "close") return []
  if (t.opens) {
    const sale = (fund: string | null): Order => ({ day, at: "close", side: "sell", fund, ...(fund === null && { only: "bought" }) })
    if (!before && (held.length || missing)) return [sale(held[0]?.fund ?? null)]
    const on = before ? day : sessionAfter(market, day), night = before ? abroad(pasts, day, last) : undefined
    const buys = t.opens.map(({ fund, usual, per, edge }): Order => {
      const close = closeOf(fund, last)
      return { day: on, at: "open", side: "buy", fund, only: { over: true, price: close === undefined || night === undefined ? null : limitAt(market, close * (1 + (usual + edge + per * night) / 100), true) } }
    })
    return [...buys, { ...sale(null), day: on }]
  }
  if (t.parts) {
    const { of, limit } = t.parts, fund = t.funds[0]!.ticker
    const terms = (paid: number | undefined, by: number, over: boolean) => ({ over, by, price: paid === undefined ? null : limitAt(market, paid * (1 + by / 100), over) })
    return [
      ...(held.length < of ? [{ day, at: "close", side: "buy", fund, only: terms(closeOf(fund, last), limit, false) } as const] : []),
      ...held.map(({ since, take, until }): Order => ({ day, at: "close", side: "sell", fund, part: since, ...(until! > day && { only: terms(closeOf(fund, since), take!, true) }) })),
    ]
  }
  if (!nightly(t)) return t.late && (t.late === "close" || before) ? t.orders.map((order) => ({ day, at: t.late!, ...order })) : []
  const fund = t.funds[0]!.ticker, past = pasts[fund], out: Order[] = []
  for (let at = day, prior = last, holds = held.length > 0; out.length < 2; prior = at, at = sessionAfter(market, at)) {
    const ahead = now.getTime() < opening(market, at), kept = holds && keeps(t, ahead ? undefined : past, at, prior), buys = t.weekdays.includes(weekdayOf(at))
    if (holds && ahead) {
      const close = past && past.at >= closing(market, prior) ? past.bars.get(prior)?.close : undefined // the last price of a session comes twenty minutes after it
      out.push({ day: at, at: "open", side: "sell", fund, ...(t.keep !== null && { only: { over: false, price: close === undefined ? null : limitAt(market, close * (1 + t.keep / 100), false) } }) })
    }
    if (buys ? kept !== true : kept !== false) out.push({ day: at, at: "close", side: buys ? "buy" : "sell", fund, ...(kept === undefined && { only: buys ? "sold" : "kept" }) })
    holds = buys
  }
  return out.slice(0, 2)
}

/** How high an open is as a rule and how much over it has to be, in one line: "S&P 500 등락률 × 2.3 + 1.7%". */
export function usualText(t: FundTrading, fund: string | null, name: string, digits = 1): string {
  const { usual, per, edge } = t.opens!.find((own) => own.fund === fund)!, over = usual + edge // both in % of the last close
  return `${name} × ${num(per, digits)} ${over < 0 ? "-" : "+"} ${num(Math.abs(over), digits)}%`
}

/** The price of an order: "4,385원 이하". Null where it has none, or none that is known. */
export const limitText = ({ only }: Order, priceOf: (value: number) => string) => (typeof only === "object" && only.price !== null ? `${priceOf(only.price)} ${only.over ? "이상" : "이하"}` : null)
/** When an order is sent, if not in any case: in words where its price is not known yet. `short`: in as few as a picture has room for. */
export function conditionOf(order: Order, t: FundTrading, priceOf: (value: number) => string, short = false): string | null {
  const { at, side, fund, part, only } = order, limit = limitText(order, priceOf)
  if (!only) return part ? (short ? "매도 기한" : "매도 기한이라 가격과 관계없이") : null
  if (typeof only === "string") return (short ? { sold: "시가 매도 시", kept: "시가 미매도 시", bought: "시가 매수 시" } : { sold: "시가에 매도했을 때", kept: "시가에 매도하지 않았을 때", bought: "시가에 매수했을 때" })[only]
  if (limit) return `${at === "open" ? "시가" : "종가"}가 ${limit}일 때`
  const { over, by } = only
  if (t.opens) return short ? `상승률 > ${usualText(t, fund, "S&P")}` : `시가 상승률이 밤사이 ${usualText(t, fund, "S&P 500 등락률")}보다 높을 때`
  if (t.parts && short) return side === "buy" ? `전일 대비 ${pct(by)} 이하` : `매수가 대비 ${pct(by)} 이상`
  if (t.parts) return side === "buy" ? `종가가 전일보다 ${num(by!)}% 넘게 오르지 않았을 때` : `종가가 매수가보다 ${num(by!, 1)}% 이상 높을 때`
  if (at === "open") return short ? `상승률 ${num(t.keep)}% 이하` : `시가 상승률이 ${num(t.keep)}% 이하일 때`
  const end = `${over ? "상위" : "하위"} ${num(100 * (over ? 1 - t.range![1] : t.range![0]))}%`
  return short ? `${over ? "고가권" : "저가권"}(${end}) 마감 시` : `종가가 그날 저가와 고가 사이의 ${end}일 때`
}

/** What a holding has made at the last price, in %. It was bought at the close of its day, or at the open where that is when orders are sent. */
export function madeOf(t: FundTrading, held: Held, pasts: Pasts): number | null {
  const past = pasts[held.fund], bar = past?.bars.get(held.since)
  return past && bar ? (past.price / (t.late === "open" || t.opens ? bar.open : bar.close) - 1) * 100 : null
}
/** The same of all that is held, in equal parts. */
export function madeOfAll(t: FundTrading, held: Held[], pasts: Pasts): number | null {
  const made = held.map((own) => madeOf(t, own, pasts))
  return made.length && made.every((own) => own !== null) ? made.reduce((sum, own) => sum + own, 0) / made.length : null
}
