import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

import type { Board, BoardStrategy, Lines } from "@/lib/schemas"

import { listOf, oneOf, placesOf } from "../components/board/api.ts"
import { NamesSchema } from "../components/board/contract.ts"
import { COLUMN_KEYS, FIRST, folded, placed, rankRows, type RankRow } from "../components/board/rank.ts"
import { fundText, lastingText, leadersText, madeText, monthsText, nameIn, ratioText, switchingText } from "../components/board/words.ts"
import { choicesOf, drawnWith } from "../components/strategy/choices.ts"
import { looksOf, MOST } from "../components/strategy/lines.ts"
import { CONTRACT } from "../lib/contract.ts"
import { findPlaces } from "../lib/search.ts"
import { KEYS, STRATEGIES, strategyPath } from "../lib/strategies.ts"
import config from "../next.config.ts"

const read = (file: string) => JSON.parse(readFileSync(new URL(`../data/${file}.json`, import.meta.url), "utf8"))
const board = CONTRACT.strategies.parse(read("strategies")), lines = CONTRACT["strategy-lines"].parse(read("strategy-lines")) as Lines
const MARKETS = ["KR", "US"] as const

test("under the name of a market a strategy is told without the country, and apart from the others there", () => {
  for (const market of MARKETS) {
    const names = board.strategies.filter((s) => s.market === market || s.market === "ALL").map((s) => nameIn(market, s))
    assert.equal(new Set(names).size, names.length)
  }
  assert.equal(nameIn("ALL", { name: "가치", title: "한국 가치", market: "KR" }), "한국 가치")
  assert.equal(nameIn("KR", { name: "가치", title: "한국 가치", market: "KR" }), "가치")
})

test("few months are called few", () => {
  assert.match(monthsText(2020, 4), /우연일 수 있습니다/)
  assert.doesNotMatch(monthsText(2020, 18), /우연/)
  assert.match(lastingText({ of: 21, kept: 14, chance: 9 }), /21번 중 14번입니다\. 우연이라면 9번쯤입니다\.$/)
  assert.match(lastingText({ of: 21, kept: 9, chance: 9 }), /볼 수 없습니다/)
})

test("who came first year by year follows from the figures", () => {
  const years = (...of: number[]) => ({ years: of, cagr: 1, returns: {} })
  const made = (title: string, more: object) => ({ key: title, title, kind: "factor", market: "KR", beside: "KR", fund: null, made: null, ...more })
  const of = (...strategies: object[]) => ({ years: [2024, 2025, 2026], markets: [{ key: "KR", index: { key: "KOSPI", name: "코스피", ...years(99, 99, 99) } }], strategies }) as unknown as Board
  assert.equal(leadersText(of(made("가", years(3, 1, 1)), made("나", years(1, 3, 1)), made("다", years(1, 1, 3))), "KR"), "3년 동안 전략 3개가 번갈아 1위였습니다.")
  assert.equal(leadersText(of(made("가", years(3, 3, 1)), made("나", years(1, 1, 3))), "KR"), "3년 중 2년은 가가 1위였습니다.")
  assert.match(leadersText(of(made("가", { ...years(3, 3, 1), made: "2026-12-26" }), made("나", years(1, 1, 3))), "KR"), /결과를 보고 규칙을 정한 전략입니다/)
})

test("whether changing strategies paid is told as it was, whichever way it went", () => {
  const told = (index: number, equal: number, state: number, year: number) => switchingText({
    markets: [{ key: "KR", index: { name: "코스피", cagr: index } }],
    strategies: [["분산", equal, "all"], ["순환 상황", state, "state"], ["순환 1년", year, "year"]].map(([name, cagr, by]) => ({ key: name, name, cagr, market: "KR", mix: { by } })),
  } as unknown as Board, "KR")
  assert.equal(told(13, 5, 10, 4), "순환 상황만 분산보다 수익률이 높았지만, 코스피보다 높은 것은 없습니다.")
  assert.equal(told(13, 5, 4, 4), "바꿔 가며 보유한 쪽은 모두 분산보다 수익률이 낮았고, 코스피보다 높은 것은 없습니다.")
  assert.equal(told(3, 5, 10, 9), "바꿔 가며 보유한 쪽이 모두 분산보다 수익률이 높았고, 코스피보다도 모두 높았습니다.")
  assert.equal(told(8, 5, 10, 7), "바꿔 가며 보유한 쪽이 모두 분산보다 수익률이 높았고, 코스피보다 높은 것은 순환 상황뿐입니다.")
  for (const market of MARKETS) assert.match(switchingText(board, market), /습니다\.$|입니다\.$/)
})

test("the ETF of the same idea is told against the strategy by the figures a reader sees", () => {
  const text = (own: number, fund: number) => fundText({ cagr: own, fund: { name: "MTUM", cagr: fund } } as BoardStrategy, 2020)
  assert.equal(text(12.6, 18.8), "비슷한 방식의 ETF인 MTUM은 2020년부터 연평균 18.8%로 이 전략보다 6.2%p 높았습니다.")
  assert.match(text(12.6, 10)!, /2\.6%p 낮았습니다/)
  assert.match(text(12.61, 12.58)!, /같았습니다/)
  assert.equal(fundText({ cagr: 1, fund: null, trade: null }, 2020), null)
})

test("one that trades funds is told beside holding the fund, and with the number of rules that were tried before it", () => {
  const { trade } = board.strategies.find((s) => s.trade)!
  assert.equal(fundText({ cagr: 37.9, trade, fund: { name: "KODEX 레버리지", cagr: 21.3, mdd: -81 } } as BoardStrategy, 2020), "KODEX 레버리지를 계속 보유했다면 2020년부터 연평균 21.3%, 최대 낙폭 -81.0%였습니다.")
  assert.equal(madeText({ made: "2026-12-28", tried: 1400 }), "약 1,400가지 조건을 시험해 2026.12.28에 정한 규칙이라, 앞으로의 수익률은 이보다 낮을 수 있습니다.")
  assert.deepEqual([madeText({ made: "2026-12-28", tried: null })!.slice(0, 10), madeText({ made: null, tried: null })], ["2026.12.28", null])
  assert.deepEqual([1.04, 1.99, 2, 17.78].map(ratioText), ["1.04", "1.99", "2.0", "17.8"])
  for (const s of board.strategies.filter((own) => own.trade || own.mix?.of.some((key) => board.strategies.find((one) => one.key === key)!.trade))) assert.ok(s.made && s.tried, `${s.key}: chosen for what it had made, and its page does not say so`)
})

test("the table counts places from the best in every column, and keeps what has no figure at the end", () => {
  const rows = rankRows(board)
  for (const by of COLUMN_KEYS) {
    const down = placed(rows, { by }), up = placed(rows, { by, turned: true })
    assert.deepEqual(down.map((r) => r.place), rows.map((_, i) => i + 1))
    assert.deepEqual(down.map((r) => r.values[by]), down.map((r) => r.values[by]).sort((a, b) => b! - a!))
    assert.deepEqual(up.map((r) => r.key), down.map((r) => r.key).reverse())
  }
  const gap: RankRow = { ...rows[0]!, key: "new", values: { ...rows[0]!.values, y1: null } }
  for (const turned of [false, true]) assert.deepEqual(placed([gap, ...rows], { by: "y1", turned }).at(-1), { ...gap, place: null })
})

test("before all is asked for, the indices and the followed strategies are there wherever they stand", () => {
  for (const by of COLUMN_KEYS) for (const market of ["ALL", ...MARKETS]) for (const funds of [true, false]) {
    const all = placed(rankRows(board), { by, market, funds }), few = folded(all)
    assert.ok(few.length >= FIRST && few.length <= FIRST + 4)
    assert.deepEqual(all.filter((r) => (r.kind === "index" || r.kind === "followed") && !few.includes(r)), [])
    assert.ok(all.every((r) => (funds || r.kind !== "fund") && (market === "ALL" || r.market === market || r.market === "ALL")))
  }
})

test("the list of the API is the board with a page for each strategy, and without what only one page needs", () => {
  const list = JSON.parse(JSON.stringify(listOf(board)))
  assert.deepEqual(list.strategies.map((s: { path: string }) => s.path), board.strategies.map((s) => `/strategy/${s.key}`))
  for (const s of list.strategies) assert.ok(!("holding" in s) && !("rules" in s) && !("mix" in s))
  assert.equal(list.as_of, board.as_of)
})

test("one strategy of the API brings its own line first, then its index and what else it is measured against", () => {
  for (const { key, kind, fund, beside } of board.strategies) {
    const one = oneOf(board, lines, key)!, drawn = CONTRACT["strategy-lines"].parse(JSON.parse(JSON.stringify(one))).lines.map((l) => l.key)
    assert.equal(drawn[0], key)
    assert.equal(drawn[1], beside === "KR" ? "KOSPI:price" : "SP500:price")
    assert.equal(new Set(drawn).size, drawn.length)
    if (kind === "factor") assert.equal(drawn[2], fund ? `fund:${fund.code}` : undefined, key)
  }
  const moving = board.strategies.find((s) => s.mix?.by === "state")!, equal = board.strategies.find((s) => s.mix?.by === "all" && s.market === moving.market)!
  assert.equal(oneOf(board, lines, moving.key)!.lines[2]!.key, equal.key)
  assert.equal(oneOf(board, lines, equal.key)!.lines.length, 2)
  assert.equal(oneOf(board, lines, "nothing"), null)
})

test("the search finds every strategy by its name, its idea and its ETF", () => {
  const menu = KEYS.map((key) => strategyPath(key) as string), places = placesOf(NamesSchema.parse(JSON.parse(JSON.stringify(listOf(board)))), menu), found = (typed: string) => findPlaces(places, typed).places.map((p) => p.href)
  assert.equal(places.length, board.strategies.length - menu.length)
  for (const s of board.strategies) {
    if (menu.includes(`/strategy/${s.key}`)) continue
    assert.equal(found(s.title)[0], `/strategy/${s.key}`)
    assert.ok(found(s.name).includes(`/strategy/${s.key}`), s.name)
    if (s.fund) assert.ok(found(s.fund.name).includes(`/strategy/${s.key}`), s.fund.name)
    const named = board.strategies.filter((other) => other.name === s.name).length
    assert.ok(found(s.name).slice(0, named).includes(`/strategy/${s.key}`), `${s.name} comes before others of its family`)
  }
})

test("the comparison offers every line, each with something of its own kind to stand beside", () => {
  const choices = choicesOf(board, lines, KEYS.map((key) => ({ key, name: STRATEGIES[key].short, index: STRATEGIES[key].index }))), keys = new Set(choices.map((c) => c.key))
  assert.deepEqual([...keys], lines.lines.map((l) => l.key))
  for (const c of choices) {
    assert.ok(c.group && c.beside.length > 0 && !c.beside.includes(c.key) && c.beside.every((key) => keys.has(key)), c.key)
    if (c.kind !== "index") assert.equal(choices.find((o) => o.key === c.beside[0])!.kind, "index", c.key)
    assert.ok(drawnWith(c, c.beside[0]!, null).length <= MOST, c.key)
  }
  for (const key of KEYS) assert.ok(KEYS.every((other) => drawnWith(choices.find((c) => c.key === key)!, STRATEGIES[key].index, null).includes(other)), "both followed strategies are drawn at first")
  assert.deepEqual(drawnWith(choices[0]!, "KOSPI", ["KOSPI", "SP500"]), [choices[0]!.key, "KOSPI", "SP500"])
})

test("lines drawn together never look the same, and keep their looks while others come and go", () => {
  const all = lines.lines, few = (kind: string, most = MOST) => all.filter((l) => l.kind === kind).slice(0, most)
  for (const drawn of [few("index"), few("fund"), few("factor"), few("mix"), [...few("followed"), ...few("index", 2), ...few("factor", 2), ...few("fund", 1), ...few("mix", 1)]]) {
    const looks = looksOf(drawn), seen = new Set(Object.values(looks).map((l) => `${l.color} ${l.dash}`))
    assert.equal(seen.size, drawn.length)
    assert.deepEqual(looksOf(drawn.slice(1), looks)[drawn[1]!.key], looks[drawn[1]!.key])
  }
  const followed = few("followed")
  assert.equal(new Set(Object.values(looksOf(followed)).map((l) => l.color)).size, followed.length)
})

test("an old address of the comparison still leads to it, and the ranking's own address is left alone", async () => {
  const kept = (await config.redirects!()).filter((r) => r.source === "/strategy")
  assert.ok(kept.every((r) => r.destination === "/strategy/compare" && r.permanent))
  const keys = kept.map((r) => (r.has![0] as { key: string }).key)
  for (const key of ["of", "vs", "lines", "view", "from", "to"]) assert.ok(keys.includes(key), key)
  for (const key of ["market", "sort", "etf"]) assert.ok(!keys.includes(key), key)
})
