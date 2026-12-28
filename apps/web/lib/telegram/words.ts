import type { BoardStrategy, Market } from "@/lib/schemas"

import { num, pct } from "../format.ts"
import { dayOf, hourText, momentText, monthDay } from "../moments.ts"
import { INSTRUMENTS } from "../prices/instruments.ts"
import { closing, isMoving, localTime } from "../prices/session.ts"
import type { FundOf } from "../signals.ts"
import { STRATEGIES, type StrategyKey } from "../strategies.ts"

/**
 * The words of the bot. Its pictures are in Korean, in the words that brokers use. What Telegram itself writes, the lines under a
 * picture and the buttons, is read by people who share no language: names, figures and the short English of every trading screen.
 * Neither has sentences.
 */
export const TAG: Record<StrategyKey, string> = { top3: "TOP 3", dual: "DUAL" }
/** What a strategy is called by its file, without the country: "momentum" of "momentum-kr". */
export const stemOf = ({ key, market }: BoardStrategy) => key.replace(new RegExp(`-${market}$`, "i"), "")
/** Under a picture and on a button: MOMENTUM KR, or MOMENTUM among those of its country. */
export const tagOf = (s: BoardStrategy, among = false) => TAG[s.key as StrategyKey] ?? (among ? stemOf(s) : s.key).replaceAll("-", " ").toUpperCase()
/** 모멘텀, 상위 3종목: in a picture of its country. */
export const shortOf = (s: BoardStrategy) => STRATEGIES[s.key as StrategyKey]?.short ?? s.name

export const INDEX: Record<FundOf | "KOSDAQ", string> = { KOSPI: "KOSPI", KOSDAQ: "KOSDAQ", SP500: "S&P 500", NASDAQ100: "NASDAQ 100" }
export const BACKTEST = "백테스트"
/** 코스피, 나스닥 100: an index in a picture. */
export const indexName = (key: keyof typeof INDEX) => INSTRUMENTS[key].name

/** An American share goes by its ticker, a Korean one by its name: its code says nothing to anyone. */
export const nameOf = ({ market, ticker, name }: { market: Market; ticker: string; name: string }) => (market === "US" ? ticker : name)

export const won = (value: number) => `${Math.round(value) < 0 ? "-" : ""}₩${num(Math.abs(Math.round(value)))}`
export const wonChange = (value: number) => `${Math.round(value) > 0 ? "+" : ""}${won(value)}`
export const priceText = (value: number | null, market: Market) => (value === null ? "–" : market === "US" ? `$${num(value, 2)}` : `₩${num(value)}`)
/** ₩1,287T, ₩0.42T, $5.02T, $38.4B. */
export function bigText(value: number, market: Market): string {
  const [sign, unit, size] = market === "KR" ? ["₩", "T", 1e12] : ["$", value >= 1e12 ? "T" : "B", value >= 1e12 ? 1e12 : 1e9], n = value / (size as number)
  return `${sign}${num(n, n < 10 ? 2 : n < 1000 ? 1 : 0)}${unit}`
}
/** The same in a picture: 1,287조원, 4,200억원, 5.02조 달러. */
export function sumText(value: number, market: Market): string {
  const n = value / (value >= 1e12 ? 1e12 : 1e8)
  return `${value >= 1e12 ? `${num(n, n < 10 ? 2 : n < 1000 ? 1 : 0)}조` : `${num(n)}억`}${market === "KR" ? "원" : " 달러"}`
}
export const weightOf = (weight: number) => pct(weight, Number.isInteger(weight) ? 0 : 1, false)

/** 25.11.10 */
export const shortDay = (day: string) => day.slice(2).replaceAll("-", ".")
/** 12.28 MON */
export const dayName = (day: string) => `${monthDay(day)} ${["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"][new Date(day).getUTCDay()]}`

/** Of when a price is: "KR 12.24 CLOSE", "US 23:41 KST". Korean prices come 20 minutes late. */
export function stampText(market: Market, seconds: number, now: Date): string {
  const day = dayOf(market, seconds)
  if (day === localTime(market, now).day && isMoving(market, now)) return `${market} ${hourText(seconds * 1000)} KST${market === "KR" ? ", 20 MIN DELAY" : ""}`
  return seconds * 1000 >= closing(market, day) ? `${market} ${monthDay(day)} CLOSE` : `${market} ${momentText(seconds)} KST`
}
