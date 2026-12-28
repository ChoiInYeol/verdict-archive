import type { FollowedStrategy } from "@/lib/data"
import type { BoardStrategy, FundTrading, Market } from "@/lib/schemas"

import { pct } from "../format.ts"
import { dayOf, dayText, endedAt, eveningOf, hourText, monthDay, outBy, PLACE } from "../moments.ts"
import { closing, hoursOf, localTime, opening, sessionAfter } from "../prices/session.ts"
import { conditionOf, limitText, madeOfAll, ordersOf, standing, usualText, type Order, type Pasts, type Standing } from "../trade.ts"
import { change, type Block, type Card, type Cells, type Fact, type Figure, type Pair } from "./card.ts"
import { askedOf, sidesOf } from "./today.ts"
import { dayName, nameOf, priceText, shortDay, shortOf, TAG, tagOf, weightOf } from "./words.ts"

/**
 * What the strategies that trade funds hold and order next: in the picture of one, or of a mix of them (board.ts), and all of a country
 * together, for its next open or close. A new file with a [trade] comes out here by itself, and nothing below names one.
 */

/** What one holds now, and all that it orders next. */
function tradingNow(s: BoardStrategy, pasts: Pasts, now: Date) {
  const { beside: market, trade } = s, own = trade!, state = standing(own, market, pasts, now)
  const fundOf = (code: string | null) => (code === null ? "매수한 ETF" : nameOf(own.funds.find((f) => f.ticker === code)!))
  return { s, market, own, state, fundOf, orders: ordersOf(own, market, state, pasts, now) }
}
const timeOf = (market: Market, { at, day }: Pick<Order, "at" | "day">) => (at === "open" ? opening : closing)(market, day)

/** What an order is of, in a picture, and the line under it. `count`: it stands for so many sales of parts. */
const nameIn = ({ fund, part }: Order, fundOf: (code: string | null) => string, count = 0) => `${fundOf(fund)}${count ? ` ${count}건` : part ? ` ${monthDay(part)} 매수분` : ""}`
const toldOf = (o: Order, { market, own, fundOf }: Pick<ReturnType<typeof tradingNow>, "market" | "own" | "fundOf">, count = 0) =>
  `${o.side.toUpperCase()} ${o.fund === null ? "ETF" : fundOf(o.fund)}${count ? ` x${count}` : o.part ? ` (${monthDay(o.part)})` : ""}${count && o.only ? " IF CLOSE ≥ TARGET" : ifText(o, own, market)}`
/** The same as `conditionOf` under a picture: " IF OPEN ≤ ₩4,385". */
function ifText({ at, side, fund, part, only }: Order, trade: FundTrading, market: Market): string {
  if (!only) return part ? " AT ANY PRICE" : ""
  if (typeof only === "string") return ` IF ${only.toUpperCase()} AT OPEN`
  const { over, price, by } = only, sign = over ? "≥" : "≤"
  if (price !== null) return ` IF ${at.toUpperCase()} ${sign} ${priceText(price, market)}`
  if (trade.opens) return ` IF OPEN > ${usualText(trade, fund, "S&P 500")}`
  if (trade.parts) return ` IF CLOSE ${sign} ${pct(by)} VS ${side === "buy" ? "LAST CLOSE" : "COST"}`
  return at === "open" ? ` IF OPEN ${sign} ${pct(trade.keep, 0)}` : ` IF CLOSE IN ${over ? "TOP" : "LOW"} ${pct(100 * (over ? 1 - trade.range![1] : trade.range![0]), 0, false)} OF DAY RANGE`
}
const sideOf = (side: Order["side"]): Figure => (side === "buy" ? { text: "매수", way: "up" } : { text: "매도", way: "down" })
/** "12.29(화) 09:00", and "12.29 TUE 09:00 KST" under a picture: a moment on Korea's clock. */
const hourIn = (time: number, day = localTime("KR", new Date(time)).day) => ({ seen: `${dayText(day)} ${hourText(time)}`, told: `${dayName(day)} ${hourText(time)} KST` })

type Told = { blocks: Block[]; caption: string[] }
/** What those that trade funds hold, and what they order next, the first order first: in a picture, and under it. */
export function tradingBlocks(strategies: BoardStrategy[], pasts: Pasts, now: Date): { holds: Told; orders: Told } {
  const several = strategies.length > 1, each = strategies.map((s) => {
    const found = tradingNow(s, pasts, now), { own, state: { held }, fundOf } = found
    return { ...found, holds: held.length ? fundOf(held[0]!.fund) + (own.parts ? ` ${held.length}/${own.parts.of}` : "") : null, made: madeOfAll(own, held, pasts) }
  })
  const all = each.flatMap((one) => (several ? summed(one.orders) : one.orders.map((order) => ({ order, count: 0 }))).map(({ order: o, count }) => {
    const { market, own, fundOf } = one, time = timeOf(market, o), { seen, told } = hourIn(time)
    return {
      time, name: nameIn(o, fundOf, count), side: sideOf(o.side), group: `${seen} ${o.at === "open" ? "시가" : "종가"}`, session: `${told} ${o.at.toUpperCase()}`, told: toldOf(o, one, count),
      when: o.only === "bought" ? null : count && o.only ? "각 매도가 이상일 때" : conditionOf(o, own, (value) => priceText(value, market), true),
    }
  })).sort((a, b) => a.time - b.time), sessions = [...new Set(all.map((o) => o.group))].map((group) => all.filter((o) => o.group === group))
  const either = each.flatMap(({ own, orders }) => (orders.length < 2 ? [] : own.range ? ["저가권 마감이 둘이면 더 낮게 마감한 쪽만 매수"] : own.opens ? ["시가가 둘 다 해당하면 더 크게 벗어난 쪽만 매수"] : []))
  const facts = each.flatMap(({ own: { average }, state, orders }): Fact[] => (average ? [{ label: `${average.name} ${average.days}일선 대비`, ...change(average.gap) }, ...(orders.length ? [] : [state.held.length ? { label: "매도 조건", text: `${average.days}일선 이탈` } : { label: "매수 조건", text: `${average.days}일선 상회` }])] : []))
  const idle = each.flatMap(({ s, market, own, state, orders }) => { const [said, told] = (!orders.length && laterText(own, market, state, now)) || []; return said && told ? [{ s, said, told }] : [] }), later = [...new Set(idle.map((o) => o.said))]
  const [one] = each, line = several ? undefined : one!.own.lines?.find((own) => own.now)
  const pairs: Pair[] = [...(line ? [{ label: `${monthDay(one!.own.as_of)} 종가 조건`, text: line.say }] : []), ...later.map((said) => (several ? { label: said, text: idle.filter((o) => o.said === said).map((o) => shortOf(o.s)).join(", ") } : { label: "다음 주문", text: said }))]
  const holds: Told = {
    blocks: [
      !several && !one!.holds ? { kind: "lead", text: "현금 100%", strong: true }
        : { kind: "sheet", heads: [...(several ? ["전략"] : []), "보유", "매수일", one!.own.parts && !several ? "평균 수익률" : "현재 수익률"], rows: each.map(({ s, own, state: { held }, holds, made }) => ({ cells: [...(several ? [{ text: s.title.split(" (")[0]! }] : []), { text: holds ?? "현금" }, { text: !held.length || (own.parts && held.length > 1 && several) ? "" : held.length > 1 ? `${shortDay(held[0]!.since)}부터` : shortDay(held[0]!.since) }, holds ? change(made) : { text: "" }] })) },
    ],
    caption: several ? ["HOLD", ...each.map(({ s, state: { held }, holds }) => `${tagOf(s)}: ${holds ? `${holds} (${monthDay(held[0]!.since)})` : "CASH"}`)] : [`HOLD ${one!.holds ? `${one!.holds} SINCE ${monthDay(one!.state.held[0]!.since)}` : "CASH"}`],
  }
  const next: Told = {
    blocks: [
      ...(facts.length ? [{ kind: "facts" as const, facts }] : []),
      ...(all.length ? [{ kind: "sheet" as const, heads: ["다음 주문", "", ""], rows: sessions.flatMap((own): Cells[] => [{ group: own[0]!.group }, ...own.map(({ name, when, side }) => ({ cells: [{ text: name }, { text: when ?? "" }, side] }))]) }] : []),
      ...(either.length ? [{ kind: "text" as const, lines: [...new Set(either)] }] : []), ...(pairs.length ? [{ kind: "pairs" as const, wide: true, pairs }] : []),
    ],
    caption: [
      ...sessions.flatMap((own) => [own[0]!.session, ...own.map((o) => o.told)]), ...(several ? [] : idle.map((o) => o.told)),
      ...(several || one!.orders.length < 2 ? [] : one!.own.range ? ["TWO LOW CLOSES: BUY THE LOWER ONE"] : one!.own.opens ? ["TWO HIGH OPENS: BUY THE HIGHER ONE"] : []),
    ],
  }
  return { holds, orders: next }
}
/** The sales of many parts as one, those apart that are sold in any case; of the others each on its own. */
function summed(orders: Order[]): { order: Order; count: number }[] {
  const sales = orders.filter((o) => o.part), both = [sales.filter((o) => !o.only), sales.filter((o) => o.only)].filter((own) => own.length)
  return [...orders.filter((o) => !o.part).map((order) => ({ order, count: 0 })), ...both.map((own) => ({ order: own[0]!, count: own.length }))]
}
/** Where there are no orders: that there are none to send, or on which evening the next ones come, in a picture and under it. Null where another line says it. */
function laterText({ late, lines, parts }: FundTrading, market: Market, { day, last, missing }: Standing, now: Date): [said: string, told: string] | null {
  if (missing === "close" && !late && !parts) return [`${monthDay(last)} 종가까지 반영`, `UP TO ${monthDay(last)} CLOSE`]
  const time = (late === "open" ? opening : closing)(market, day), evening = eveningOf(market, day)
  if (missing === "close" || now.getTime() >= time) return [`${dayText(evening)} 저녁 갱신`, `UPDATE ${dayName(evening)} EVENING`]
  const { seen, told } = hourIn(time)
  return lines && [`${seen} ${late === "open" ? "시가" : "종가"} 매매 없음`, `NO TRADE ${told} ${late!.toUpperCase()}`]
}

/** When a market opens or closes next. */
export function nextBell(market: Market, now: Date): { day: string; time: number } {
  const { day: today } = localTime(market, now), day = hoursOf(market, today) && now.getTime() < closing(market, today) ? today : sessionAfter(market, today), opens = opening(market, day)
  return { day, time: now.getTime() < opens ? opens : closing(market, day) }
}
/** Whether one sends orders at such an hour at all. */
const ordersAt = ({ late, parts, range }: FundTrading, at: Order["at"]) => (late ?? (parts || range ? "close" : at)) === at
const namesIn = (shares: { name: string }[]) => shares.map((i) => i.name).join(", ")

/**
 * All that there is to order at the next open or close of a country at which there is anything: of the strategies that trade its funds, and
 * of the followed ones. Before an open the prices are what the expected one has to reach, before a close those of limit orders. Whose
 * orders have not come is named: that is not the same as having none.
 */
export function ordersCard(market: Market, trading: BoardStrategy[], followed: FollowedStrategy[], pasts: Pasts, now: Date): Card {
  const each = trading.filter((s) => now.getTime() < endedAt({ market, as_of: s.trade!.as_of })).map((s) => tradingNow(s, pasts, now)), asked = followed.map((s) => ({ s, ...askedOf(s, now) }))
  const deals = asked.flatMap(({ s, due }) => due.filter((t) => t.market === market).map((trade) => ({ s, trade, time: opening(market, trade.day) })))
  const ahead = [...each.flatMap((one) => one.orders.map((o) => timeOf(market, o))), ...deals.map((o) => o.time)].filter((time) => time > now.getTime()), time = ahead.length ? Math.min(...ahead) : nextBell(market, now).time
  const { day } = localTime(market, new Date(time)), at = time === opening(market, day) ? "open" : "close", { seen, told } = hourIn(time), price = (value: number) => priceText(value, market)
  const sent = each.map((one) => ({ ...one, orders: one.orders.filter((o) => timeOf(market, o) === time) })).filter((one) => one.orders.length)

  // Beside each price the last one, unless a condition is in words: they need the room, and mostly there is no price either.
  const all = sent.flatMap((one) => one.orders), exact = all.every((o) => !o.only || limitText(o, price)), asks = !exact ? "조건" : !all.some((o) => o.only) ? "주문가" : at === "open" ? "예상 체결가" : "지정가", seenAt = Math.max(...all.map(({ fund }) => (fund && pasts[fund]?.at) || 0)), beside = exact && seenAt > 0
  const rows = sent.flatMap(({ s, own, fundOf, orders }): Cells[] => [{ group: shortOf(s), marked: true }, ...orders.map((o) => ({
    cells: [{ text: nameIn(o, fundOf) }, { text: limitText(o, price) ?? (o.only ? conditionOf(o, own, price, true)! : "시장가") }, ...(beside ? [{ text: o.fund && pasts[o.fund] ? price(pasts[o.fund]!.price) : "" }] : []), sideOf(o.side)],
  }))])
  const head = beside && (seenAt >= closing(market, dayOf(market, seenAt / 1000)) ? `${monthDay(dayOf(market, seenAt / 1000))} 종가` : `${hourText(seenAt)} 시세`)

  const shares = deals.filter((o) => o.time === time).map(({ s, trade }) => {
    const sides = sidesOf(trade, s).filter(({ side }) => side !== "HOLD"), funds = trade.funds?.map(weightOf).join(" → ")
    return {
      pairs: [...sides.map(({ seen, shares }) => ({ label: `${s.short} ${seen}`, text: namesIn(shares) })), ...(funds ? [{ label: `${s.short} 올웨더 ETF`, text: funds }] : [])],
      caption: [TAG[s.key], ...sides.map(({ side, shares }) => `${side} ${namesIn(shares)}`), ...(funds ? [`ALL-WEATHER ETFS ${funds}`] : [])],
    }
  })
  /** Of two low closes the lower one is bought: which one that is now. */
  const either = sent.flatMap(({ own: { range }, orders, fundOf }): Pair[] => {
    if (!range || orders.filter((o) => o.side === "buy").length < 2) return []
    const places = orders.flatMap(({ fund }) => { const bar = pasts[fund!]?.bars.get(day); return bar && bar.high > bar.low ? [{ fund, place: (bar.close - bar.low) / (bar.high - bar.low) }] : [] }).sort((a, b) => a.place - b.place)
    return [{ label: "둘 다 해당하면", text: `더 낮게 마감한 쪽만 매수${places.length === orders.length ? `, 지금은 ${fundOf(places[0]!.fund)}` : ""}` }]
  })
  const missing = [
    ...each.filter(({ own, state, orders }) => state.missing === "close" && ordersAt(own, at) && !orders.some((o) => timeOf(market, o) === time)).map(({ s, state }) => ({ name: shortOf(s), tag: tagOf(s, true), evening: eveningOf(market, state.day) })),
    ...asked.filter(({ s, phase }) => phase !== "ended" && s.as_of < s.next && now.getTime() >= closing(s.market, s.next) && (s.trend || s.market === market)).map(({ s }) => ({ name: s.short, tag: TAG[s.key], evening: eveningOf(s.market, s.next) })),
  ].map(({ evening, ...one }) => ({ ...one, ...(now.getTime() < outBy(evening) ? { when: `${dayText(evening)} 저녁 갱신`, told: `UPDATE ${dayName(evening)} EVENING` } : { when: "갱신 지연", told: "UPDATE LATE, TRADES POSSIBLE" }) }))
  const waits = [...new Set(missing.map((one) => one.when))].map((when) => ({ label: when, text: namesIn(missing.filter((one) => one.when === when)) })), notes = [...either, ...waits]
  const ended = trading.length && !each.length ? askedOf({ market, as_of: trading[0]!.trade!.as_of, next: "2999-12-31", trades: [] }, now) : null, nothing = !rows.length && !shares.length && !missing.length

  return {
    title: `${PLACE[market]} ${at === "open" ? "시가" : "종가"} 주문`, stamp: seen,
    caption: [
      `${market} ${at.toUpperCase()} ${told}`, ...sent.flatMap(({ s, orders, ...one }) => [tagOf(s, true), ...orders.map((o) => toldOf(o, one))]), ...shares.flatMap((own) => own.caption),
      ...missing.map(({ tag, told }) => `${tag}: ${told}`), ...(ended ? [ended.state] : nothing ? ["NO ORDERS"] : []),
    ],
    blocks: [
      ...(rows.length ? [{ kind: "sheet" as const, heads: ["", asks, ...(head ? [head] : []), ""], rows }] : []),
      ...(ended ? [{ kind: "lead" as const, text: ended.seen }, { kind: "text" as const, lines: [ended.warning!] }] : nothing ? [{ kind: "lead" as const, text: "주문 없음" }] : []),
      ...(shares.length ? [{ kind: "pairs" as const, wide: true, strong: true, pairs: shares.flatMap((own) => own.pairs) }] : []), ...(notes.length ? [{ kind: "pairs" as const, wide: true, pairs: notes }] : []),
    ],
  }
}
