import type { FollowedStrategy } from "@/lib/data"
import type { Trade } from "@/lib/schemas"

import { lookOf } from "../../components/strategy/lines.ts"
import { date, direction, krwChange, num, pct, price } from "../format.ts"
import { josa } from "../josa.ts"
import { dayText, eveningOf, PLACE } from "../moments.ts"
import { INSTRUMENTS } from "../prices/instruments.ts"
import { localTime } from "../prices/session.ts"
import { elsewhere, fundOf, grown, sinceText } from "../signals.ts"
import { amountText, groupsOf, holdsShares, holdsText, LIMITS, order, parseAmount, thin, weightText } from "../sizing.ts"
import { KEYS, STRATEGIES } from "../strategies.ts"
import { countsText, dueOf, marketText, phaseOf, slippedText, stateOf, UNRANKED, warningOf, whenText } from "../todo.ts"
import { beside, change, LONG, type Block, type Card, type Pair } from "./card.ts"

/** `query`: the words that are no amount: a share, or what /odds is asked. */
export type Intent = { command: string; capital: number | null; query: string; textOnly: boolean }

// The words on the buttons. Telegram sends a pressed one back as plain text, and phones may still show the older ones.
const BUTTONS: Record<string, string> = {
  "오늘 할 일": "/today", "현재 포트폴리오": "/portfolio", "종목 분석": "/stock", "목표 금액 확률": "/odds",
  ...Object.fromEntries(KEYS.flatMap((key) => [[STRATEGIES[key].short, `/${key}`], [STRATEGIES[key].name, `/${key}`]])), "도움말": "/help",
  "포트폴리오": "/portfolio", "포폴": "/portfolio", "내 보유": "/portfolio", "모델 보유": "/portfolio", "모델 비중": "/portfolio", "현황": "/portfolio", "체결 내역": "/portfolio",
  "보유 종목과 수량": "/buy", "보유와 수량": "/buy", "매수 후보": "/buy", "살 종목": "/buy", "추천 종목": "/buy", "따라 사기": "/buy", "매매 대기": "/today", "목표 금액": "/odds",
}
// Commands of earlier versions, which had several lists and a ledger.
const MERGED: Record<string, string> = { "/holdings": "/portfolio", "/status": "/portfolio", "/trades": "/portfolio", "/follow": "/buy", "/picks": "/buy", "/signals": "/today" }

/**
 * What a message asks for. "/top3 3000만" and "상위 3종목 3,000만원" are the same; an amount alone asks for the shares of
 * every strategy, and any other words are a share to look up, as are six digits, which are a Korean share's code. Plain words
 * are read only in a private chat: a group has other conversations.
 */
export function readMessage(text: string, plain: boolean): Intent | null {
  const whole = text.trim().replace(/\s+/g, " "), trimmed = whole.replace(/ (text|텍스트)$/i, ""), textOnly = trimmed !== whole
  if (!trimmed || (trimmed.length > 60 && !trimmed.startsWith("/"))) return null
  let command: string, rest = trimmed
  if (trimmed.startsWith("/")) {
    const [head = "", ...words] = trimmed.split(" "), typed = head.split("@", 1)[0]!.toLowerCase()
    command = MERGED[typed] ?? typed
    rest = words.join(" ")
  } else {
    if (!plain) return null
    const button = Object.keys(BUTTONS).find((label) => trimmed === label || trimmed.startsWith(`${label} `))
    if (button) {
      command = BUTTONS[button]!
      rest = trimmed.slice(button.length).trim()
    } else command = parseAmount(trimmed) == null || /^\d{6}$/.test(trimmed) ? "/stock" : "/buy"
  }
  if (command === "/odds") return { command, capital: null, query: rest, textOnly }
  // "/stock 삼성전자 3000만": the amount is the longest tail that reads as one. A share's code alone ("005930") is none, nor is the number of "S&P 500".
  const words = rest.split(" ").filter(Boolean), named = command === "/stock"
  let capital: number | null = null
  for (let i = named ? 1 : 0; i < words.length && capital == null; i++) {
    const tail = words.slice(i).join(" ")
    capital = named && /^\d{1,3}( |$)/.test(tail) ? null : parseAmount(tail)
    if (capital != null) words.length = i
  }
  return { command, capital, query: words.join(" "), textOnly }
}

/** The buttons that stay under the input box. Those of the strategies remember the amount last used. */
export const keyboard = (capital: number | null) => ({
  keyboard: [["오늘 할 일", "현재 포트폴리오"], KEYS.map((key) => (capital == null ? STRATEGIES[key].short : `${STRATEGIES[key].short} ${amountText(capital)}`)), ["종목 분석", "목표 금액 확률"]].map((row) => row.map((text) => ({ text }))),
  is_persistent: true, resize_keyboard: true, input_field_placeholder: "금액 또는 종목명",
})

const endingText = (s: FollowedStrategy) => `${date(s.as_of)} 종가를 끝으로 갱신이 끝났습니다. 매매에 쓰지 마세요.`
const lastText = (s: FollowedStrategy) => s.items.map((i) => `${i.name} ${weightText(i.weight_pct)}`).join(", ")

/** "새로 살 종목: 모더나, 옥타" as a label and its names; a sentence has no label. */
function apart(line: string): Pair {
  const at = line.indexOf(": ")
  return at < 0 ? { label: "", text: line } : { label: line.slice(0, at), text: line.slice(at + 2) }
}
/** When a trade is made, "내일 23:30 매매"; with its country where a strategy trades in both. */
const dealOf = ({ market, day }: Trade, { trend }: Pick<FollowedStrategy, "trend">, now: Date) => `${trend ? `${PLACE[market]} ` : ""}${whenText(market, day, now)} 매매`

/** What a strategy has to trade now or to be warned of, and what that stands on. */
export function askedOf(s: FollowedStrategy, now: Date) {
  const phase = phaseOf(s, now), warning = phase === "ended" ? endingText(s) : warningOf(s, phase), due = dueOf(s.trades, now), trading = due.length > 0, deals = due.map((trade) => dealOf(trade, s, now)), state = stateOf(trading, phase)
  return {
    phase, trading, due,
    /** For a line of text: "내일 23:30 매매", "매매 없음". */
    state: deals.join(", ") || state,
    /** What to do, in a few large words, with the shares; then what is wrong. */
    blocks: [
      ...due.flatMap((trade, i): Block[] => [{ kind: "lead", text: deals[i]!, marked: true }, { kind: "pairs", wide: true, strong: true, pairs: trade.lines.map(apart) }]),
      ...(trading ? [] : [{ kind: "lead" as const, text: state, marked: phase === "overdue" }]), ...(warning ? [{ kind: "text" as const, lines: [warning] }] : []),
    ],
    /** What the next decision hangs on, and what else there is to say. */
    notes: phase === "ended" ? [] : [...(s.trend ? s.trend.markets.map((m) => marketText(m, m.gap, s.trend!.average, holdsShares(s.items, m.market)).join("")) : [slippedText(s)]), s.news].filter((line) => line !== null),
  }
}

/** What a strategy has made beside its index, and when it decides again. A close of New York is known here on a later evening. */
function factsOf({ signal, as_of, record, market, next }: FollowedStrategy, coming: boolean): Block[] {
  const index = signal?.indexes[0], evening = eveningOf(market, next)
  const facts = [
    ...(signal ? [{ label: "누적 수익률", ...change(signal.return_pct), note: sinceText(signal, as_of, record.since ?? as_of) }] : []),
    ...(index ? [{ label: fundOf(index.key), ...beside(index.return_pct) }] : []),
    ...(coming ? [{ label: "다음 리밸런싱일", text: dayText(next), note: evening === next ? undefined : `결과는 ${dayText(evening)} 저녁` }] : []),
  ]
  return facts.length ? [{ kind: "facts", facts }] : []
}

/** Both strategies on one card: what there is to trade, so that nothing is overlooked. */
export function todayCard(strategies: FollowedStrategy[], now: Date): Card {
  const all = strategies.map((s) => ({ s, asked: askedOf(s, now) }))
  return {
    title: "오늘 할 일", stamp: dayText(localTime("KR", now).day),
    caption: all.map(({ s, asked }) => `${s.name}: ${asked.state}`), notes: all.filter(({ asked }) => asked.notes.length).flatMap(({ s, asked }, i) => [...(i ? [""] : []), `[${s.name}]`, ...asked.notes]),
    blocks: all.flatMap(({ s, asked: { phase, trading, blocks } }): Block[] => {
      // The trades of a strategy without funds name all it holds afterwards.
      const holds = s.trend || !trading ? [{ label: phase === "ended" ? "마지막 보유" : trading ? "매매 후 보유" : "보유", text: s.trend ? holdsText(s.items) : s.items.map((i) => i.name).join(", ") }] : []
      return [{ kind: "part", title: s.name, color: lookOf(s).color }, ...blocks, ...(holds.length ? [{ kind: "pairs" as const, wide: true, pairs: holds }] : []), ...(phase === "ended" ? [] : factsOf(s, phase !== "overdue" && phase !== "lacking"))]
    }),
  }
}

const FEWEST = 5 // an average of fewer picks says nothing
const WAITING = 5

/** This much money in the strategy since the first of what it holds now came in, and kept elsewhere meanwhile. */
function costBlock({ signal, as_of, record }: FollowedStrategy, capital: number): Block[] {
  if (!signal) return []
  return [{
    kind: "table", title: `기회비용 (${sinceText(signal, as_of, record.since ?? as_of)})`, heads: ["평가금액", "전략 대비"],
    rows: [
      { name: "전략", strong: true, figures: [{ text: amountText(grown(capital, signal.return_pct)) }, { text: "" }] },
      ...elsewhere(signal, capital).map(({ name, worth, against }) => ({ name: `${name} 보유 시`, figures: [{ text: amountText(worth) }, { text: krwChange(against), way: direction(Math.round(against)) }] })),
    ],
  }]
}

/** What a strategy holds, as whole shares for this much money, with what comes next. `given`: the amount was named in the message. A long list takes two pictures. */
export function sheetCards(capital: number, given: boolean, s: FollowedStrategy, usdkrw: number, now: Date): Card[] {
  const { items, waiting, trend, record: r } = s, rows = items.map((i) => order(i, i.weight_pct, capital, usdkrw)), spent = rows.reduce((sum, o) => sum + o.cost_krw, 0), dense = rows.length > LONG
  const { phase, trading, blocks, notes } = askedOf(s, now), about = { title: s.name, color: lookOf(s).color, stamp: `투자금 ${amountText(capital)}` }
  const coming = trend ? trend.markets.flatMap(({ market, index, up }) => {
    const names = waiting.filter((i) => i.market === market).slice(0, WAITING).map((i) => i.name).join(", ")
    return names ? [`${up ? "다음에" : `${josa(INSTRUMENTS[index].name, "이/가")} ${trend.average}일선보다 높아지면`} 살 ${PLACE[market]} 종목: ${names}`] : []
  }) : [`다음 순위: ${waiting.slice(0, WAITING).map((i) => `${i.rank}위 ${i.name}`).join(", ")}`]
  const [first, ...others] = groupsOf(rows).map((group): Block => ({
    kind: "list", dense, head: [trend ? `${group.name} ${weightText(group.weight)}` : trading ? "매매 후 보유" : "보유 종목", "수량"],
    items: group.items.map((o) => ({
      name: o.name, note: [weightText(o.weight_pct), price(o.price, o.market), thin(o) && "거래가 적어 나눠 매수"].filter(Boolean).join(", "),
      figure: { text: o.shares ? `${num(o.shares)}주` : "1주 미만" }, beside: o.shares ? `${num(o.cost_krw)}원` : undefined,
    })),
  }))
  const more: Block[] = [...others, { kind: "pairs", pairs: [{ label: "매수 금액", text: `${num(spent)}원` }, { label: "남는 금액", text: `${num(capital - spent)}원` }] }, ...costBlock(s, capital)]
  const card: Card = {
    ...about, caption: [`${s.name}, 투자금 ${amountText(capital)}`], blocks: [...blocks, first!, ...(dense ? [] : more)],
    notes: [
      `${countsText(trading, phase)} ${date(s.as_of)} 종가로 셌고 손절가는 없습니다.`, ...notes, ...(waiting.length ? coming : [UNRANKED]),
      ...(r.scored < FEWEST ? [] : [`${date(r.since)}부터 편입한 ${r.scored}종목의 평균 수익률 ${pct(r.avg_return_pct)}, 벤치마크 ${pct(r.avg_index_pct)}`]),
      ...(given ? [] : [`다른 금액은 /${s.key} 3000만처럼 적어 주세요.`]),
    ],
  }
  return dense ? [card, { ...about, blocks: more, caption: [`${s.name}, 투자금 ${amountText(capital)} (이어서)`], notes: [] }] : [card]
}

/** For words after a command that are no amount: counting for another one would be a wrong answer. */
export const unreadText = (command: string) => `금액을 읽지 못했습니다. ${LIMITS}로 적어 주세요. 예: ${command} 3000만`

/** Once the updates have ended, what was held last, without share counts: nobody should trade on it. */
export const endedText = (s: FollowedStrategy) => [`[${s.name}]`, endingText(s), `마지막 보유: ${lastText(s)}`].join("\n")
