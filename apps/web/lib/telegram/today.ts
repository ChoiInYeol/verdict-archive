import type { FollowedStrategy } from "@/lib/data"
import type { IdeaItem, Trade } from "@/lib/schemas"

import { lookOf } from "../../components/strategy/lines.ts"
import { num, pct } from "../format.ts"
import { dayText, eveningOf, hourText, monthDay, PLACE } from "../moments.ts"
import { closing, localTime, opening } from "../prices/session.ts"
import { order } from "../sizing.ts"
import { dueOf, phaseOf, type Phase } from "../todo.ts"
import { beside, change, type Block, type Card, type Cells, type Fact } from "./card.ts"
import { BACKTEST, dayName, indexName, nameOf, shortDay, TAG, weightOf, won } from "./words.ts"

/** When a trade is made, "12.28 MON 23:30", and until when once the market is open. */
export function whenText({ market, day }: Pick<Trade, "market" | "day">, now: Date): string {
  const opens = opening(market, day)
  return now.getTime() < opens ? `${dayName(localTime("KR", new Date(opens)).day)} ${hourText(opens)} KST` : `UNTIL ${hourText(closing(market, day))} KST`
}
/** The same in a picture: "12.28(월) 23:30", "06:00까지". */
export function hourOf({ market, day }: Pick<Trade, "market" | "day">, now: Date): string {
  const opens = opening(market, day)
  return now.getTime() < opens ? `${dayText(localTime("KR", new Date(opens)).day)} ${hourText(opens)}` : `${hourText(closing(market, day))}까지`
}

/** Where there is nothing to trade: under the picture, and in it. */
const STATE: Partial<Record<Phase, [string, string]>> = { overdue: ["UPDATE LATE, TRADES POSSIBLE", "갱신 지연"], lacking: ["POSTPONED, HOLD", "리밸런싱 연기"], ended: ["ENDED, DO NOT TRADE", "갱신 종료"] }
/** What is wrong: this has to be understood. Null while all is as it should be. */
function warningOf({ as_of, next }: Pick<FollowedStrategy, "as_of" | "next">, phase: Phase): string | null {
  if (phase === "overdue") return `${dayText(next)} 결과가 늦어지고 있습니다. 매매가 있을 수 있습니다.`
  if (phase === "late") return `${monthDay(as_of)} 이후 갱신이 늦어지고 있습니다.`
  if (phase === "lacking") return `${dayText(next)} 자료를 기다립니다. 그대로 보유하세요.`
  return phase === "ended" ? `${monthDay(as_of)}에 갱신이 끝났습니다. 매매하지 마세요.` : null
}

/** What a strategy has to trade now, or what is to be known where nothing is. An evening whose decision did not come is not one without a trade. */
export function askedOf(s: Pick<FollowedStrategy, "market" | "as_of" | "next" | "trades">, now: Date) {
  const phase = phaseOf(s, now), due = phase === "ended" ? [] : dueOf(s.trades, now)
  const [state, seen] = STATE[phase] ?? ["NO TRADE", "매매 없음"]
  return { phase, due, state, seen, warning: warningOf(s, phase) }
}

const SIDES = [["sell", "SELL", "매도"], ["less", "TRIM", "비중 축소"], ["buy", "BUY", "매수"], ["more", "ADD", "비중 확대"], ["keep", "HOLD", "유지"]] as const
export type Side = { side?: string; /** In a picture. */ seen: string; shares: { ticker: string; name: string; item?: IdeaItem | undefined }[] }
/** Each side of a trade with its shares. Those that stay as they are matter only to a strategy that makes all of them equal again. */
export function sidesOf(trade: Trade, s: FollowedStrategy): Side[] {
  const known = new Map([...s.leaving, ...s.waiting, ...s.items].map((i) => [i.ticker, nameOf(i)])), items = new Map(s.items.map((i) => [i.ticker, i]))
  return SIDES.flatMap(([key, side, seen]) => (trade[key].length && !(key === "keep" && s.trend) ? [{ side, seen, shares: trade[key].map((ticker) => ({ ticker, name: known.get(ticker) ?? ticker, item: items.get(ticker) })) }] : []))
}

/** What a strategy has made since the first of what it holds came in, beside its index, and what of it is a backtest. */
export function madeFacts({ signal, record, as_of }: FollowedStrategy): Fact[] {
  const index = signal?.indexes[0]
  return signal ? [{ label: "누적 수익률", note: `${shortDay(signal.entry_date)} 이후${signal.day < (record.since ?? as_of) ? `, ${BACKTEST}` : ""}`, ...change(signal.return_pct) }, ...(index ? [{ label: indexName(index.key), ...beside(index.return_pct) }] : [])] : []
}

/** Both strategies on one card: what there is to trade, so that nothing is overlooked; with an amount, how many shares of each to hold afterwards. */
export function todayCard(strategies: FollowedStrategy[], capital: number | null, usdkrw: number, now: Date): Card {
  const all = strategies.map((s) => ({ s, asked: askedOf(s, now) }))
  return {
    title: "오늘 매매", stamp: [dayText(localTime("KR", now).day), capital !== null && won(capital)].filter(Boolean).join(", "),
    caption: all.map(({ s, asked: { due, state } }) => (due.length ? due.flatMap((t) => [`${TAG[s.key]}: ${whenText(t, now)}`, ...sidesOf(t, s).map(({ side, shares }) => `${side} ${shares.map((i) => i.name).join(", ")}`)]).join("\n") : `${TAG[s.key]}: ${state}`)),
    blocks: all.flatMap(({ s, asked: { phase, due, seen, warning } }): Block[] => [
      { kind: "part", title: s.short, color: lookOf(s).color },
      ...due.flatMap((trade): Block[] => {
        const sides = sidesOf(trade, s), mix: Side[] = trade.funds ? [{ seen: `올웨더 ETF ${weightOf(trade.funds[0])} → ${weightOf(trade.funds[1])}`, shares: s.items.filter((i) => i.rs === null).map((i) => ({ ticker: i.ticker, name: nameOf(i), item: i })) }] : []
        const funds: Block[] = trade.funds && capital === null ? [{ kind: "pairs", wide: true, strong: true, pairs: [{ label: "올웨더 ETF", text: `${weightOf(trade.funds[0])} → ${weightOf(trade.funds[1])}` }] }] : []
        const rows = (): Cells[] => [...sides, ...mix].flatMap(({ seen: group, shares }): Cells[] => [{ group, marked: true }, ...shares.map(({ name, item }) => {
          const o = item && order(item, item.weight_pct, capital!, usdkrw)
          return { cells: [{ text: name }, { text: o ? weightOf(o.weight_pct) : "0%" }, { text: o ? num(o.shares) : "0" }, { text: o ? won(o.cost_krw) : "–" }] }
        })])
        return [
          { kind: "lead", text: `${s.trend ? `${PLACE[trade.market]} ` : ""}${hourOf(trade, now)} 매매`, marked: true },
          capital === null ? { kind: "pairs", wide: true, strong: true, pairs: sides.map(({ seen: label, shares }) => ({ label, text: shares.map((i) => i.name).join(", ") })) } : { kind: "sheet", heads: ["", "비중", "매매 후 수량", "금액"], rows: rows() }, ...funds,
        ]
      }),
      ...(due.length ? [] : [{ kind: "lead" as const, text: seen, marked: phase === "overdue" }]), ...(warning ? [{ kind: "text" as const, lines: [warning] }] : []),
      ...(phase === "ended" ? [] : [{ kind: "facts" as const, facts: [...madeFacts(s), ...(phase === "overdue" || phase === "lacking" ? [] : [{ label: "다음 알림", text: dayText(eveningOf(s.market, s.next)) }])] }]),
      ...(s.trend && phase !== "ended" ? [{ kind: "pairs" as const, pairs: s.trend.markets.map((m) => ({ label: `${indexName(m.index)} ${s.trend!.average}일선 대비`, text: pct(m.gap) })) }] : []),
    ]),
  }
}
