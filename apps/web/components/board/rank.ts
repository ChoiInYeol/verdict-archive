import type { Board } from "@/lib/schemas"

import { rowsOf, type Row } from "../../lib/board.ts"

/** The columns of the table of all, each a way to rank them: the higher figure is always the better one, a fall being negative. */
export const COLUMNS = [
  { key: "m1", label: "1개월", order: "1개월 수익률순" }, { key: "m3", label: "3개월", order: "3개월 수익률순" }, { key: "y1", label: "1년", order: "1년 수익률순" },
  { key: "early", label: "2020~2023년", detail: "연평균(CAGR)", order: "2020~2023년 수익률순" }, { key: "late", label: "2024년부터", detail: "연평균(CAGR)", order: "2024년부터 수익률순" },
  { key: "mdd", label: "가장 크게 떨어진 폭", detail: "2020년부터(MDD)", order: "덜 떨어진 순" },
] as const
export type Column = (typeof COLUMNS)[number]["key"]
export const COLUMN_KEYS = COLUMNS.map((c) => c.key)

export type RankRow = Pick<Row, "key" | "title" | "kind" | "market" | "path"> & { values: Record<Column, number | null> }
export type Placed = RankRow & { place: number | null }

/** Every line of the board with the figures of the table, and no more than that: the browser gets all of them. */
export const rankRows = (board: Board): RankRow[] =>
  rowsOf(board).map(({ key, title, kind, market, path, own: { returns: { m1, m3, y1 }, early, late, mdd } }) => ({ key, title, kind, market, path, values: { m1, m3, y1, early, late, mdd } }))

/** Those of a market in the order of a column, each with its place counted from the best. What has no figure there comes last. */
export function placed(rows: RankRow[], { by, turned = false, market = "ALL", funds = true }: { by: Column; turned?: boolean; market?: string; funds?: boolean }): Placed[] {
  const of = rows.filter((r) => (market === "ALL" || r.market === market || r.market === "ALL") && (funds || r.kind !== "fund"))
  const known = of.filter((r) => r.values[by] !== null).sort((a, b) => b.values[by]! - a.values[by]!).map((r, i) => ({ ...r, place: i + 1 }))
  return [...(turned ? known.reverse() : known), ...of.filter((r) => r.values[by] === null).map((r) => ({ ...r, place: null }))]
}

export const FIRST = 10
/** What stands there before the reader asks for all: the first ten, and wherever they are, the indices and the strategies told every evening. */
export const folded = (rows: Placed[]) => rows.filter((r, i) => i < FIRST || r.kind === "index" || r.kind === "followed")
