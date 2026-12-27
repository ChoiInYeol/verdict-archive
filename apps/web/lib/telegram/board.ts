import type { Board, BoardStrategy, Figures, Market } from "@/lib/schemas"

import { fitting, held, isYearly, ranked, rowsOf, spanOf, SPANS, type Row } from "../board.ts"
import { pct } from "../format.ts"
import { dayText, hourText, lateAt, monthDay, PLACE } from "../moments.ts"
import { closing, localTime, opening } from "../prices/session.ts"
import { STRATEGIES, type StrategyKey } from "../strategies.ts"
import { conditionOf, madeOf, ordersOf, standing, type Order, type Pasts } from "../trade.ts"
import { pagesOf } from "./book.ts"
import { change, type Block, type Card, type Cells, type Fact, type Pair, type Part } from "./card.ts"
import { marketOf } from "./read.ts"
import { askedOf } from "./today.ts"
import { BACKTEST, dayName, INDEX, nameOf, priceText, shortDay, TAG, weightOf } from "./words.ts"

/**
 * The board of strategies in the bot: all of a country in one order, how its market stands, and one of them. A new file in strategies/
 * comes out here by itself, and nothing below names one.
 */

/** What a strategy is called by its file, without the country: "momentum" of "momentum-kr". */
const stemOf = ({ key, market }: BoardStrategy) => key.replace(new RegExp(`-${market}$`, "i"), "")
/** Under a picture and on a button: MOMENTUM KR, or MOMENTUM among those of its country. */
export const tagOf = (s: BoardStrategy, among = false) => TAG[s.key as StrategyKey] ?? (among ? stemOf(s) : s.key).replaceAll("-", " ").toUpperCase()
/** 모멘텀, 상위 3종목: in a picture of its country. */
const shortOf = (s: BoardStrategy) => STRATEGIES[s.key as StrategyKey]?.short ?? s.name
/** The same strategy in the other country. */
export const twinOf = (board: Board, s: BoardStrategy) => board.strategies.find((own) => own.market !== s.market && stemOf(own) === stemOf(s))

/** A name as it is compared: without its country, spaces and signs, and what people put after it (가치주, 모멘텀 전략). */
const wordsIn = (text: string) => text.toLowerCase().split(/[\s\-_(),.·]+/).filter((word) => word && !marketOf(word) && word !== "strategy")
const bare = (text: string) => wordsIn(text).join("").replace(/주?(전략)?$/, "")
/**
 * The strategies that words may mean, by a name in Korean or by that of the file, with or without a country: those that are called so, or
 * else by what stands before a bracket in their name, and those whose name or family has the words in it, Latin letters only from the start
 * of a word ("or" is no factor).
 */
export function strategiesNamed(board: Board, words: string): { called: BoardStrategy[]; like: BoardStrategy[] } {
  const typed = bare(words), latin = /^[a-z\d]+$/.test(typed), market = words.toLowerCase().split(/[\s-]+/).map(marketOf).find(Boolean), families = new Map(board.families.map((f) => [f.key, f.name]))
  const all = typed.length < 2 ? [] : board.strategies.filter((s) => !market || s.market === market || s.market === "ALL").map((s) => ({ s, names: [s.key, s.name, shortOf(s)] }))
  const has = (name: string) => (latin ? wordsIn(name).some((_, i, own) => own.slice(i).join("").startsWith(typed)) : bare(name).includes(typed))
  const whole = all.filter(({ names }) => names.some((name) => bare(name) === typed)), called = whole.length ? whole : all.filter(({ s }) => bare(s.name.split("(")[0]!) === typed)
  return { called: called.map(({ s }) => s), like: all.filter(({ s, names }) => [...names, families.get(s.family) ?? ""].some(has)).map(({ s }) => s) }
}
/** One for each name: the Korean one where both countries have it, for that has a button for the other. */
export const oneEach = (found: BoardStrategy[]) => [...found].sort((a, b) => a.beside.localeCompare(b.beside)).filter((s, i, all) => all.findIndex((own) => stemOf(own) === stemOf(s)) === i)

const marketIn = (board: Board, key: Market) => board.markets.find((m) => m.key === key)!
const marketOn = (board: Board, market: Market) => ({ market, as_of: marketIn(board, market).as_of })
/** Returns are in won, which has to be said where the shares are American. */
const inWon = (market: Market, what: string) => (market === "US" ? `원화 ${what}` : what)
const indexTag = (key: string) => INDEX[key as keyof typeof INDEX]
/** For figures: that the closes have stopped coming. */
const lateness = (own: { market: Market; as_of: string }, now: Date): Block[] => (now.getTime() < lateAt(own) ? [] : [{ kind: "text", lines: [`${monthDay(own.as_of)} 이후 갱신이 늦어지고 있습니다.`] }])

/** The stretches of time to rank by, as they are asked for. */
export const LEAGUES = [["1M", "m1"], ["3M", "m3"], ["6M", "m6"], ["1Y", "y1"], ["2020", "cagr"]] as const
export type League = (typeof LEAGUES)[number][0]
const spanBy = (by: League) => LEAGUES.find(([name]) => name === by)![1]
const FIRST = 5, LINES = 30, FITTING = 20 // under the picture, and as many as its height has room for: in the order of all, and in a state of the market
const within = <T extends { against?: boolean }>(lines: T[], most: number) => lines.filter((line, i) => i < most || line.against)

/** The strategies, the index and the ETFs of a country, the highest return first: whoever stands over the index has beaten holding it. */
export function leagueCard(board: Board, market: Market, by: League, now: Date): Card {
  const span = spanBy(by), yearly = isYearly(span), { as_of } = marketIn(board, market), strategies = new Map(board.strategies.map((s) => [s.key, s]))
  const nameIn = ({ key, title, kind }: Row): { name: string; tag: string } => {
    const s = strategies.get(key), code = key.split(":")[1]
    if (s) return { name: shortOf(s), tag: tagOf(s, true) }
    return kind === "index" ? { name: title, tag: indexTag(key) } : market === "US" ? { name: `${code} ETF`, tag: code! } : { name: title, tag: title }
  }
  const lines = ranked(rowsOf(board), span, market).map((row, i) => ({ ...nameIn(row), place: i + 1, against: row.kind === "index", quiet: row.kind === "fund", value: spanOf(row.own, span) })), most = Math.max(...lines.map((r) => Math.abs(r.value ?? 0)), 1e-9)
  return {
    title: `${PLACE[market]} 전략 순위, ${SPANS[span]}`, stamp: `${monthDay(as_of)} 종가, ${BACKTEST}`,
    caption: [`${market} STRATEGIES, ${yearly ? `PER YEAR SINCE ${by}` : by}`, ...within(lines, FIRST).map((r) => `${r.place}. ${r.tag} ${pct(r.value)}`)],
    blocks: [
      ...lateness({ market, as_of }, now),
      { kind: "shares", heads: [inWon(market, yearly ? "연평균 수익률" : "수익률")], rows: within(lines, LINES).map(({ name, place, against, quiet, value }): Part => ({ name, place, part: (value ?? 0) / most, figure: against || quiet ? { text: pct(value) } : change(value), against, quiet })) },
    ],
  }
}
/** The strategies to open from there, the best first. */
export const leadersOf = (board: Board, market: Market, by: League) => ranked(rowsOf(board), spanBy(by), market).flatMap((row) => board.strategies.find((s) => s.key === row.key) ?? [])

/** How the market of a country stands, and what the strategies made in the months that began like this one, with the index among them; and how often such an order held later on, so that nobody takes it for certain. */
export function regimeCard(board: Board, market: Market, now: Date): Card {
  const { of: tried, kept, chance } = board.lasting, { as_of, index, state, since, gap, told, count, strategies } = fitting(board, market), above = state === "up" || state === "turned_up"
  const lines = [...strategies.map(({ strategy, mean, ahead }) => ({ name: shortOf(strategy), tag: tagOf(strategy, true), mean, note: `${ahead}개월`, against: false })), { name: index.name, tag: indexTag(index.key), mean: index.mean, note: "", against: true }]
    .sort((a, b) => (b.mean ?? -Infinity) - (a.mean ?? -Infinity)).map((line, i) => ({ ...line, place: i + 1 })), most = Math.max(...lines.map((r) => Math.abs(r.mean ?? 0)), 1e-9)
  return {
    title: `지금 ${PLACE[market]} 시장`, stamp: `${monthDay(as_of)} 종가`,
    caption: [`${market} MARKET: ${state.replace("_", " ").toUpperCase()}`, `${indexTag(index.key)} ${pct(gap)} VS 200D AVG, SINCE ${shortDay(since)}`, ...(count ? [`AVG OF ${count} SIMILAR MONTHS`, ...within(lines, FIRST).map((r) => `${r.place}. ${r.tag} ${pct(r.mean)}`)] : [])],
    blocks: [
      ...lateness({ market, as_of }, now),
      { kind: "lead", text: told.name, strong: true },
      { kind: "facts", facts: [{ label: `${index.name} 200일선 대비`, ...change(gap) }, { label: `200일선 ${above ? "위" : "아래"}`, text: `${shortDay(since)}부터` }] },
      ...(count ? [{
        kind: "shares" as const, title: `2020년부터 이런 시장이던 ${count}개월, ${BACKTEST}`, heads: [inWon(market, "월평균 수익률"), `${index.name}보다 높은 달`] as [string, string],
        rows: within(lines, FITTING).map(({ name, mean, note, against }): Part => ({ name, part: (mean ?? 0) / most, figure: against ? { text: pct(mean) } : change(mean), note, against })),
      }, ...(tried ? [{ kind: "pairs" as const, wide: true, pairs: [{ label: "1~3위였던 전략이 이후에도 상위 절반", text: `${tried}번 중 ${kept}번, 우연이면 ${chance}번` }] }] : [])] : []),
    ],
  }
}

/** Its last trades, in the columns of a spreadsheet. */
const soldSheet = ({ funds, trades }: NonNullable<BoardStrategy["trade"]>): Block => {
  const names = new Map(funds.map((f) => [f.ticker, nameOf(f)])), several = funds.length > 1
  return { kind: "sheet", heads: [several ? "최근 매매" : "최근 매매, 매수일", ...(several ? ["매수일"] : []), "매도일", "수익률"], rows: trades.slice(0, SOLD).map((t) => ({ cells: [...(several ? [{ text: names.get(t.fund)! }] : []), { text: shortDay(t.bought) }, { text: shortDay(t.sold) }, change(t.made)] })) }
}

const YEARS: [string, (own: Figures) => number | null][] = [["1년", (own) => own.returns.y1], ["2020~2023년 연평균", (own) => own.early], ["2024년부터 연평균", (own) => own.late], ["2020년부터 최대 낙폭", (own) => own.mdd]]
const HELD = 20, NAMED = 92, FEW = 40, HEAD = 12 // shares on a picture; letters after a label, where a warning needs the room, and over a column with the issuer of a fund whose name stands below

/** Names up to so many letters, Latin ones being narrower, and how many more there are. */
function listed(shares: { market: Market; ticker: string; name: string }[], most: number): string {
  const names = shares.map(nameOf), wide = names.map((name) => 1 + [...name].reduce((sum, letter) => sum + (letter < "ㄱ" ? 0.75 : 1), 0)), shown = names.filter((_, i) => wide.slice(0, i + 1).reduce((sum, w) => sum + w, 0) <= most)
  return shown.join(", ") + (names.length > shown.length ? ` 외\u00a0${names.length - shown.length}종목` : "")
}
const namesOf = (strategies: BoardStrategy[]) => strategies.map(shortOf).join(", ")
const same = (some: BoardStrategy[], others: BoardStrategy[]) => some.length === others.length && some.every((s) => others.includes(s))
/** What a mix held, months on end with the same strategies in one line, the latest first: "26.01~07". */
function stretchesOf(months: ReturnType<typeof held>): Pair[] {
  const lines: { from: string; to: string; strategies: BoardStrategy[] }[] = [], day = (month: string) => month.slice(2).replace("-", ".")
  for (const { month, strategies } of months) {
    const last = lines.at(-1)
    if (last && same(last.strategies, strategies)) last.from = month
    else lines.push({ from: month, to: month, strategies })
  }
  return lines.map(({ from, to, strategies }) => ({ label: from === to ? day(to) : `${day(from)}~${from.slice(0, 4) === to.slice(0, 4) ? to.slice(5) : day(to)}`, text: namesOf(strategies) }))
}

const NEVER = "2999-12-31"
/** When it decides next: one made of others does so when they do, and one that trades funds goes by no such day. */
const nextOf = (board: Board, s: BoardStrategy) => s.holding?.next ?? board.strategies.flatMap((own) => (s.mix?.of.includes(own.key) && own.holding ? [own.holding.next] : [])).sort()[0]
/** How many pictures the shares of one take. */
export const strategyPages = (s: BoardStrategy) => pagesOf(s.holding?.held.length ?? 0, HELD)

/** Those whose next orders a strategy has: its own, or those of the strategies it is made of. */
export const tradingOf = (board: Board, s: BoardStrategy) => (s.mix ? held(board, s.mix)[0]!.strategies : [s]).filter((own) => own.trade)
const SOLD = 8 // of its last trades
/** What those that trade funds hold and order next, the first order first: in a picture, and under it. */
function tradingBlocks(board: Board, strategies: BoardStrategy[], pasts: Pasts, now: Date): { blocks: Block[]; caption: string[] } {
  const several = strategies.length > 1, each = strategies.map((s) => {
    const { beside: market, trade } = s, own = trade!, state = standing(own, marketOn(board, market), pasts, now)
    return { s, market, own, state, fundOf: (code: string) => nameOf(own.funds.find((f) => f.ticker === code)!), made: madeOf(own, state.held, pasts), orders: ordersOf(own, market, state, pasts, now) }
  })
  const all = each.flatMap(({ market, own, fundOf, orders }) => orders.map((o) => {
    const time = (o.at === "open" ? opening : closing)(market, o.day), { day } = localTime("KR", new Date(time)), hour = hourText(time)
    return { time, name: fundOf(o.fund), side: o.side, when: conditionOf(o, own, (value) => priceText(value, market), true), group: `${dayText(day)} ${hour} ${o.at === "open" ? "시가" : "종가"}`, told: `${o.side.toUpperCase()} ${fundOf(o.fund)} ${dayName(day)} ${hour} KST ${o.at.toUpperCase()}${ifText(o, own, market)}` }
  })).sort((a, b) => a.time - b.time), either = each.some(({ own, orders }) => own.range && orders.length > 1)
  const facts = each.flatMap(({ own: { average }, state, orders }): Fact[] => (average ? [{ label: `${average.name} ${average.days}일선 대비`, ...change(average.gap) }, ...(orders.length ? [] : [state.held ? { label: "매도 조건", text: `${average.days}일선 이탈` } : { label: "매수 조건", text: `${average.days}일선 상회` }])] : []))
  const late = each.filter(({ state, orders }) => state.missing === "close" && !orders.length).map(({ s, state: { last } }) => `${several ? `${s.title}: ` : ""}${monthDay(last)} 종가까지 반영`), [one] = each
  return {
    blocks: [
      !several && !one!.state.held ? { kind: "lead", text: "현금 100%", strong: true }
        : { kind: "sheet", heads: [...(several ? ["전략"] : []), "보유", "매수일", "현재 수익률"], rows: each.map(({ s, state: { held }, fundOf, made }) => ({ cells: [...(several ? [{ text: s.title }] : []), { text: held ? fundOf(held.fund) : "현금" }, { text: held ? shortDay(held.since) : "" }, held ? change(made) : { text: "" }] })) },
      ...(facts.length ? [{ kind: "facts" as const, facts }] : []),
      ...(all.length ? [{ kind: "sheet" as const, heads: ["다음 주문", "", ""], rows: [...new Set(all.map((o) => o.group))].flatMap((group): Cells[] => [
        { group }, ...all.filter((o) => o.group === group).map(({ name, when, side }) => ({ cells: [{ text: name }, { text: when ?? "" }, side === "buy" ? { text: "매수", way: "up" as const } : { text: "매도", way: "down" as const }] })),
      ]) }] : []),
      ...(either || late.length ? [{ kind: "text" as const, lines: [...(either ? ["저가권 마감이 둘이면 더 낮게 마감한 쪽만 매수"] : []), ...late] }] : []),
    ],
    caption: [...each.map(({ s, state: { held }, fundOf }) => `${several ? `${tagOf(s)}: ` : ""}HOLD ${held ? `${fundOf(held.fund)} SINCE ${monthDay(held.since)}` : "CASH"}`), ...all.map((o) => o.told), ...(either ? ["TWO LOW CLOSES: BUY THE LOWER ONE"] : [])],
  }
}
/** The same as `conditionOf` under a picture: " IF OPEN ≤ ₩4,385". */
function ifText({ at, only }: Order, { keep, range }: NonNullable<BoardStrategy["trade"]>, market: Market): string {
  if (!only) return ""
  if (typeof only === "string") return ` IF ${only.toUpperCase()} AT OPEN`
  if (only.price === null) return at === "open" ? ` IF OPEN ≤ ${pct(keep, 0)}` : ` IF CLOSE IN ${only.over ? "TOP" : "LOW"} ${pct(100 * (only.over ? 1 - range![1] : range![0]), 0, false)} OF DAY RANGE`
  return ` IF ${at.toUpperCase()} ${at === "open" ? "≤" : only.over ? ">" : "<"} ${priceText(only.price, market)}`
}

/** One strategy: its returns beside the index and the ETF that can be bought instead, what it holds, and what its last decision changed or what it orders next. */
export function strategyCard(board: Board, s: BoardStrategy, now: Date, page = 1, pasts: Pasts = {}): Card {
  const { as_of, index } = marketIn(board, s.beside), { holding, mix, fund, trade } = s, pages = strategyPages(s), at = Math.min(page, pages), next = nextOf(board, s)
  const asked = askedOf({ market: s.beside, as_of, next: next ?? NEVER, trades: [] }, now), { warning } = asked, traders = tradingOf(board, s), trading = traders.length && asked.phase !== "ended" ? tradingBlocks(board, traders, pasts, now) : null, most = warning ? FEW : NAMED, months = mix ? held(board, mix) : [], [latest] = months
  const others: { name: string; own: Figures }[] = [{ name: index.name, own: index }, ...(fund ? [{ name: s.market === "US" ? `${fund.code} ETF` : trade && fund.name.length > HEAD ? fund.name.replace(/^\w+ /, "") : fund.name, own: fund }] : [])]
  const shares = holding?.held.slice((at - 1) * HELD, at * HELD).map((own) => ({ text: nameOf(own), note: shortDay(own.since) })) ?? []
  const told: Pair[] = [
    ...(holding ? [{ label: `${monthDay(holding.decided)} 편입`, text: listed(holding.came, most) }, { label: `${monthDay(holding.decided)} 편출`, text: listed(holding.left, most) }, { label: "다음 순위", text: listed(holding.waiting, most) }].filter(({ text }) => text) : []),
    ...(months.some(({ strategies }) => !same(strategies, latest!.strategies)) ? stretchesOf(months.slice(1)) : []), ...(next ? [{ label: "다음 리밸런싱", text: dayText(next) }] : []),
  ]
  const blocks: Block[] = [
    ...(warning ? [...(asked.phase === "late" ? [] : [{ kind: "lead" as const, text: asked.seen, marked: asked.phase === "overdue" }]), { kind: "text" as const, lines: [warning] }] : []),
    { kind: "table", title: inWon(s.beside, "수익률"), heads: [shortOf(s).split(" (")[0]!, ...others.map((one) => one.name)], rows: YEARS.map(([name, of]) => ({ name, figures: [change(of(s)), ...others.map(({ own }) => ({ text: pct(of(own)) }))] })) },
  ]
  const holds: Block[] = !holding ? [] : shares.length ? [{ kind: "names", title: `보유 ${holding.held.length}종목`, head: "편입일", names: shares }] : [{ kind: "lead", text: "현금 100%", strong: true }]
  return {
    title: s.title, stamp: [`${monthDay(as_of)} 종가`, BACKTEST, ...(pages > 1 ? [`${at}/${pages}`] : [])].join(", "),
    caption: [
      tagOf(s), `1Y ${pct(s.returns.y1)} (${indexTag(index.key)} ${pct(index.returns.y1)})`,
      ...(holding ? [[holding.held.length ? `HOLD ${holding.held.length}` : "HOLD CASH", holding.came.length && `IN ${holding.came.length}`, holding.left.length && `OUT ${holding.left.length}`].filter(Boolean).join(", ")] : []),
      ...(trading ? trading.caption : latest ? [`HOLD ${latest.strategies.map((own) => tagOf(own, true)).join(", ")}`] : []), ...(warning ? [asked.phase === "late" ? "UPDATE LATE" : asked.state] : next ? [`NEXT ${dayName(next)}`] : []),
    ],
    blocks: at > 1 ? holds : [
      ...blocks, ...holds, ...(trading?.blocks ?? []),
      ...(trade ? [soldSheet(trade)] : []),
      ...(latest && !traders.length ? [{ kind: "sheet" as const, heads: [`${Number(latest.month.slice(5))}월 보유 전략`, "비중", "1개월", "1년"], rows: latest.strategies.map((own) => ({ cells: [{ text: shortOf(own) }, { text: weightOf(100 / latest.strategies.length) }, change(own.returns.m1), change(own.returns.y1)] })) }] : []),
      ...(told.length ? [{ kind: "pairs" as const, wide: true, pairs: told }] : []),
    ],
  }
}
