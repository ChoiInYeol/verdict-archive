import type { Board, BoardStrategy, Figures, LineKind, Lines } from "@/lib/schemas"
import type { Place } from "@/lib/search"

import { boardPath } from "../../lib/board.ts"
import { pct } from "../../lib/format.ts"
import type { Names } from "./contract.ts"

/** What GET /api/strategies answers: the board as it is ranked, each strategy with its page. The rules and what is held come with one strategy. */
export function listOf({ strategies, ...board }: Board) {
  return {
    ...board,
    strategies: strategies.map(({ key, name, title, kind, market, beside, family, idea, made, returns, cagr, early, late, mdd, now, years, states, fund, turnover, sold }) => (
      { key, name, title, kind, path: boardPath(key), market, beside, family, idea, made, returns, cagr, early, late, mdd, now, years, states, fund, turnover, sold }
    )),
  }
}

/**
 * What a strategy is measured against, each with the key of its daily line: its index without dividends, then the ETF of the same idea or,
 * for one that goes from strategy to strategy, the one that holds all of them.
 */
export function besideOf(board: Board, { key, market, beside, fund, mix }: BoardStrategy): { key: string; name: string; kind: LineKind; own: Figures }[] {
  const { index } = board.markets.find((m) => m.key === beside)!, equal = mix && board.strategies.find((s) => s.mix?.by === "all" && s.market === market && s.key !== key)
  return [
    { key: `${index.key}:price`, name: index.name, kind: "index", own: index },
    ...(fund ? [{ key: `fund:${fund.code}`, name: fund.name, kind: "fund" as const, own: fund }] : []),
    ...(equal ? [{ key: equal.key, name: equal.title, kind: equal.kind, own: equal }] : []),
  ]
}

/**
 * What GET /api/strategies/{key} answers: all of one strategy, and the daily lines of it and of what it is measured against, each 100 on the
 * first day. Null for a key that is not on the board.
 */
export function oneOf(board: Board, { dates, lines }: Lines, key: string) {
  const strategy = board.strategies.find((s) => s.key === key)
  if (!strategy) return null
  const { as_of, index } = board.markets.find((m) => m.key === strategy.beside)!
  return { as_of, strategy, index, dates, lines: [key, ...besideOf(board, strategy).map((other) => other.key)].map((line) => lines.find((l) => l.key === line)!) }
}

/**
 * The strategies as places of the search, out of the first answer: found by their title, by the idea without its country, in Korean or as
 * its file is called, by their family and by the ETF of the same idea. Those that are in the menu are left to it.
 */
export const placesOf = ({ families, strategies }: Names, menu: string[]): Place[] =>
  strategies.filter((s) => !menu.includes(s.path)).map(({ key, name, title, path, family, fund, returns }) => (
    { href: path, name: title, note: `1년 ${pct(returns.y1)}`, also: [name, key, ...families.flatMap((f) => (f.key === family ? [`${f.name} 전략`] : [])), ...(fund ? [fund.name] : [])] }
  ))

/** Both answers are made with the pages and stay as they are until the next evening's are. */
export const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "public, max-age=300, s-maxage=86400" } })
