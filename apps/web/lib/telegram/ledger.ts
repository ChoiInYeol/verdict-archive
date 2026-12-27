import type { FollowedStrategy } from "@/lib/data"
import type { Nav, Trades } from "@/lib/schemas"

import { lookOf } from "../../components/strategy/lines.ts"
import { pct } from "../format.ts"
import { monthDay } from "../moments.ts"
import { measure } from "../ranges.ts"
import type { Quotes } from "../book.ts"
import { entryOf, rewardOf, upToNow, winsOf, type Levels } from "../signals.ts"
import { pagesOf } from "./book.ts"
import { change, type Block, type Card, type Chart, type Side } from "./card.ts"
import { BACKTEST, indexName, nameOf, priceText, shortDay, TAG, won, wonChange } from "./words.ts"

type Traded = Trades["strategies"]["top3"]
const early = (s: FollowedStrategy, day: string) => (day < (s.record.since ?? s.as_of) ? BACKTEST : null)
export const tradePages = (t: Traded) => pagesOf(t.picks.length)

/** A purchase with its price and return of now, where it is still held. */
export function upToDate(p: Traded["picks"][number], s: Pick<FollowedStrategy, "items" | "leaving">, quotes: Quotes, levels: Levels) {
  const same = (one: { market: string; ticker: string }) => one.market === p.market && one.ticker === p.ticker, item = s.items.find(same)
  const held = p.exit_date === null ? (item && entryOf(item)) ?? s.leaving.find(same) : null
  if (!held?.entry_date) return p
  const { last, return_pct } = upToNow(held, quotes, levels)
  return { ...p, last, return_pct }
}

/** Every purchase that was held within a year: bought when and at what, sold when and at what. */
export function tradesCard(s: FollowedStrategy, traded: Traded, page: number, quotes: Quotes, levels: Levels): Card {
  const reward = rewardOf(s.sold), pages = tradePages(traded), at = Math.min(page, pages), rows = traded.picks.slice((at - 1) * 24, at * 24).map((p) => upToDate(p, s, quotes, levels)), { sold } = s, title = `${TAG[s.key]} TRADES`
  return {
    title: `${s.short} 매매 내역`, color: lookOf(s).color, stamp: ["최근 1년", early(s, traded.since), pages > 1 && `${at}/${pages}`].filter(Boolean).join(", "),
    caption: [`${title}, 1Y`, ...(sold.scored ? [`WIN ${winsOf(sold).rate}, ${reward ? `PAYOFF ${reward.payoff}, TPI ${reward.tpi}` : `AVG ${pct(sold.avg_return_pct)}`}`] : [])],
    blocks: [
      ...(sold.scored ? [{ kind: "facts" as const, facts: [{ label: "승률", text: winsOf(sold).rate }, { label: "평균 이익", ...change(sold.avg_gain_pct) }, { label: "평균 손실", ...change(sold.avg_loss_pct) }, ...(reward ? [{ label: "손익비", text: reward.payoff }, { label: "TPI", text: reward.tpi }] : [])] }] : []),
      { kind: "sheet", heads: ["", "편입일", "편입가", "편출일", "편출/현재가", "원화 수익률"], rows: rows.map((p) => ({ cells: [{ text: nameOf(p) }, { text: p.entry_date ? shortDay(p.entry_date) : "–" }, { text: priceText(p.price, p.market) }, { text: p.exit_date ? shortDay(p.exit_date) : "보유 중" }, { text: priceText(p.last, p.market) }, change(p.return_pct)] })) },
    ],
  }
}

const MOST_FLAGS = 12, GAINS = 6, LOSSES = 4

/** On which days of a chart a strategy bought and sold: named on flags, or as marks where there are too many. */
export function eventsOf(picks: Traded["picks"], dates: string[], color: string): Pick<Chart, "flags" | "marks"> {
  const days = new Map<number, { buy: string[]; sell: string[] }>(), note = (day: string | null, side: Side, name: string) => {
    if (!day || day <= dates[0]! || day > dates.at(-1)!) return
    const at = dates.findIndex((d) => d >= day), own = days.get(at) ?? { buy: [], sell: [] }
    own[side].push(name)
    days.set(at, own)
  }
  for (const p of picks) { note(p.entry_date, "buy", nameOf(p)); note(p.exit_date, "sell", nameOf(p)) }
  const all = [...days].sort(([a], [b]) => a - b)
  if (all.length > MOST_FLAGS) return { marks: all.flatMap(([at, { buy, sell }]) => [...(buy.length ? [{ at, side: "buy" as const }] : []), ...(sell.length ? [{ at, side: "sell" as const }] : [])]) }
  return { flags: all.map(([at, { buy, sell }]) => ({ at, color, name: [...buy.map((n) => `+${n}`), ...sell.map((n) => `-${n}`)].join(" ") })) }
}

/** What an amount has become in a strategy within a year, day by day, and by whose doing: the shares add up to the whole. */
export function assetCard(s: FollowedStrategy, traded: Traded, nav: Nav, capital: number): Card {
  const from = Math.max(0, nav.dates.filter((day) => day <= traded.since).length - 1), last = nav.dates.length - 1, dates = nav.dates.slice(from), color = lookOf(s).color
  const lineOf = (key: string) => { const { values } = nav.lines.find((l) => l.key === key)!; return values.slice(from).map((v) => (capital * v) / values[from]!) }
  const own = lineOf(s.key), index = lineOf(s.index), now = own.at(-1)!, made = now - capital, high = own.indexOf(Math.max(...own)), low = own.indexOf(Math.min(...own)), { mdd } = measure(nav.dates, nav.lines.find((l) => l.key === s.key)!.values, from, last)!
  const by = traded.picks.flatMap((p) => (p.made_pct === null ? [] : [{ name: nameOf(p), day: p.entry_date, gain: (capital * p.made_pct) / 100 }])).sort((a, b) => b.gain - a.gain)
  const gains = by.filter((p) => p.gain > 0), losses = by.filter((p) => p.gain <= 0), told = by.length <= GAINS + LOSSES + 1 ? by : [...gains.slice(0, GAINS), ...losses.slice(-LOSSES)], others = by.filter((p) => !told.includes(p)), sum = (list: { gain: number }[]) => list.reduce((all, p) => all + p.gain, 0)
  const rest = made - sum(by) // the all-weather funds and what rounding leaves
  const rows = [...told.map((p) => ({ name: p.name, gain: p.gain })), ...(others.length ? [{ name: `그 외 ${others.length}종목`, gain: sum(others) }] : []), ...(Math.abs(rest) > capital / 1000 ? [{ name: s.trend ? "올웨더 ETF" : "현금", gain: rest }] : [])], most = Math.max(...rows.map((r) => Math.abs(r.gain)), 1)
  const title = `${TAG[s.key]} ASSET`, words = `${won(capital)} → ${won(now)}`
  return {
    title: `${s.short} 자산 변화`, color, stamp: [`${shortDay(dates[0]!)} – ${shortDay(nav.as_of)}`, early(s, traded.since)].filter(Boolean).join(", "),
    caption: [title, words, `${wonChange(made)} (${pct((made / capital) * 100)})`],
    blocks: [
      { kind: "hero", label: won(capital), figure: { text: won(now) }, beside: [{ text: `${wonChange(made)} (${pct((made / capital) * 100)})`, way: made > 0 ? "up" : made < 0 ? "down" : "flat" }, { text: `최대 낙폭 ${pct(mdd)}` }] },
      { kind: "chart", chart: { words: `${words}, 최고 ${won(own[high]!)} ${monthDay(dates[high]!)}, 최저 ${won(own[low]!)} ${monthDay(dates[low]!)}`, dates, ends: { high: won(own[high]!), low: won(own[low]!) }, lines: [{ name: s.short, color, values: own }, { name: indexName(s.index), color: "--chart-muted", quiet: true, values: index }], ...eventsOf(traded.picks, dates, color) } },
      { kind: "pairs", pairs: [{ label: indexName(s.index), text: won(index.at(-1)!) }, { label: "차이", text: wonChange(now - index.at(-1)!) }] },
      { kind: "shares", title: `${won(capital)} ${wonChange(made)}`, rows: rows.map(({ name, gain }) => ({ name, part: gain / most, figure: { text: wonChange(gain), way: gain > 0 ? "up" : gain < 0 ? "down" : "flat" } })) },
    ] satisfies Block[],
  }
}
