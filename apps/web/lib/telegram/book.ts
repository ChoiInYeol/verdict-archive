import type { FollowedStrategy } from "@/lib/data"
import type { IdeaItem, Purchase } from "@/lib/schemas"

import { lookOf } from "../../components/strategy/lines.ts"
import { bookNow, type Quotes } from "../book.ts"
import { num } from "../format.ts"
import { monthDay, stampOf } from "../moments.ts"
import { entryOf, upToNow, type Levels } from "../signals.ts"
import { order, thin } from "../sizing.ts"
import { TOP3 } from "../strategies.ts"
import { change, type Block, type Card, type Cells, type Fact } from "./card.ts"
import { askedOf, hourOf, madeFacts, whenText } from "./today.ts"
import { nameOf, priceText, shortDay, stampText, TAG, weightOf, won } from "./words.ts"

const FEW = 10, PAGE = 24, NEXT = 5 // rows of a strategy where both share a picture, and of a picture of its own; names that come next
export const pagesOf = (rows: number, page = PAGE) => Math.max(1, Math.ceil(rows / page))

/** The latest prices are of when, as `write` says it: one stamp for each market held. */
function stampsOf(items: { market: "KR" | "US"; ticker: string }[], quotes: Quotes, now: Date, write: typeof stampText): string {
  return (["KR", "US"] as const).flatMap((market) => {
    const at = Math.max(...items.filter((i) => i.market === market).map((i) => quotes[i.ticker]?.at ?? 0))
    return at > 0 ? [write(market, at, now)] : []
  }).join(", ")
}

/** Bought when and at what, what it stands at, and what that has made. */
const madeRow = (p: Purchase, weight: number | null): Cells => ({
  cells: [{ text: nameOf(p) }, { text: weight === null ? "0%" : weightOf(weight) }, { text: p.entry_date ? shortDay(p.entry_date) : "편입 예정" }, { text: priceText(p.price, p.market) }, { text: priceText(p.last, p.market) }, change(p.return_pct)],
})
function heldRow(item: IdeaItem, quotes: Quotes, levels: Levels): Cells {
  const entry = entryOf(item), last = quotes[item.ticker]?.price ?? item.price
  return madeRow(entry ? { ...upToNow(entry, quotes, levels), last } : { market: item.market, ticker: item.ticker, name: item.name, status: "held", day: item.quote_date, entry_date: null, exit_date: null, price: null, last, return_pct: null, index: "SP500", index_pct: null }, item.weight_pct)
}

type Asked = { quotes: Quotes; levels: Levels; now: Date; /** For how much money shares are counted; null: what each has made. */ capital: number | null; page?: number }

/** What the strategies hold, each share in a row: what it has made since it came in, or how many of it an amount buys. One strategy alone is told in full, page by page. */
export function bookCard(strategies: FollowedStrategy[], { quotes, levels, now, capital, page = 1 }: Asked): Card {
  const single = strategies.length === 1, counts = capital !== null, parts = strategies.map((s) => {
    const { phase, due, state, seen, warning } = askedOf(s, now), moved = bookNow(s.items, quotes, levels.usdkrw), counted = s.items.map((i) => order(i, i.weight_pct, capital ?? 0, levels.usdkrw))
    const after = due.length ? `${due.map((t) => hourOf(t, now)).join(", ")} 매매 후` : null
    const rows: Cells[] = counts ? counted.map((o) => ({ cells: [{ text: nameOf(o) }, { text: weightOf(o.weight_pct) }, { text: priceText(o.price, o.market) }, { text: o.shares ? num(o.shares) : "1주 미만" }, { text: won(o.cost_krw) }] }))
      : [...s.items.map((i) => heldRow(i, quotes, levels)), ...(s.leaving.length ? [{ group: "편출 예정", marked: true }, ...s.leaving.map((p) => madeRow(upToNow(p, quotes, levels), null))] : [])]
    const pages = single ? pagesOf(rows.length) : 1, from = single ? (Math.min(page, pages) - 1) * PAGE : 0, shown = rows.slice(from, from + (single ? PAGE : FEW)), left = single ? 0 : rows.length - shown.length
    const spent = counted.reduce((sum, o) => sum + o.cost_krw, 0), small = counted.filter((o) => counts && thin(o)).map(nameOf)
    const facts: Fact[] = [...madeFacts(s), ...(moved && !due.length && phase !== "ended" ? [{ label: "하루", ...change(moved.today, 2) }] : [])]
    const slipped = s.trend || !s.waiting.length ? [] : s.items.filter((i) => i.rank === null || i.rank > TOP3.stays).map(nameOf), next = s.waiting.slice(0, NEXT).map(nameOf)
    const blocks: Block[] = [
      ...(warning ? [{ kind: "lead" as const, text: seen, marked: phase === "overdue" }, { kind: "text" as const, lines: [warning] }] : after ? [{ kind: "lead" as const, text: after, marked: true }] : []),
      ...(!counts && facts.length ? [{ kind: "facts" as const, facts }] : []),
      ...(counts && phase === "ended" ? [] : [{ kind: "sheet" as const, heads: ["", ...(counts ? ["비중", "가격", "수량", "금액"] : ["비중", "편입일", "편입가", "현재가", "원화 수익률"])], rows: [...shown, ...(left > 0 ? [{ group: `외 ${left}종목` }] : [])] }]),
      ...(counts && phase !== "ended" ? [{ kind: "pairs" as const, pairs: [{ label: "합계", text: won(spent) }, { label: "남는 현금", text: won(capital - spent) }] }] : []),
      ...(single && phase !== "ended" ? [{ kind: "pairs" as const, wide: true, pairs: [...(slipped.length ? [{ label: `${TOP3.stays}위 밖`, text: slipped.join(", ") }] : []), ...(next.length ? [{ label: "다음 순위", text: next.join(", ") }] : []), ...(small.length ? [{ label: "거래량 적음", text: small.join(", ") }] : [])] }] : []),
    ]
    return { s, blocks: blocks.filter((b) => b.kind !== "pairs" || b.pairs.length), pages, state: due.length ? `AFTER ${due.map((t) => whenText(t, now)).join(", ")}` : state }
  })
  const items = strategies.flatMap((s) => s.items), day = monthDay(strategies[0]!.as_of), [one] = parts
  const stamp = counts ? won(capital) : stampsOf(items, quotes, now, (...of) => stampOf(...of).text) || `${day} 종가`, told = counts ? won(capital) : stampsOf(items, quotes, now, stampText) || `${day} CLOSE`
  return {
    title: single ? one!.s.short : counts ? "매수 수량" : "포트폴리오", ...(single ? { color: lookOf(one!.s).color } : {}), stamp: single && one!.pages > 1 ? `${stamp}, ${Math.min(page, one!.pages)}/${one!.pages}` : stamp,
    caption: [[counts ? "BUY LIST" : "PORTFOLIO", told].join(", "), ...parts.map(({ s, state }) => `${TAG[s.key]}: ${state === "NO TRADE" ? s.items.slice(0, FEW).map(nameOf).join(", ") + (s.items.length > FEW ? ` +${s.items.length - FEW}` : "") : state}`)],
    blocks: parts.flatMap(({ s, blocks }): Block[] => [...(single ? [] : [{ kind: "part" as const, title: s.short, color: lookOf(s).color }]), ...blocks]),
  }
}
/** How many pictures one strategy's list takes. */
export const bookPages = (s: FollowedStrategy, counts: boolean) => pagesOf(s.items.length + (counts || !s.leaving.length ? 0 : s.leaving.length + 1))
