import type { FollowedStrategy } from "@/lib/data"
import type { IdeaItem, Trade } from "@/lib/schemas"

import { lookOf } from "../../components/strategy/lines.ts"
import { num, pct } from "../format.ts"
import { eveningOf, hourText, monthDay } from "../moments.ts"
import { closing, localTime, opening } from "../prices/session.ts"
import { order } from "../sizing.ts"
import { dueOf, phaseOf, type Phase } from "../todo.ts"
import { beside, change, type Block, type Card, type Cells, type Fact } from "./card.ts"
import { BACKTEST, dayName, INDEX, nameOf, shortDay, TAG, weightOf, won } from "./words.ts"

/** When a trade is made, "12.28 MON 23:30", and until when once the market is open. */
export function whenText({ market, day }: Pick<Trade, "market" | "day">, now: Date): string {
  const opens = opening(market, day)
  return now.getTime() < opens ? `${dayName(localTime("KR", new Date(opens)).day)} ${hourText(opens)} KST` : `UNTIL ${hourText(closing(market, day))} KST`
}

const STATE: Partial<Record<Phase, string>> = { overdue: "UPDATE LATE", lacking: "POSTPONED", ended: "ENDED" }
/** What is wrong, in both languages: this has to be understood. Null while all is as it should be. */
function warningOf({ as_of, next }: Pick<FollowedStrategy, "as_of" | "next">, phase: Phase): string | null {
  if (phase === "overdue") return `${dayName(next)} 결과 지연, 매매 있을 수 있음 / TRADES POSSIBLE`
  if (phase === "late") return `${monthDay(as_of)} 이후 갱신 지연 / DATA UNTIL ${monthDay(as_of)}`
  if (phase === "lacking") return `${dayName(next)} 자료 대기, 그대로 보유 / WAITING FOR DATA, HOLD`
  return phase === "ended" ? `${monthDay(as_of)} 갱신 종료, 매매 금지 / DO NOT TRADE` : null
}

/** What a strategy has to trade now, or what is to be known where nothing is. An evening whose decision did not come is not one without a trade. */
export function askedOf(s: Pick<FollowedStrategy, "market" | "as_of" | "next" | "trades">, now: Date) {
  const phase = phaseOf(s, now), due = phase === "ended" ? [] : dueOf(s.trades, now)
  return { phase, due, state: due.length ? "TRADE" : STATE[phase] ?? "NO TRADE", warning: warningOf(s, phase) }
}

const SIDES = [["sell", "SELL"], ["less", "TRIM"], ["buy", "BUY"], ["more", "ADD"], ["keep", "HOLD"]] as const
export type Side = { side: string; shares: { ticker: string; name: string; item?: IdeaItem | undefined }[] }
/** Each side of a trade with its shares. Those that stay as they are matter only to a strategy that makes all of them equal again. */
export function sidesOf(trade: Trade, s: FollowedStrategy): Side[] {
  const known = new Map([...s.leaving, ...s.waiting, ...s.items].map((i) => [i.ticker, nameOf(i)])), items = new Map(s.items.map((i) => [i.ticker, i]))
  return SIDES.flatMap(([key, side]) => (trade[key].length && !(key === "keep" && s.trend) ? [{ side, shares: trade[key].map((ticker) => ({ ticker, name: known.get(ticker) ?? ticker, item: items.get(ticker) })) }] : []))
}

/** The day it is counted from, and what of it is a backtest. */
export const sinceOf = (s: FollowedStrategy): Pick<Fact, "label" | "note"> | null =>
  s.signal && { label: `SINCE ${shortDay(s.signal.entry_date)}`, note: s.signal.day < (s.record.since ?? s.as_of) ? BACKTEST : undefined }
/** What a strategy has made beside its index. */
export function madeFacts(s: FollowedStrategy): Fact[] {
  const since = sinceOf(s), index = s.signal?.indexes[0]
  return since ? [{ ...since, ...change(s.signal!.return_pct) }, ...(index ? [{ label: INDEX[index.key], ...beside(index.return_pct) }] : [])] : []
}

/** Both strategies on one card: what there is to trade, so that nothing is overlooked; with an amount, how many shares of each to hold afterwards. */
export function todayCard(strategies: FollowedStrategy[], capital: number | null, usdkrw: number, now: Date): Card {
  const all = strategies.map((s) => ({ s, asked: askedOf(s, now) }))
  return {
    title: "TODAY", stamp: [dayName(localTime("KR", now).day), capital !== null && won(capital)].filter(Boolean).join(", "),
    caption: all.map(({ s, asked: { due, state } }) => (due.length ? due.flatMap((t) => [`${TAG[s.key]}: ${whenText(t, now)}`, ...sidesOf(t, s).map(({ side, shares }) => `${side} ${shares.map((i) => i.name).join(", ")}`)]).join("\n") : `${TAG[s.key]}: ${state}`)),
    blocks: all.flatMap(({ s, asked: { phase, due, state, warning } }): Block[] => [
      { kind: "part", title: TAG[s.key], color: lookOf(s).color },
      ...due.flatMap((trade): Block[] => {
        const sides = sidesOf(trade, s), mix: Side[] = trade.funds ? [{ side: `ETF MIX ${weightOf(trade.funds[0])} → ${weightOf(trade.funds[1])}`, shares: s.items.filter((i) => i.rs === null).map((i) => ({ ticker: i.ticker, name: nameOf(i), item: i })) }] : []
        const funds: Block[] = trade.funds && capital === null ? [{ kind: "pairs", wide: true, strong: true, pairs: [{ label: "ETF MIX", text: `${weightOf(trade.funds[0])} → ${weightOf(trade.funds[1])}` }] }] : []
        const rows = (): Cells[] => [...sides, ...mix].flatMap(({ side, shares }): Cells[] => [{ group: side, marked: true }, ...shares.map(({ name, item }) => {
          const o = item && order(item, item.weight_pct, capital!, usdkrw)
          return { cells: [{ text: name }, { text: o ? weightOf(o.weight_pct) : "0%" }, { text: o ? num(o.shares) : "0" }, { text: o ? won(o.cost_krw) : "–" }] }
        })])
        return [
          { kind: "lead", text: `${s.trend ? `${trade.market} ` : ""}${whenText(trade, now)}`, marked: true },
          capital === null ? { kind: "pairs", wide: true, strong: true, pairs: sides.map(({ side, shares }) => ({ label: side, text: shares.map((i) => i.name).join(", ") })) } : { kind: "sheet", heads: ["", "WEIGHT", "QTY AFTER", "₩"], rows: rows() }, ...funds,
        ]
      }),
      ...(due.length ? [] : [{ kind: "lead" as const, text: state, marked: phase === "overdue" }]), ...(warning ? [{ kind: "text" as const, lines: [warning] }] : []),
      ...(phase === "ended" ? [] : [{ kind: "facts" as const, facts: [...madeFacts(s), ...(phase === "overdue" || phase === "lacking" ? [] : [{ label: "NEXT", text: dayName(eveningOf(s.market, s.next)) }])] }]),
      ...(s.trend && phase !== "ended" ? [{ kind: "pairs" as const, pairs: s.trend.markets.map((m) => ({ label: `${INDEX[m.index]} vs MA${s.trend!.average}`, text: pct(m.gap) })) }] : []),
    ]),
  }
}
