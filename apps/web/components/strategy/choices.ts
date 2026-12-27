import type { Board, Lines, Market } from "@/lib/schemas"

import { byYear } from "../../lib/performance.ts"
import { fallsFrom, measure } from "../../lib/ranges.ts"
import { KINDS } from "../board/words.ts"
import type { Line } from "./lines.ts"

/** A line as the comparison offers it: its place in the lists, what is drawn with it until the reader chooses, the first of which it is measured against, and the day its rule was made. */
export type Choice = Line & { group: string; beside: string[]; made: string | null }

const PLACED = { KR: "한국 전략", US: "미국 전략", ALL: "한국·미국 전략" } as const

/**
 * All that can be drawn. A strategy stands beside its index without dividends, as it has none, and beside the ETF of the same idea; a strategy
 * of strategies beside the others of its country, or else beside those it holds. The followed ones are shown together, each with the index it has to beat.
 */
export function choicesOf(board: Board, { lines }: Lines, followed: { key: string; name: string; index: string }[]): Choice[] {
  const strategies = new Map(board.strategies.map((s) => [s.key, s])), index = new Map(board.markets.map((m) => [m.key, m.index.key]))
  const funds = new Map<string, Market>(board.strategies.flatMap((s) => (s.fund ? [[`fund:${s.fund.code}`, s.beside] as const] : [])))
  const beside = ({ key, kind }: Line): string[] => {
    const own = strategies.get(key)
    if (kind === "followed") {
      const [one, ...others] = [...followed].sort((a, b) => Number(b.key === key) - Number(a.key === key))
      return [one!.index, ...others.flatMap((other) => [other.key, other.index])]
    }
    if (own?.mix) {
      const others = board.strategies.filter((s) => s.mix && s.market === own.market && s !== own).map((s) => s.key)
      return [`${index.get(own.beside)}:price`, ...(others.length ? others : own.mix.of)]
    }
    if (own) return [`${index.get(own.beside)}:price`, ...(own.fund ? [`fund:${own.fund.code}`] : [])]
    return kind === "fund" ? [index.get(funds.get(key)!)!] : lines.filter((l) => l.kind === "index").map((l) => l.key).filter((other) => other !== key).slice(0, 1)
  }
  return lines.map(({ key, name, kind }) => {
    const own = strategies.get(key), line = { key, name: followed.find((f) => f.key === key)?.name ?? name, kind }
    return { ...line, group: kind === "factor" ? PLACED[own!.market] : KINDS[kind], made: own?.made ?? null, beside: [...new Set(beside(line))].filter((other) => other !== key) }
  })
}

/** What is drawn, the reader's line first, then the one it is measured against: `more` as the address has them, or what belongs beside the line. */
export const drawnWith = (own: Choice, versus: string, more: string[] | null) => [...new Set([own.key, versus, ...(more ?? own.beside.slice(1))])]

export type YearRow = Line & { years: (number | null)[]; whole: number | null; mdd: number }
/** A line over all days: every year, the yearly rate and the deepest fall. */
export function yearRow(dates: string[], years: string[], { values, ...line }: Line & { values: number[] }): YearRow {
  const each = byYear(dates, values), whole = measure(dates, values, 0, dates.length - 1)!
  return { ...line, years: years.map((year) => each[year] ?? null), whole: whole.cagr, mdd: whole.mdd }
}
/** The same in the figures of the table beside the chart, for the page before the daily values are there. */
export const wholeOf = (dates: string[], values: number[]) => ({ ...measure(dates, values, 0, dates.length - 1)!, now: fallsFrom(values, 0).at(-1)! })
