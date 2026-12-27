import type { FollowedStrategy } from "@/lib/data"
import type { IdeaItem, Nav, Purchase } from "@/lib/schemas"

import { lookOf } from "../../components/strategy/lines.ts"
import { bookNow, type Quotes } from "../book.ts"
import { date, pct, price } from "../format.ts"
import { monthDay, stampOf } from "../moments.ts"
import { fallsFrom, startIn } from "../ranges.ts"
import { dayBy, earlyText, entryOf, fundOf, sinceText, upToNow, winsOf, type Levels } from "../signals.ts"
import { groupsOf, reasonOf, weightText, type Group } from "../sizing.ts"
import { whenText } from "../todo.ts"
import { beside, change, LONG, type Block, type Card, type Fact, type Item, type Row } from "./card.ts"
import { askedOf } from "./orders.ts"

const LISTED = 5, YEAR = 366 // shares that leave or have left; days
const BASIS = "수익률은 환율과 거래비용을 반영한 원화 기준입니다.", EARLY = "백테스트 포함"
const publishedOn = ({ record, as_of }: FollowedStrategy) => record.since ?? as_of

/** What a share has made since it came in, and from which price to which. */
const madeOf = (p: Purchase, asOf: string, weight?: number): Item => ({
  name: p.name, note: [p.entry_date && `${dayBy(p.entry_date, asOf)} 편입`, weight !== undefined && weightText(weight)].filter(Boolean).join(", "),
  ...(p.entry_date ? { figure: change(p.return_pct), beside: `${price(p.price, p.market)} → ${price(p.last, p.market)}` } : { figure: { text: "편입 예정" }, beside: price(p.last, p.market) }),
})

/** One group of the holdings, each share or fund up to the price now. */
function heldBlock({ name, weight, items, key }: Group<IdeaItem>, s: FollowedStrategy, quotes: Quotes, levels: Levels, now: Date, dense: boolean): Block {
  const trade = askedOf(s, now).due.find((t) => t.market === (key === "FUNDS" ? "US" : key)), when = trade && `${whenText(trade.market, trade.day, now)} 매매 후`
  const own = s.trend ? `${name} ${weightText(weight)}${when ? `, ${when}` : ""}` : when ? `${when} 보유` : "보유 종목"
  return {
    kind: "list", dense, marked: when !== undefined, head: [own, items.some((i) => i.signal) ? "현재 수익률" : "비중"],
    items: items.map((item): Item => {
      const entry = entryOf(item), last = quotes[item.ticker]?.price ?? item.price, made = entry && madeOf({ ...upToNow(entry, quotes, levels), last }, s.as_of, item.weight_pct)
      if (!made) return { name: item.name, ...(item.rs === null ? { note: reasonOf(item) } : {}), figure: { text: weightText(item.weight_pct) }, beside: price(last, item.market) }
      return item.rs === null ? { ...made, note: `${reasonOf(item)}, ${weightText(item.weight_pct)}` } : made // a fund goes by its code: what it holds says more than the day it came in
    }),
  }
}

/** The latest prices the holdings are told at: "국내 12.24 종가, 미국 12.23 종가", or "12.24 종가" where one day says it all. */
function stampsOf(items: IdeaItem[], quotes: Quotes, now: Date): string {
  const newest = (["KR", "US"] as const).flatMap((market) => {
    const at = Math.max(...items.filter((i) => i.market === market).map((i) => quotes[i.ticker]?.at ?? 0))
    return at > 0 ? [stampOf(market, at, now).text] : []
  })
  const [first, second = first] = newest.map((text) => text.replace(/^\S+ (?=[\d.]+ 종가$)/, ""))
  return first === undefined || first === second ? first ?? "" : newest.join(", ")
}

/** What a strategy holds now and what each share has made since it came in. A long list takes two pictures: in one it would be too high to read. */
export function bookCards(s: FollowedStrategy, quotes: Quotes, levels: Levels, now: Date): Card[] {
  const { signal, track, as_of, items } = s, { phase, state, trading, due, blocks } = askedOf(s, now), moved = bookNow(items, quotes, levels.usdkrw), dense = items.length > LONG, color = lookOf(s).color
  const title = `${s.name} ${phase === "ended" ? "마지막" : "현재"} 포트폴리오`, stamp = moved ? stampsOf(items, quotes, now) : `${monthDay(as_of)} 종가`
  const facts: Fact[] = [
    ...(signal?.indexes.map((i) => ({ label: fundOf(i.key), ...beside(i.return_pct) })) ?? []),
    ...(moved && !trading && phase !== "ended" ? [{ label: "하루 수익률", ...change(moved.today, 2) }] : []),
    ...(track ? [{ label: `${monthDay(track.since)} 공개 후`, ...change(track.values.at(-1)) }] : []),
  ]
  const [first, ...others] = groupsOf(items).map((group) => heldBlock(group, s, quotes, levels, now, dense)), leaving = s.leaving.slice(0, LISTED).map((p) => madeOf(upToNow(p, quotes, levels), as_of))
  const more: Block[] = [...others, ...(leaving.length ? [{ kind: "list" as const, dense, head: [`편출 예정${s.leaving.length > LISTED ? ` ${s.leaving.length}종목 중 ${LISTED}종목` : ""}`, "현재 수익률"] as [string, string], items: leaving }] : [])]
  const early = signal && signal.day < publishedOn(s) ? earlyText([signal.day], publishedOn(s)) : null
  const card: Card = {
    title: s.name, color, stamp, caption: [title, ...(trading ? [state, ...due.flatMap((t) => t.lines)] : [])],
    blocks: [
      ...(trading || phase === "ahead" || phase === "tonight" ? [] : blocks), // what is wrong stands before the figures
      ...(signal ? [{ kind: "hero" as const, label: `누적 수익률 (${sinceText(signal, as_of, publishedOn(s))})`, figure: change(signal.return_pct) }] : []),
      ...(facts.length ? [{ kind: "facts" as const, facts }] : []), first!, ...(dense ? [] : more),
    ],
    notes: [...(moved ? [] : [`지금 시세를 받지 못해 ${date(as_of)} 종가로 적었습니다.`]), BASIS, ...(early ? [early] : [])],
  }
  return dense && more.length ? [card, { title: s.name, color, stamp, blocks: more, caption: [`${title} (이어서)`], notes: [] }] : [card]
}

/** What both strategies and the indexes they have to beat made within the last year, in one plot and in figures. */
export function yearCard(strategies: FollowedStrategy[], nav: Nav): Card {
  const last = nav.dates.length - 1, from = startIn(nav.dates, YEAR), since = (values: number[], at: number) => (values[last]! / values[at]! - 1) * 100
  const lines = [...strategies.map((s) => s.key), ...new Set(strategies.map((s) => s.index))].map((key) => {
    const { name, values } = nav.lines.find((l) => l.key === key)!, { color, dash } = lookOf({ key }), own = strategies.find((s) => s.key === key)
    return { name: own?.short ?? name, color, dashed: dash !== undefined, strong: own !== undefined, values }
  })
  const rows = lines.map(({ name, color, dashed, strong, values }): Row => ({
    name, line: { color, dashed }, strong,
    figures: [...[31, 92, YEAR].map((days) => since(values, startIn(nav.dates, days))), fallsFrom(values, 0)[last]!].map((value) => (strong ? change(value) : { text: pct(value) })),
  }))
  const early = earlyText([nav.dates[from]], strategies.map(publishedOn).sort().at(-1)!)
  return {
    title: "최근 1년 수익률", stamp: [`${monthDay(nav.as_of)} 종가`, ...(early ? [EARLY] : [])].join(", "),
    caption: ["최근 1년 수익률", ...rows.map((r) => `${r.name} ${r.figures[2]!.text}`)], notes: [BASIS, ...(early ? [early] : [])],
    blocks: [
      { kind: "chart", chart: { words: `${date(nav.dates[from])}부터 ${date(nav.as_of)} 종가까지`, dates: nav.dates.slice(from), lines: lines.map(({ name, color, dashed, strong, values }) => ({ name, color, dashed, quiet: !strong, values: values.slice(from).map((v) => (v / values[from]! - 1) * 100) })) } },
      { kind: "table", heads: ["1개월", "3개월", "1년", "최고점 대비"], rows },
    ],
  }
}

/** What the shares sold within a year have brought, for all strategies in one picture. Null when none was. */
export function soldCard(strategies: FollowedStrategy[]): Card | null {
  const told = strategies.filter((s) => s.sold.scored > 0).map((s) => ({ ...s, wins: winsOf(s.sold) }))
  if (!told.length) return null
  const early = [...new Set(told.flatMap((s) => earlyText([s.sold.day], publishedOn(s)) ?? []))]
  return {
    title: "최근 1년 편출 종목", stamp: early.length ? EARLY : undefined, notes: [`전략마다 최근에 편출한 ${LISTED}종목까지 표시합니다.`, BASIS, ...early],
    caption: ["최근 1년 편출 종목", ...told.map(({ name, sold, wins }) => `${name}: 승률 ${wins.rate}(${wins.of}), 평균 실현 수익률 ${pct(sold.avg_return_pct)}, 벤치마크 평균 ${pct(sold.avg_index_pct)}`)],
    blocks: told.flatMap(({ name, key, sold, wins, as_of }): Block[] => [
      { kind: "part", title: name, color: lookOf({ key }).color },
      { kind: "facts", facts: [{ label: "평균 실현 수익률", ...change(sold.avg_return_pct) }, { label: "벤치마크 평균", ...beside(sold.avg_index_pct) }, { label: "승률", text: wins.rate, note: wins.of }] },
      { kind: "table", heads: ["편입~편출", "실현 수익률"], rows: sold.picks.slice(0, LISTED).map((p) => ({ name: p.name, figures: [{ text: `${dayBy(p.entry_date!, as_of)}~${dayBy(p.exit_date!, as_of)}` }, change(p.return_pct)] })) },
    ]),
  }
}
