import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

import { bestOf, fitting, held, isYearly, ranked, rowsOf, SPAN_KEYS, spanOf, standing } from "../lib/board.ts"
import type { Board, Lines } from "../lib/schemas.ts"

const read = (file: string) => JSON.parse(readFileSync(new URL(`../data/${file}.json`, import.meta.url), "utf8"))
const board = read("strategies") as Board, lines = read("strategy-lines") as Lines

test("every line of the table has its daily values, so that all of them can be drawn", () => {
  const drawn = new Set(lines.lines.map((l) => l.key))
  for (const row of rowsOf(board)) assert.ok(drawn.has(row.kind === "index" ? `${row.key}:price` : row.key), row.key)
  assert.equal(new Set(rowsOf(board).map((r) => r.key)).size, rowsOf(board).length)
})

test("the highest over a span comes first, whatever kind it is", () => {
  for (const span of SPAN_KEYS) {
    const values = ranked(rowsOf(board), span).map((r) => spanOf(r.own, span) ?? -Infinity)
    assert.deepEqual(values, [...values].sort((a, b) => b - a))
  }
  assert.ok(ranked(rowsOf(board), "m3", "KR").every((r) => r.market !== "US"))
  assert.deepEqual(SPAN_KEYS.filter(isYearly), ["late", "cagr"])
})

test("a market is told with the strategies that did best in months like this one", () => {
  for (const market of ["KR", "US"] as const) {
    const own = fitting(board, market), means = own.strategies.map((s) => s.mean ?? -Infinity)
    assert.equal(own.told.key, own.state)
    assert.deepEqual(means, [...means].sort((a, b) => b - a))
    assert.ok(own.strategies.length > 5 && own.strategies.every((s) => s.strategy.kind !== "mix" && s.months === own.count && s.ahead <= s.months))
  }
})

test("where the index is, in a sentence", () => {
  assert.equal(standing({ index: { name: "코스피" }, since: "2026-10-13", gap: -19.06, state: "turned_down" }), "코스피가 2026.10.13부터 200일선 아래에 있고, 지금은 19.1% 낮습니다.")
  assert.equal(standing({ index: { name: "S&P 500" }, since: "2026-12-24", gap: 0.54, state: "turned_up" }), "S&P 500이 2026.12.24부터 200일선 위에 있고, 지금은 0.5% 높습니다.")
})

test("a strategy of strategies says what it holds, the latest month first", () => {
  const mixes = board.strategies.filter((s) => s.mix)
  assert.ok(mixes.length)
  for (const { mix } of mixes) {
    const months = held(board, mix!)
    assert.equal(months[0]!.month, board.as_of.slice(0, 7))
    assert.ok(months.every((m) => m.strategies.length && m.strategies.every((s) => mix!.of.includes(s.key))))
  }
})

test("the best of a year is a strategy of its own", () => {
  for (const { best } of bestOf(board, "ALL")) assert.ok(best && best.kind !== "mix" && best.kind !== "index")
})
