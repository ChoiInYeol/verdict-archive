import type { Market } from "@/lib/schemas"

import { num, pct } from "../format.ts"
import { change, type Card, type Figure } from "./card.ts"
import { monthDay, PLACE, stampOf } from "../moments.ts"
import { bigText, nameOf, priceText, sumText } from "./words.ts"

export const ROWS = 20
export const PERIODS = ["1D", "1M", "3M", "1Y"] as const
export type Period = (typeof PERIODS)[number]
/** One share of a list. `value`: what it is ranked by, null where the source did not say. `at`: when its price is of, in seconds. */
export type Ranked = { market: Market; ticker: string; name: string; value: number | null; price: number | null; day: number | null; at: number | null }

export type Ranking = "cap" | "volume" | "gainers" | "losers"
const TITLE: Record<Ranking, string> = { cap: "MARKET CAP", volume: "TRADED VALUE", gainers: "GAINERS", losers: "LOSERS" }
/** The same in a picture. */
const SEEN: Record<Ranking, string> = { cap: "시가총액", volume: "거래대금", gainers: "상승률", losers: "하락률" }, WHILE: Record<Period, string> = { "1D": "하루", "1M": "1개월", "3M": "3개월", "1Y": "1년" }

/** The first shares of a market by one measure, each with a shade as long as its share of the first one's. */
export function rankCard(kind: Ranking, market: Market, rows: Ranked[], { period = "1D", asOf, now, note }: { period?: Period; /** The published day, where the prices are not of now. */ asOf?: string; now: Date; note?: string }): Card {
  const by = kind === "gainers" || kind === "losers", shown = rows.slice(0, ROWS), most = Math.max(...shown.map((r) => Math.abs(r.value ?? 0)), 1e-9), newest = Math.max(...shown.map((r) => r.at ?? 0))
  const title = [market, TITLE[kind], ...(by ? [period] : [])].join(" "), figure = (r: Ranked, write = sumText): Figure => (r.value === null ? { text: "–" } : by ? change(r.value) : { text: write(r.value, market) })
  const priced = shown.some((r) => r.price !== null)
  return {
    title: `${PLACE[market]} ${SEEN[kind]} 순위${by ? `, ${WHILE[period]}` : ""}`, stamp: newest ? stampOf(market, newest, now).text : asOf ? `${PLACE[market]} ${monthDay(asOf)} 종가` : undefined, ...(note ? { sub: note } : {}),
    caption: [title, ...shown.slice(0, 5).map((r, i) => `${i + 1}. ${nameOf(r)} ${r.value === null ? pct(r.day) : figure(r, bigText).text}`)],
    blocks: [{ kind: "sheet", heads: ["", ...(priced ? ["현재가"] : []), ...(by ? [WHILE[period]] : [SEEN[kind], WHILE["1D"]])], rows: shown.map((r, i) => ({
      place: i + 1, bar: Math.abs(r.value ?? 0) / most, cells: [{ text: nameOf(r) }, ...(priced ? [{ text: r.market === "US" || r.price === null ? priceText(r.price, r.market) : `₩${num(r.price)}` }] : []), figure(r), ...(by ? [] : [change(r.day)])],
    })) }],
  }
}
