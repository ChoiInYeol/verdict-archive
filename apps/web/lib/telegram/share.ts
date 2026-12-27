import type { FollowedStrategy } from "@/lib/data"
import type { History } from "@/lib/prices/contract"
import type { Market, Share, Trades } from "@/lib/schemas"
import type { SharePage } from "@/lib/share-page"

import { lookOf } from "../../components/strategy/lines.ts"
import { atOrBefore, average, barOf, isoOf, join, unitFor } from "../bars.ts"
import type { Quotes } from "../book.ts"
import { dayOf, targetLine } from "../calls.ts"
import { direction, num, pct, rounded } from "../format.ts"
import { dayOf as sessionOf, momentText, stampOf } from "../moments.ts"
import { INSTRUMENTS, type InstrumentKey } from "../prices/instruments.ts"
import { MONTH_DAYS, monthsBefore, monthsOf, RANGES, type RangeKey } from "../ranges.ts"
import { findShares, type Index } from "../search.ts"
import type { Levels } from "../signals.ts"
import { order } from "../sizing.ts"
import { phaseOf, standingOf } from "../todo.ts"
import { change, type Block, type Card, type Cells, type Chart, type Fact, type Figure, type Pair } from "./card.ts"
import { upToDate } from "./ledger.ts"
import { hourOf, whenText } from "./today.ts"
import { priceText, shortDay, TAG, weightOf } from "./words.ts"

const MOST = 8 // names to choose from
const LISTED = 2 // reports
const MONTH = 21, YEAR = 252, OLD = 5 * 86_400

/** What a message asks about. `choices`: the words fit several. `code`: no share of this site, but the price source may know it. */
type Sought = { kind: "share"; ticker: string } | { kind: "index"; key: InstrumentKey } | { kind: "choices"; shares: Share[]; more: number } | { kind: "code"; code: string } | null

const ALSO: [InstrumentKey, RegExp][] = [
  ["KOSPI", /^(코스피지수|kospi)$/], ["KOSDAQ", /^(코스닥지수|kosdaq)$/], ["KODEX200", /^(코스피|kospi)200$/], ["KODEX150", /^(코스닥|kosdaq)150$/],
  ["SP500", /^(sp|에스앤피)500$/], ["NASDAQ100", /^(나스닥(지수)?|nasdaq(100)?)$/], ["USDKRW", /^(환율|달러|원달러|달러환율|원달러환율)$/],
]
const plain = (text: string) => text.toLowerCase().replace(/[\s&/]/g, "")

export function seek(index: Index, query: string): Sought {
  const typed = plain(query), key = (Object.keys(INSTRUMENTS) as InstrumentKey[]).find((k) => plain(INSTRUMENTS[k].name) === typed) ?? ALSO.find(([, words]) => words.test(typed))?.[0]
  if (key) return { kind: "index", key }
  const { shares, fit } = findShares(index, query)
  if (fit === 0 || shares.length === 1) return { kind: "share", ticker: shares[0]!.ticker }
  if (/^([a-z]{2,5}|\d{6})$/i.test(typed) && !shares.some((s) => s.ticker.toLowerCase().startsWith(typed))) return { kind: "code", code: typed.toUpperCase() }
  return shares.length ? { kind: "choices", shares: shares.slice(0, MOST), more: shares.length - MOST } : null
}

const FILLER = /(?<=\S) (분석|차트|주가|시세|가격|현재가|목표가|리포트|전망|어때|얼마|보여|알려|해줘|chart|price)\S*/gi
/** "삼성전자 5년": the range named last, and the words without it. What people add, as in "삼성전자 차트 보여줘", is no part of a name. */
export function rangeOf(query: string): { words: string; range: RangeKey } {
  const words = query.replace(FILLER, "").split(" "), named = RANGES.find((r) => ([r.label, r.key] as string[]).includes(words.at(-1)!.toUpperCase()) && r.key !== "ALL")
  return named ? { words: words.slice(0, -1).join(" "), range: named.key } : { words: words.join(" "), range: "1Y" }
}
/** From when prices are asked for: the 200-day average has to be there on the first day shown. */
export const sinceOf = (range: RangeKey, now: Date) => new Date(now.getTime() - (Math.max(monthsOf(range), 12) + 10) * MONTH_DAYS * 86_400_000)

const priceOf = (value: number, market: Market, index: boolean) => (index ? num(value, 2) : priceText(value, market))

type Priced = Extract<Block, { kind: "hero" }> & { beside: Figure[] }
/** The price now, with what it has moved and of when it is. The won is traded around the clock: its rate has a time and no close. */
function pricedAt({ ticker, price: value, previous, at }: History, market: Market, index: boolean, now: Date): Priced {
  const moved = previous ? value - previous : null, digits = index || market === "US" ? 2 : 0
  return {
    kind: "hero", figure: { text: priceOf(value, market, index) },
    beside: [
      ...(moved === null ? [] : [{ text: `${moved > 0 ? "+" : moved < 0 ? "-" : ""}${num(Math.abs(moved), digits)} (${pct((moved / previous!) * 100, 2)})`, way: direction(rounded(moved, digits)) }]),
      { text: now.getTime() / 1000 - at > OLD ? `마지막 거래 ${shortDay(sessionOf(market, at))}` : ticker === "USDKRW" ? momentText(at) : stampOf(market, at, now).text },
    ],
  }
}

/** "MRNA $250.86, +5.12 (+2.08%)" */
const headline = (title: string, priced: Priced | undefined) => [[title, priced?.figure.text].filter(Boolean).join(" "), priced?.beside.find((line) => line.way)?.text].filter(Boolean).join(", ")

type Stand = { fifty: number | null; twoHundred: number | null; high: number; back: (sessions: number) => number | null }
/** How far the price is, in %, from its averages, its highest of a year and where it stood so many sessions ago. */
function standOf({ close, high }: History): Stand {
  const last = close.at(-1)!, from = (value: number | null | undefined) => (value ? (last / value - 1) * 100 : null)
  return { fifty: from(average(close, 50).at(-1)), twoHundred: from(average(close, 200).at(-1)), high: from(Math.max(...high.slice(-YEAR)))!, back: (n) => from(close.at(-1 - n)) }
}

const PLOT = 880 // px of the picture that the candles share

type Flag = { day: string; name: string; color: string }
type Written = (value: number) => string
/** The candles of a range with both averages, the clubs' reports and the days on which the strategies bought and sold the share. */
function chartOf(past: History, market: Market, range: RangeKey, reports: SharePage["reports"], flags: Flag[], write: Written): Chart {
  const end = past.day.length - 1, from = Math.max(0, atOrBefore(past.day, monthsBefore(past.day[end]!, monthsOf(range))))
  const all = join(past, unitFor(end - from + 1, PLOT)), first = barOf(all, from), bars = <T>(column: T[]) => column.slice(first), at = (index: number) => barOf(all, index) - first
  const lines = [{ n: 50, color: "--foreground" }, { n: 200, color: "--chart-muted" }].map(({ n, color }) => {
    const values = average(past.close, n)
    return { name: `${n}일선`, color, values: bars(all.end).map((i) => values[i]!), last: values[end] == null ? "–" : write(values[end]) }
  })
  const inView = reports.flatMap((r) => { const day = dayOf(past, r.date); return day >= from ? [{ ...r, day }] : [] }).sort((a, b) => a.day - b.day)
  const targets = inView.flatMap((r) => { const line = targetLine(r, past, market); return line ? [{ price: line.price, from: at(line.from), to: at(line.to) }] : [] })
  const [high, low] = [Math.max(...past.high.slice(from)), Math.min(...past.low.slice(from))], now = past.close[end]!
  return {
    title: RANGES.find((r) => r.key === range)!.label + { day: "", week: ", 주봉", month: ", 월봉" }[all.unit], dates: bars(all.end).map((i) => isoOf(past.day[i]!)), lines: lines.map(({ name, color, values }) => ({ name, color, quiet: color === "--chart-muted", values })),
    candles: { open: bars(all.open), high: bars(all.high), low: bars(all.low), close: bars(all.close) }, ends: { high: write(high), low: write(low) },
    reports: inView.map((r) => ({ at: at(r.day), name: `${r.club_label}${r.stance === "sell" ? " 매도" : ""}` })), targets,
    flags: flags.flatMap(({ day, name, color }) => { const index = dayOf(past, day); return index >= from ? [{ at: at(index), name, color }] : [] }),
    words: `${RANGES.find((r) => r.key === range)!.label} ${pct((now / past.close[from]! - 1) * 100)}, 최고 ${write(high)}, 최저 ${write(low)}, ${lines.map((l) => `${l.name} ${l.last}`).join(", ")}`,
  }
}

/** Counted from the price now, in sessions as the published ones are. */
const returnsOf = (stand: Stand) => [{ label: "1개월", ...change(stand.back(MONTH)) }, { label: "3개월", ...change(stand.back(3 * MONTH)) }, { label: "1년", ...change(stand.back(YEAR)) }, { label: HIGH, ...change(stand.high) }]
const HIGH = "52주 최고가 대비"
const distances = (stand: Stand): Pair[] => [{ label: "50일선 대비", text: pct(stand.fifty) }, { label: "200일선 대비", text: pct(stand.twoHundred) }]

/** One that is known by its prices alone: an index, or a code that the site has no page for. */
export function priceCard({ title, tag = title, sub, market, index }: { title: string; /** What it is called under the picture. */ tag?: string; sub: string; market: Market; index: boolean }, past: History, range: RangeKey, now: Date): Card {
  const stand = standOf(past), priced = pricedAt(past, market, index, now)
  return {
    title, sub, caption: [headline(tag, priced)],
    blocks: [priced, { kind: "chart", chart: chartOf(past, market, range, [], [], (value) => priceOf(value, market, index)) }, { kind: "facts", facts: returnsOf(stand) }, { kind: "pairs", pairs: distances(stand) }],
  }
}

export type Asked = {
  range: RangeKey; /** The money to count shares for, if a sum was named. */ capital: number | null; strategies: FollowedStrategy[]; trades: Trades; levels: Levels; now: Date
  /** The latest of the share itself, of the index it is compared with, and of the won. */
  quotes: Quotes
}

const MOST_TRADES = 3
/** What each strategy does with the share and has done with it within a year, as rows and as flags for the chart. */
function followedOf({ share }: SharePage, { capital, strategies, trades, levels, quotes, now }: Asked): { blocks: Block[]; pairs: Pair[]; flags: Flag[]; say: string[] } {
  const blocks: Block[] = [], pairs: Pair[] = [], flags: Flag[] = [], say: string[] = [], rows: Cells[] = []
  for (const s of strategies) {
    const at = standingOf(s, share.ticker), color = lookOf(s).color, tag = TAG[s.key], over = phaseOf(s, now) === "ended"
    if (at && !over && (at.state === "sell" || at.state === "buy")) {
      const buys = at.state === "buy"
      blocks.push({ kind: "lead", text: `${s.short} ${buys ? "매수" : "매도"} ${hourOf(at.trade, now)}`, marked: true })
      say.push(`${tag} ${buys ? "BUY" : "SELL"} ${whenText(at.trade, now)}`)
    }
    if (at?.item && !over && (at.state === "buy" || at.state === "held")) {
      const o = capital === null ? null : order(at.item, at.item.weight_pct, capital, levels.usdkrw)
      pairs.push({ label: `${s.short} 비중`, text: weightOf(at.item.weight_pct) }, ...(o ? [{ label: `${s.short} 수량`, text: `${num(o.shares)}주` }] : []))
      if (at.state === "held") say.push(`${tag} HOLD`)
    }
    for (const p of trades.strategies[s.key].picks.filter((one) => one.market === share.market && one.ticker === share.ticker).map((one) => upToDate(one, s, quotes, levels))) {
      if (p.entry_date) flags.push({ day: p.entry_date, name: `${s.short} 편입`, color })
      if (p.exit_date) flags.push({ day: p.exit_date, name: `${s.short} 편출`, color: "--muted-foreground" })
      rows.push({ cells: [{ text: s.short }, { text: p.entry_date ? shortDay(p.entry_date) : "–" }, { text: priceText(p.price, p.market) }, { text: p.exit_date ? shortDay(p.exit_date) : "보유 중" }, { text: priceText(p.last, p.market) }, change(p.return_pct)] })
    }
  }
  return { blocks: [...blocks, ...(rows.length ? [{ kind: "sheet" as const, heads: ["", "편입일", "편입가", "편출일", "편출/현재가", "원화 수익률"], rows: rows.slice(0, MOST_TRADES) }] : [])], pairs, flags, say }
}

function reportsBlock({ share, reports }: SharePage): Block[] {
  if (!reports.length) return []
  const scored = reports.filter((r) => r.target_hit != null)
  return [{
    kind: "sheet", heads: [`리포트 ${reports.length}건${scored.length ? `, 목표가 도달 ${scored.filter((r) => r.target_hit).length}건` : ""}`, "발간일", "목표가", "발간 후"],
    rows: reports.slice(0, LISTED).map((r) => ({ cells: [{ text: `${r.club_label}${r.stance === "sell" ? " 매도" : ""}` }, { text: r.date ? shortDay(r.date) : "–" }, { text: priceText(r.target, share.market) }, change(r.return_pct)] })),
  }]
}

/** One share: its price over time, how strong it is, where it stands in its market, and what the strategies and the clubs make of it. */
export function shareCard(page: SharePage, past: History | null, asked: Asked): Card {
  const { share, stock, industry, places, fund, close } = page, { market } = share, stand = past && standOf(past), ranked = fund?.ranked, rank = stock ?? ranked, write = (value: number) => priceText(value, market)
  const returns: Fact[] = stand ? returnsOf(stand) : [
    { label: "1개월", ...change(rank?.return_1m) }, { label: "3개월", ...change(rank?.return_3m) }, { label: "1년", ...change(rank?.return_12m) }, ...(stock ? [{ label: HIGH, ...change(stock.from_high) }] : []),
  ]
  const { blocks, pairs: held, flags, say } = followedOf(page, asked), pairs: Pair[] = [
    ...(rank ? [{ label: "RS (1~99)", text: `${rank.rs}`, ...(stock?.rs_month_ago == null ? {} : { note: `한 달 전 ${stock.rs_month_ago}` }) }] : []),
    ...(fund?.ranked ? [{ label: "업종 ETF 순위", text: `${fund.of}개 중 ${fund.ranked.rank}위` }] : []),
    ...(industry ? [{ label: "업종 RS", text: num(industry.rs), note: `한 달 전 ${num(industry.rs_month_ago)}` }] : []),
    ...places.map((place) => ({ label: place.label, text: place.text.join("") })), ...(stand && !rank ? distances(stand) : []), ...held,
  ]
  const priced: Priced | undefined = past ? pricedAt(past, market, false, asked.now) : close ? { kind: "hero", figure: { text: write(close.price) }, beside: [{ text: `${shortDay(close.day)} 종가` }] } : undefined
  const title = market === "US" ? share.ticker : page.title
  return {
    title, sub: [market === "US" ? share.name !== title && share.name : share.ticker, fund ? "ETF" : share.industry, page.venue].filter(Boolean).join(", "),
    caption: [headline(title, priced), ...say],
    blocks: [
      ...(priced ? [priced] : []),
      past ? { kind: "chart", chart: chartOf(past, market, asked.range, page.reports, flags, write) } : { kind: "text", lines: [share.symbol ? "지금 시세를 불러올 수 없습니다." : "상장폐지"] },
      ...(rank || stand ? [{ kind: "facts" as const, facts: returns }] : []), ...(pairs.length ? [{ kind: "pairs" as const, pairs }] : []), ...blocks, ...reportsBlock(page),
    ],
  }
}
