import type { FollowedStrategy } from "@/lib/data"
import type { Market, Nav, Rank } from "@/lib/schemas"

import { lookOf } from "../../components/strategy/lines.ts"
import { pct } from "../format.ts"
import { monthDay } from "../moments.ts"
import { measure, startIn, startOf, type RangeKey } from "../ranges.ts"
import { change, type Card, type Cells, type Row } from "./card.ts"
import { BACKTEST, bigText, INDEX, TAG } from "./words.ts"

export const RETURN_PERIODS = ["3M", "6M", "1Y", "3Y", "5Y", "ALL"] as const, MARKET_PERIODS = ["1Y", "3Y", "5Y", "10Y", "ALL"] as const

/** What both strategies and the indexes they have to beat have made over a stretch of time. */
export function returnCard(strategies: FollowedStrategy[], nav: Nav, range: RangeKey): Card {
  const last = nav.dates.length - 1, from = startOf(nav.dates, range), month = startIn(nav.dates, 31), long = measure(nav.dates, nav.lines[0]!.values, from, last)?.cagr != null
  const lines = [...strategies.map((s) => s.key as string), ...new Set(strategies.map((s) => s.index))].map((key) => {
    const { values } = nav.lines.find((l) => l.key === key)!, { color, dash } = lookOf({ key }), own = strategies.find((s) => s.key === key)
    return { name: own ? TAG[own.key] : INDEX[key as "KOSPI"], color, dashed: dash !== undefined, own: own !== undefined, values }
  })
  const rows = lines.map(({ name, color, dashed, own, values }): Row => {
    const all = measure(nav.dates, values, from, last)!, figures = [measure(nav.dates, values, month, last)!.change, all.change, ...(long && range !== "1Y" ? [all.cagr] : []), all.mdd]
    return { name, line: { color, dashed }, strong: own, figures: figures.map((value) => (own ? change(value) : { text: pct(value) })) }
  })
  const label = range === "ALL" ? `${nav.dates[0]!.slice(0, 4)}~` : range, early = strategies.some((s) => nav.dates[from]! < (s.record.since ?? s.as_of))
  return {
    title: `RETURN ${label}`, stamp: [`${monthDay(nav.as_of)} CLOSE`, ...(early ? [BACKTEST] : [])].join(", "),
    caption: [`RETURN ${label}`, ...rows.map((r) => `${r.name} ${r.figures[1]!.text}`)],
    blocks: [
      { kind: "chart", chart: { words: `${nav.dates[from]} ~ ${nav.as_of}`, dates: nav.dates.slice(from), lines: lines.map(({ name, color, dashed, own, values }) => ({ name, color, dashed, quiet: !own, values: values.slice(from).map((v) => (v / values[from]! - 1) * 100) })) } },
      { kind: "table", heads: ["1M", label, ...(long && range !== "1Y" ? ["CAGR"] : []), "MDD"], rows },
    ],
  }
}

const YEARS = 10
const LOOK = { KOSPI: { color: "--foreground" }, KOSDAQ: { color: "--chart-muted" }, SP500: { color: "--foreground" } } as const
/** What all shares of the exchanges are worth, month by month, and at the end of each year. */
export function marketCard({ markets }: Rank, market: Market, range: RangeKey): Card {
  const keys = market === "KR" ? (["KOSPI", "KOSDAQ"] as const) : (["SP500"] as const), { days } = markets[keys[0]], from = startOf(days, range), last = days.length - 1
  const lines = keys.map((key) => ({ key, name: INDEX[key], ...LOOK[key], values: markets[key].values })), size = (value: number) => bigText(value * 1e12, market)
  const ends = days.flatMap((day, i) => (i === last || day.slice(0, 4) !== days[i + 1]!.slice(0, 4) ? [i] : [])).slice(-YEARS - 1), rows = ends.slice(1).map((at, k): Cells => ({
    cells: [{ text: at === last ? shortDay(days[at]!) : days[at]!.slice(0, 4) }, ...lines.flatMap(({ values }) => [{ text: size(values[at]!) }, change((values[at]! / values[ends[k]!]! - 1) * 100)])],
  })).reverse()
  const since = (values: number[], at: number) => (values[last]! / values[at]! - 1) * 100, [first] = lines
  return {
    title: market === "KR" ? "KR TOTAL CAP" : "S&P 500 TOTAL CAP", stamp: `${monthDay(days[last]!)} CLOSE${markets[keys[0]].counted[0] < days[last]! || market === "US" ? ", ≈" : ""}`,
    caption: [market === "KR" ? "KR TOTAL CAP" : "S&P 500 TOTAL CAP", ...lines.map(({ name, values }) => `${name} ${size(values[last]!)}`)],
    blocks: [
      { kind: "hero", label: first!.name, figure: { text: size(first!.values[last]!) }, beside: [{ ...change(since(first!.values, from)), text: `${range === "ALL" ? `${days[0]!.slice(0, 4)}~` : range} ${pct(since(first!.values, from))}` }, ...lines.slice(1).map(({ name, values }) => ({ text: `${name} ${size(values[last]!)} (${pct(since(values, from))})` }))] },
      { kind: "chart", chart: { words: lines.map(({ name, values }) => `${name} ${size(values[from]!)} → ${size(values[last]!)}`).join(", "), dates: days.slice(from), ends: (() => { const seen = first!.values.slice(from); return { high: size(Math.max(...seen)), low: size(Math.min(...seen)) } })(), lines: lines.map(({ name, color, values }, i) => ({ name, color, quiet: i > 0, values: values.slice(from) })) } },
      { kind: "sheet", heads: ["", ...lines.flatMap(({ name }) => [name, "Δ"])], rows },
    ],
  }
}
const shortDay = (day: string) => day.slice(0, 7).replace("-", ".")
