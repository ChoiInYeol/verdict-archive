import type { FollowedStrategy } from "@/lib/data"
import type { History } from "@/lib/prices/contract"
import type { Market, Share, Trades } from "@/lib/schemas"
import type { SharePage } from "@/lib/share-page"

import { lookOf } from "../../components/strategy/lines.ts"
import { atOrBefore, average, barOf, isoOf, join, unitFor } from "../bars.ts"
import type { Quotes } from "../book.ts"
import { dayOf, targetLine } from "../calls.ts"
import { direction, num, pct, rounded } from "../format.ts"
import { dayOf as sessionOf, momentText } from "../moments.ts"
import { INSTRUMENTS, type InstrumentKey } from "../prices/instruments.ts"
import { RANGES, type RangeKey } from "../ranges.ts"
import { findShares, type Index } from "../search.ts"
import type { Levels } from "../signals.ts"
import { order } from "../sizing.ts"
import { phaseOf, standingOf } from "../todo.ts"
import { change, type Block, type Card, type Cells, type Chart, type Fact, type Figure, type Pair } from "./card.ts"
import { upToDate } from "./ledger.ts"
import { whenText } from "./today.ts"
import { priceText, shortDay, stampText, TAG, weightOf } from "./words.ts"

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
export const sinceOf = (range: RangeKey, now: Date) => new Date(now.getTime() - (Math.max(RANGES.find((r) => r.key === range)!.days, 366) + 300) * 86_400_000)

const priceOf = (value: number, market: Market, index: boolean) => (index ? num(value, 2) : priceText(value, market))

type Priced = Extract<Block, { kind: "hero" }> & { beside: Figure[] }
/** The price now, with what it has moved and of when it is. The won is traded around the clock: its rate has a time and no close. */
function pricedAt({ ticker, price: value, previous, at }: History, market: Market, index: boolean, now: Date): Priced {
  const moved = previous ? value - previous : null, digits = index || market === "US" ? 2 : 0
  return {
    kind: "hero", figure: { text: priceOf(value, market, index) },
    beside: [
      ...(moved === null ? [] : [{ text: `${moved > 0 ? "+" : moved < 0 ? "-" : ""}${num(Math.abs(moved), digits)} (${pct((moved / previous!) * 100, 2)})`, way: direction(rounded(moved, digits)) }]),
      { text: now.getTime() / 1000 - at > OLD ? `LAST TRADE ${shortDay(sessionOf(market, at))}` : ticker === "USDKRW" ? `${momentText(at)} KST` : stampText(market, at, now) },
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
  const end = past.day.length - 1, from = atOrBefore(past.day, past.day[end]! - RANGES.find((r) => r.key === range)!.days) + 1
  const all = join(past, unitFor(end - from + 1, PLOT)), first = barOf(all, from), bars = <T>(column: T[]) => column.slice(first), at = (index: number) => barOf(all, index) - first
  const lines = [{ n: 50, color: "--foreground" }, { n: 200, color: "--chart-muted" }].map(({ n, color }) => {
    const values = average(past.close, n)
    return { name: `MA${n}`, color, values: bars(all.end).map((i) => values[i]!), last: values[end] == null ? "–" : write(values[end]) }
  })
  const inView = reports.flatMap((r) => { const day = dayOf(past, r.date); return day >= from ? [{ ...r, day }] : [] }).sort((a, b) => a.day - b.day)
  const targets = inView.flatMap((r) => { const line = targetLine(r, past, market); return line ? [{ price: line.price, from: at(line.from), to: at(line.to) }] : [] })
  const [high, low] = [Math.max(...past.high.slice(from)), Math.min(...past.low.slice(from))], now = past.close[end]!
  return {
    title: range + { day: "", week: ", WEEKLY", month: ", MONTHLY" }[all.unit], dates: bars(all.end).map((i) => isoOf(past.day[i]!)), lines: lines.map(({ name, color, values }) => ({ name, color, quiet: color === "--chart-muted", values })),
    candles: { open: bars(all.open), high: bars(all.high), low: bars(all.low), close: bars(all.close) }, ends: { high: write(high), low: write(low) },
    reports: inView.map((r) => ({ at: at(r.day), name: `${r.club_label}${r.stance === "sell" ? " SELL" : ""}` })), targets,
    flags: flags.flatMap(({ day, name, color }) => { const index = dayOf(past, day); return index >= from ? [{ at: at(index), name, color }] : [] }),
    words: `${range} ${pct((now / past.close[from]! - 1) * 100)}, HIGH ${write(high)}, LOW ${write(low)}, ${lines.map((l) => `${l.name} ${l.last}`).join(", ")}`,
  }
}

/** Counted from the price now, in sessions as the published ones are. */
const returnsOf = (stand: Stand) => [{ label: "1M", ...change(stand.back(MONTH)) }, { label: "3M", ...change(stand.back(3 * MONTH)) }, { label: "1Y", ...change(stand.back(YEAR)) }, { label: HIGH, ...change(stand.high) }]
const HIGH = "vs 52W HIGH"
const distances = (stand: Stand): Pair[] => [{ label: "vs MA50", text: pct(stand.fifty) }, { label: "vs MA200", text: pct(stand.twoHundred) }]

/** One that is known by its prices alone: an index, or a code that the site has no page for. */
export function priceCard({ title, sub, market, index }: { title: string; sub: string; market: Market; index: boolean }, past: History, range: RangeKey, now: Date): Card {
  const stand = standOf(past), priced = pricedAt(past, market, index, now)
  return {
    title, sub, caption: [headline(title, priced)],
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
      const asks = `${tag} ${at.state === "buy" ? "BUY" : "SELL"} ${whenText(at.trade, now)}`
      blocks.push({ kind: "lead", text: asks, marked: true })
      say.push(asks)
    }
    if (at?.item && !over && (at.state === "buy" || at.state === "held")) {
      const o = capital === null ? null : order(at.item, at.item.weight_pct, capital, levels.usdkrw)
      pairs.push({ label: `${tag} WEIGHT`, text: weightOf(at.item.weight_pct) }, ...(o ? [{ label: `${tag} QTY`, text: num(o.shares) }] : []))
      if (at.state === "held") say.push(`${tag} HOLD`)
    }
    for (const p of trades.strategies[s.key].picks.filter((one) => one.market === share.market && one.ticker === share.ticker).map((one) => upToDate(one, s, quotes, levels))) {
      if (p.entry_date) flags.push({ day: p.entry_date, name: `${tag} BUY`, color })
      if (p.exit_date) flags.push({ day: p.exit_date, name: `${tag} SELL`, color: "--muted-foreground" })
      rows.push({ cells: [{ text: tag }, { text: p.entry_date ? shortDay(p.entry_date) : "–" }, { text: priceText(p.price, p.market) }, { text: p.exit_date ? shortDay(p.exit_date) : "HOLD" }, { text: priceText(p.last, p.market) }, change(p.return_pct)] })
    }
  }
  return { blocks: [...blocks, ...(rows.length ? [{ kind: "sheet" as const, heads: ["", "BUY", "PRICE", "SELL", "PRICE", "RETURN"], rows: rows.slice(0, MOST_TRADES) }] : [])], pairs, flags, say }
}

function reportsBlock({ share, reports }: SharePage): Block[] {
  if (!reports.length) return []
  const scored = reports.filter((r) => r.target_hit != null)
  return [{
    kind: "sheet", heads: [`REPORTS ${reports.length}${scored.length ? `, HIT ${scored.filter((r) => r.target_hit).length}` : ""}`, "DATE", "TARGET", "RETURN"],
    rows: reports.slice(0, LISTED).map((r) => ({ cells: [{ text: `${r.club_label}${r.stance === "sell" ? " SELL" : ""}` }, { text: r.date ? shortDay(r.date) : "–" }, { text: priceText(r.target, share.market) }, change(r.return_pct)] })),
  }]
}

const PLACES: Record<string, string> = { size: "CAP", earnings: "PER", book: "PBR", roe: "ROE", growth: "PROFIT GROWTH", foreign: "FOREIGN", dividend: "DIVIDEND" }
/** "TOP 12%", "LOW 8%", "#3": where it stands in its market. */
const placeText = ({ key, at, text }: SharePage["places"][number]) => (key === "size" ? `#${text[1].replace("위", "")}` : at >= 50 ? `TOP ${100 - at}%` : `LOW ${at}%`)

/** One share: its price over time, how strong it is, where it stands in its market, and what the strategies and the clubs make of it. */
export function shareCard(page: SharePage, past: History | null, asked: Asked): Card {
  const { share, stock, industry, places, fund, close } = page, { market } = share, stand = past && standOf(past), ranked = fund?.ranked, rank = stock ?? ranked, write = (value: number) => priceText(value, market)
  const returns: Fact[] = stand ? returnsOf(stand) : [
    { label: "1M", ...change(rank?.return_1m) }, { label: "3M", ...change(rank?.return_3m) }, { label: "1Y", ...change(rank?.return_12m) }, ...(stock ? [{ label: HIGH, ...change(stock.from_high) }] : []),
  ]
  const { blocks, pairs: held, flags, say } = followedOf(page, asked), pairs: Pair[] = [
    ...(rank ? [{ label: "RS (1–99)", text: `${rank.rs}`, ...(stock?.rs_month_ago == null ? {} : { note: `1M AGO ${stock.rs_month_ago}` }) }] : []),
    ...(fund?.ranked ? [{ label: "SECTOR ETF", text: `#${fund.ranked.rank} / ${fund.of}` }] : []),
    ...(industry ? [{ label: "SECTOR RS", text: num(industry.rs), note: `1M AGO ${num(industry.rs_month_ago)}` }] : []),
    ...places.map((place) => ({ label: PLACES[place.key] ?? place.label, text: placeText(place) })), ...(stand && !rank ? distances(stand) : []), ...held,
  ]
  const priced: Priced | undefined = past ? pricedAt(past, market, false, asked.now) : close ? { kind: "hero", figure: { text: write(close.price) }, beside: [{ text: `${shortDay(close.day)} CLOSE` }] } : undefined
  const title = market === "US" ? share.ticker : page.title
  return {
    title, sub: [market === "US" ? share.name !== title && share.name : share.ticker, fund ? "ETF" : share.industry, { "코스피": "KOSPI", "코스닥": "KOSDAQ" }[page.venue] ?? (market === "US" ? "US" : "KR")].filter(Boolean).join(", "),
    caption: [headline(title, priced), ...say],
    blocks: [
      ...(priced ? [priced] : []),
      past ? { kind: "chart", chart: chartOf(past, market, asked.range, page.reports, flags, write) } : { kind: "text", lines: [share.symbol ? "NO PRICE NOW" : "DELISTED"] },
      ...(rank || stand ? [{ kind: "facts" as const, facts: returns }] : []), ...(pairs.length ? [{ kind: "pairs" as const, pairs }] : []), ...blocks, ...reportsBlock(page),
    ],
  }
}
