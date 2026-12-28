import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

import { fitting, held, ranked, rowsOf, spanOf } from "../lib/board.ts"
import { pct } from "../lib/format.ts"
import { dayText, eveningOf } from "../lib/moments.ts"
import { sessionAfter } from "../lib/prices/session.ts"
import { BoardSchema, UniverseSchema, type Board, type BoardStrategy } from "../lib/schemas.ts"
import { findShares, indexOf } from "../lib/search.ts"
import { leagueCard, LEAGUES, oneEach, regimeCard, strategiesNamed, strategyCard, strategyPages, tagOf, tradingOf, twinOf } from "../lib/telegram/board.ts"
import { captionOf, wordsOf, type Card } from "../lib/telegram/card.ts"
import { nameOf } from "../lib/telegram/words.ts"
import { pricedBy, type Pasts } from "../lib/trade.ts"

const file = (name: string) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), "utf8"))
const board = BoardSchema.parse(file("strategies")), { shares } = UniverseSchema.parse(file("universe")), drawn = board.strategies.filter((s) => s.kind !== "followed") // the others have pictures of their own
const closed = [board.as_of, ...drawn.flatMap((s) => s.trade?.as_of ?? [])].sort().at(-1)! // those that trade funds are ahead of the others until the night
const evening = new Date(`${closed}T19:10:00+09:00`), late = new Date(evening.getTime() + 60 * 86_400_000), MARKETS = ["KR", "US"] as const // the evening of the data, and long after the updates have ended
const FLAWS = /[—·]|NaN|undefined|null|false|Infinity/, both = (card: Card) => `${wordsOf(card)}\n${captionOf(card)}`
const barsOf = (card: Card) => card.blocks.flatMap((b) => (b.kind === "shares" ? b.rows : []))

test("a strategy goes by its name, by that of its file and by what its button says", () => {
  for (const s of board.strategies) {
    for (const words of [s.title, `${s.title} 전략`, s.key, s.key.replaceAll("-", " "), tagOf(s)]) assert.deepEqual(strategiesNamed(board, words).called.map((own) => own.key), [s.key], words)
    // Without a country it is one of a name, and the other is a press away.
    const each = oneEach(strategiesNamed(board, s.name).called), [one] = each
    assert.ok(each.length === 1 && (one === s || twinOf(board, one!) === s), s.name)
  }
  const { called, like } = strategiesNamed(board, "or")
  assert.ok(!called.length && !like.length, "two letters inside a word are no strategy")
})

test("no share is hidden behind a strategy: its whole name and its code are always the share", () => {
  const index = indexOf(shares, { model: [], large: [] })
  for (const { name, ticker } of shares) for (const words of [name, ticker]) if (strategiesNamed(board, words).called.length) assert.equal(findShares(index, words).fit, 0, words)
})

test("all of a country stand in one order over a span, and the index is found among them", () => {
  for (const market of MARKETS) for (const [by, span] of LEAGUES) {
    const card = leagueCard(board, market, by, evening), rows = barsOf(card), all = ranked(rowsOf(board), span, market)
    assert.deepEqual(rows.map((r) => [r.place, r.figure.text]), all.map((r, i) => [i + 1, pct(spanOf(r.own, span))]).filter(([place], i) => Number(place) <= 30 || all[i]!.kind === "index"))
    assert.deepEqual(rows.filter((r) => r.against).map((r) => r.name), [board.markets.find((m) => m.key === market)!.index.name])
    assert.ok(card.stamp!.includes("종가") && card.stamp!.includes("백테스트") && /\n\d+\. (KOSPI|S&P 500) [+-]/.test(captionOf(card)), captionOf(card))
    assert.doesNotMatch(both(card), FLAWS)
  }
})

test("a market is told with what did best in months like this one, the index among them", () => {
  for (const market of MARKETS) {
    const { told, count, strategies, index } = fitting(board, market), card = regimeCard(board, market, evening), rows = barsOf(card), text = wordsOf(card)
    assert.ok(text.includes(told.name) && text.includes(`${count}개월, 백테스트`) && text.includes("200일선") && text.includes(`${board.lasting.of}번 중 ${board.lasting.kept}번`), text)
    assert.deepEqual(rows.filter((r) => !r.against).map((r) => [r.figure.text, r.note]), strategies.slice(0, rows.length - 1).map((s) => [pct(s.mean), `${s.ahead}개월`]))
    assert.deepEqual(rows.filter((r) => r.against).map((r) => [r.name, r.figure.text]), [[index.name, pct(index.mean)]])
    assert.doesNotMatch(both(card), FLAWS)
  }
})

test("a strategy says of which close it is, what it holds, beside what it has to beat, and when it decides next", () => {
  for (const s of drawn) {
    const cards = Array.from({ length: strategyPages(board, s) }, (_, i) => strategyCard(board, s, evening, i + 1)), [first] = cards, text = wordsOf(first!), next = s.holding?.next ?? board.strategies.find((own) => own.key === s.mix?.of[0])?.holding?.next
    for (const said of ["종가", "백테스트", s.title, board.markets.find((m) => m.key === s.beside)!.index.name, pct(s.returns.y1), pct(s.early), pct(s.late), pct(s.mdd), ...(next ? [`다음 리밸런싱: ${dayText(next)}`] : [])]) assert.ok(text.includes(said), `${s.key}, ${said}: ${text}`)
    if (s.holding) assert.ok(s.holding.held.length ? s.holding.held.every((own) => cards.some((card) => wordsOf(card).includes(`\n${nameOf(own)}: `))) : text.includes("현금 100%"), text)
    if (s.mix && next) assert.deepEqual(first!.blocks.flatMap((b) => (b.kind === "sheet" ? b.rows.map((row) => ("cells" in row ? row.cells[0]!.text : "")) : [])), held(board, s.mix)[0]!.strategies.map((own) => own.name))
    for (const card of cards) assert.doesNotMatch(both(card), FLAWS)
  }
})

test("one that trades funds, or a mix of such, says what it holds and orders next, and under which condition", () => {
  const trading = drawn.filter((s) => tradingOf(board, s).length), morning = new Date(evening.getTime() - 13 * 3_600_000)
  assert.ok(trading.some((s) => s.trade) && trading.some((s) => s.mix && strategyPages(board, s) > 1))
  for (const s of trading) for (const now of [morning, evening]) {
    // A day on which every fund moved from 100 to 110 and back to 101, at the edge of what is bought.
    const bar = { open: 100, high: 110, low: 100, close: 101 }, days = Array.from({ length: 40 }, (_, i) => new Date(evening.getTime() - i * 86_400_000).toISOString().slice(0, 10))
    const pasts: Pasts = Object.fromEntries(tradingOf(board, s).flatMap((own) => pricedBy(own.trade!).map((key) => [key, { bars: new Map(days.map((day) => [day, bar])), price: 101, at: evening.getTime() }])))
    for (const known of [pasts, {}]) {
      const cards = Array.from({ length: strategyPages(board, s) }, (_, i) => strategyCard(board, s, now, i + 1, known)), text = cards.map(both).join("\n")
      assert.ok(/HOLD/.test(text) && !/NEXT|다음 리밸런싱/.test(text), text)
      if (s.trade) assert.ok(text.includes("최근 매매") && (text.includes("현금 100%") || text.includes("\n보유\n")), text)
      // It has orders with their session and its hour, or says that there is nothing to trade, or when it will say so.
      if (known === pasts && !s.trade?.average) assert.ok(/다음 주문/.test(text) && /\n\d\d\.\d\d [A-Z]{3} \d\d:\d\d KST (OPEN|CLOSE)\n(BUY|SELL) |\n(NO TRADE|UPDATE) \d\d\.\d\d/.test(text), text)
      for (const card of cards) assert.equal(captionOf(card).split("\n").length, card.caption.length, "nothing under the picture is cut off")
      assert.doesNotMatch(text, FLAWS)
    }
  }
})

test("a mix tells every month before this one once, those with the same strategies in one line", () => {
  const mix = drawn.find((s) => s.mix)!, [one, two, three] = mix.mix!.of as [string, string, string]
  const linesOf = (months: [string, string[]][]) => wordsOf(strategyCard(board, { ...mix, mix: { ...mix.mix!, months: months.map(([month, held]) => ({ month, held })) } }, evening)).split("\n").filter((line) => /^\d\d\.\d\d[~:]/.test(line)).map((line) => line.split(":")[0])
  assert.deepEqual(linesOf([["2025-11", [one, two]], ["2025-12", [two, one]], ["2026-01", [two, one]], ["2026-02", [three, one]], ["2026-03", [one, two]], ["2026-04", [one, two]]]), ["26.03", "26.02", "25.11~26.01"])
  assert.deepEqual(linesOf([["2026-01", [one, two]], ["2026-02", [one, two]], ["2026-03", [two, one]]]), [], "it has held nothing else")
})

test("the ranking is late from the next morning on, and the orders of those that trade funds by the end of their evening", () => {
  const dueOf = (market: "KR" | "US", as_of: string) => Date.parse(`${eveningOf(market, sessionAfter(market, as_of))}T00:00:00+09:00`), hour = 3_600_000, isLate = (card: Card) => /늦어지고 있습니다/.test(wordsOf(card))
  for (const market of MARKETS) {
    const share = drawn.find((s) => s.holding && s.beside === market)!, due = dueOf(market, board.markets.find((m) => m.key === market)!.as_of)
    const cards = (now: Date) => [leagueCard(board, market, "1Y", now), regimeCard(board, market, now), strategyCard(board, share, now)].map(isLate)
    assert.deepEqual([23, 30.9, 31].map((h) => cards(new Date(due + h * hour))), [[false, false, false], [false, false, false], [true, true, true]], "its closes come in the night")
  }
  for (const s of drawn.filter((own) => own.trade)) assert.deepEqual([21.4, 21.5].map((h) => isLate(strategyCard(board, s, new Date(dueOf(s.beside, s.trade!.as_of) + h * hour)))), [false, true], s.key)
})

test("figures whose updates have stopped say so, and nobody is told to trade on them", () => {
  for (const market of MARKETS) for (const card of [leagueCard(board, market, "1Y", late), regimeCard(board, market, late)]) assert.match(wordsOf(card), /갱신이 늦어지고 있습니다/)
  for (const s of drawn) {
    const text = both(strategyCard(board, s, late))
    assert.ok(text.includes("매매하지 마세요") && !/매매 없음|NO TRADE|NEXT/.test(text), text)
  }
})

test("a strategy with more shares than one picture holds is told on several, and a board with more strategies than one holds keeps the index", () => {
  const s = drawn.find((own) => own.holding)!, share = (i: number) => ({ ...shares[i]!, since: board.as_of }), held = Array.from({ length: 45 }, (_, i) => share(i))
  const many: BoardStrategy = { ...s, holding: { ...s.holding!, held: held.map(({ market, ticker, name, since }) => ({ market, ticker, name, since })), came: held, left: held, waiting: [] } }
  const pages = Array.from({ length: strategyPages(board, many) }, (_, i) => strategyCard(board, many, evening, i + 1)), names = pages.map((card) => card.blocks.flatMap((b) => (b.kind === "names" ? b.names.map((n) => n.text) : [])))
  assert.deepEqual([names.map((page) => page.length), names.flat()], [[20, 20, 5], held.map(nameOf)])
  assert.ok(pages[0]!.stamp!.endsWith("1/3") && / 외\s\d+종목/.test(wordsOf(pages[0]!)) && !/편입:|편출:/.test(wordsOf(pages[1]!)))
  const wide: Board = { ...board, strategies: [...board.strategies, ...Array.from({ length: 40 }, (_, i) => ({ ...s, key: `new-${i}`, name: `새 전략 ${i}`, title: `새 전략 ${i}`, returns: { ...s.returns, y1: 1000 + i } }))] }
  const rows = barsOf(leagueCard(wide, s.beside, "1Y", evening)), index = rows.at(-1)!
  assert.ok(rows.length === 31 && index.against && index.place! > 40, JSON.stringify(index))
})
