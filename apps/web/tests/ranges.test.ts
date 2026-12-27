import assert from "node:assert/strict"
import { test } from "node:test"

import { toColumns, toRows } from "../lib/columns.ts"
import { measure, monthsBefore, rangesFor, startIn, startOf } from "../lib/ranges.ts"

const daily = Array.from({ length: 1500 }, (_, i) => new Date(Date.UTC(2022, 10, 14) + i * 86_400_000).toISOString().slice(0, 10))

test("only ranges shorter than the data and with a few points in them are offered", () => {
  assert.deepEqual(rangesFor(daily), ["3M", "6M", "1Y", "3Y", "ALL"])
  const monthly = daily.filter((d) => d.endsWith("-01"))
  assert.deepEqual(rangesFor(monthly), ["1Y", "3Y", "ALL"]) // three points say nothing about three months
  assert.equal(startOf(daily, "ALL"), 0)
  assert.equal(daily[startOf(daily, "1Y")], daily.at(-1)!.replace(/^\d+/, (year) => `${Number(year) - 1}`))
})

test("a month goes back to the same day, or to the last close before it", () => {
  const day = (iso: string) => Date.parse(iso) / 86_400_000
  for (const [from, months, to] of [["2026-12-24", 1, "2026-11-24"], ["2026-03-31", 1, "2026-02-28"], ["2024-02-29", 12, "2023-02-28"], ["2026-01-15", 3, "2025-10-15"]] as const) assert.equal(monthsBefore(day(from), months), day(to))
  const dates = ["2026-11-20", "2026-11-23", "2026-11-25", "2026-12-24"]
  assert.equal(dates[startIn(dates, 1)], "2026-11-23")
  assert.equal(startIn(dates, 3), 0)
})

test("growth and the deepest fall are those of the days in view, past gaps in the data", () => {
  const dates = ["2024-01-01", "2024-07-01", "2025-01-01", "2026-01-01"]
  const all = measure(dates, [100, 200, 100, 400], 0, 3)!
  assert.equal(all.change, 300)
  assert.equal(all.mdd, -50)
  assert.ok(Math.abs(all.cagr! - 100) < 0.5)
  const half = measure(dates, [null, 200, 150, null], 0, 3)!
  assert.deepEqual([half.change, half.mdd, half.cagr], [-25, -25, null])
  assert.equal(measure(dates, [null, 5, null, null], 0, 3), null)
})

test("rows survive the trip as columns", () => {
  const rows = [{ ticker: "005930", rs: 70, industry: null }, { ticker: "NVDA", rs: null, industry: "반도체" }]
  assert.deepEqual(toRows(JSON.parse(JSON.stringify(toColumns(rows)))), rows)
  assert.deepEqual(toRows(toColumns([])), [])
})
