import type { Board, BoardStrategy, Figures, LineKind, Market, MarketState } from "@/lib/schemas"

import { date, num } from "./format.ts"
import { josa } from "./josa.ts"

/**
 * The board of strategies as the pages, the API and the bot tell it. A new file in strategies/ comes out here by itself: nothing below
 * names a strategy.
 */
export const SPANS = { m1: "1개월", m3: "3개월", m6: "6개월", y1: "1년", ytd: "올해", late: "2024년부터", cagr: "2020년부터" } as const
export type Span = keyof typeof SPANS
export const SPAN_KEYS = Object.keys(SPANS) as Span[]
/** Two of them are told by the year. */
export const isYearly = (span: Span) => span === "late" || span === "cagr"
export const spanOf = (own: Figures, span: Span) => (span === "late" || span === "cagr" ? own[span] : own.returns[span])

export const boardPath = (key: string) => `/strategy/${key}`
export const PLACES = { KR: "한국", US: "미국", ALL: "한국·미국" } as const

/** A line of the table of all: a strategy, an index, or an ETF of the same idea that can be bought instead. */
export type Row = { key: string; title: string; kind: LineKind; market: Market | "ALL"; family: string | null; own: Figures; path: string | null }

export function rowsOf(board: Board): Row[] {
  const funds = new Map(board.strategies.flatMap((s) => (s.fund ? [[s.fund.code, { key: `fund:${s.fund.code}`, title: s.fund.name, kind: "fund" as const, market: s.market, family: s.family, own: s.fund, path: null }]] : [])))
  return [
    ...board.strategies.map((s) => ({ key: s.key, title: s.title, kind: s.kind, market: s.market, family: s.family, own: s, path: boardPath(s.key) })),
    ...board.markets.map((m) => ({ key: m.index.key, title: m.index.name, kind: "index" as const, market: m.key, family: null, own: m.index, path: null })),
    ...funds.values(),
  ]
}

/** Those of a market, or all, with the highest over a span first. What has no figure for it comes last. */
export function ranked(rows: Row[], span: Span, market: Market | "ALL" = "ALL"): Row[] {
  return rows.filter((r) => market === "ALL" || r.market === market || r.market === "ALL").sort((a, b) => (spanOf(b.own, span) ?? -Infinity) - (spanOf(a.own, span) ?? -Infinity))
}

/** How a market stands and which strategies did best in the months that began like this one, the best first. Those made of other strategies are left out. */
export function fitting(board: Board, market: Market) {
  const m = board.markets.find((own) => own.key === market)!, at = board.states.findIndex((s) => s.key === m.state)
  const strategies = board.strategies.filter((s) => s.kind !== "mix" && s.beside === market).map((strategy) => ({ strategy, ...strategy.states[at]! })).sort((a, b) => (b.mean ?? -Infinity) - (a.mean ?? -Infinity))
  return { ...m, name: m.name, at, told: board.states[at]!, count: m.months[at]!, index: { ...m.index, mean: strategies[0]?.index ?? null }, strategies }
}

/** 코스피가 2026.10.13부터 200일선 아래에 있고, 지금은 19.1% 낮습니다. */
export function standing({ index, since, gap, state }: { index: { name: string }; since: string; gap: number; state: MarketState }): string {
  const above = state === "turned_up" || state === "up"
  return `${josa(index.name, "이/가")} ${date(since)}부터 200일선 ${above ? "위" : "아래"}에 있고, 지금은 ${num(Math.abs(gap), 1)}% ${gap >= 0 ? "높습니다" : "낮습니다"}.`
}

/** What a strategy of strategies holds this month and held before, by their titles, the latest month first. */
export function held(board: Board, mix: NonNullable<BoardStrategy["mix"]>) {
  const titles = new Map(board.strategies.map((s) => [s.key, s]))
  return [...mix.months].reverse().map(({ month, held: keys }) => ({ month, strategies: keys.map((key) => titles.get(key)!) }))
}

/** The best of each year among the strategies of a market, without those made of others. */
export const bestOf = (board: Board, market: Market | "ALL") => board.years.map((year, at) => {
  const own = ranked(rowsOf(board).filter((r) => r.kind === "factor" || r.kind === "followed"), "cagr", market).filter((r) => r.own.years[at] != null)
  return { year, best: own.sort((a, b) => b.own.years[at]! - a.own.years[at]!)[0] ?? null }
})
